'use strict'
/* ninq bench: the page.
 *
 * Every change is an action ({type: 'nav/goto', …}). The page applies it at once with the same reducers as the
 * server (store.js), redraws the tiles whose drawing depends on what changed, and sends it. The server applies it
 * for real, writes the state into the script, and runs the script again only when the script read what changed;
 * then it sends the new tiles, and the page redraws those whose values changed. */
{
const Store = window.NinqStore
const $ = s => document.querySelector(s)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const CLIENT = Math.random().toString(36).slice(2, 10)
const S = {
  info: null, name: null, bench: null, seq: 0, agentSeq: 0, sort: {}, scroll: {}, dirty: false, busy: 0, lastScript: '',
  state: {}, local: {}, inflight: [], bodies: new Map(), drawn: null, history: { undo: 0, redo: 0 }, note: '',
  focus: 'nav',                // the cursor last used: Alt+← and the top bar go with it
  rev: 0,                      // the server's revision of the state: older snapshots are not applied over newer ones
  late: {},                    // tile id → { gen, tile }: tiles the worker sent, kept over an older run's
  tilesRev: 0,
}
window.__ninq = S                 // for tests and the console: the page's state
// the cursor a synced tile follows: sync: true is the bench's (nav), sync: 'left' is ui.cursor('left')
const cursorOf = t => t.opts?.sync === true ? 'nav' : t.opts?.sync || null

// --- colors: a palette draws eight slots; each tile gets a slot (or none) ---------------------------------------
const SLOTS = ['teal', 'blue', 'violet', 'pink', 'amber', 'green', 'orange', 'slate']
const PALETTES = {
  bench: ['#3dbac2', '#7aa7f2', '#b48ef0', '#ec6d92', '#e8c25a', '#7cd992', '#f0a35e', '#8f98a8'],
  muted: ['#6fa8ab', '#8ea4c8', '#a597c2', '#c28a9c', '#c4ad72', '#8fb894', '#c79a74', '#8a919c'],
  okabe: ['#009E73', '#56B4E9', '#CC79A7', '#D55E00', '#F0E442', '#0072B2', '#E69F00', '#999999'],   // Okabe–Ito: safe for color-blind eyes
}
const KIND_SLOT = { listing: 'teal', code: 'teal', table: 'blue', bars: 'blue', ribbon: 'blue', heat: 'blue', graph: 'violet', path: 'violet',
  hex: 'amber', struct: 'amber', diff: 'orange', badge: 'green', notebook: 'green', tray: 'pink', markdown: 'slate', json: 'slate', controls: 'slate',
  tree: 'amber', docs: 'slate', icicle: 'violet', treemap: 'violet', sunburst: 'violet', sankey: 'violet', sequence: 'violet', ranges: 'orange', timeline: 'orange',
  structdiff: 'orange', plot: 'blue', matrix: 'blue', pivot: 'blue', log: 'teal', pixels: 'amber', inspector: 'slate', board: 'green', gallery: 'pink' }
const CURSOR_SLOTS = ['blue', 'amber', 'pink', 'green', 'violet', 'orange']
function lookNow() {
  const a = S.bench?.look || {}, b = S.local?.look || {}
  return { palette: 'bench', tint: 'header', by: 'auto', names: false, ...a, ...b, colors: { ...(a.colors || {}), ...(b.colors || {}) } }
}
function paint8(slot, look = lookNow()) {
  if (!slot || slot === 'none') return null
  if (slot.startsWith('#')) return slot
  const i = SLOTS.indexOf(slot)
  return i < 0 ? null : (PALETTES[look.palette] || PALETTES.bench)[i]
}
const cursorsInUse = () => [...new Set(Object.values(S.bench?.tiles || {}).map(cursorOf).filter(Boolean))]
function cursorSlot(name) {
  const sl = S.bench?.slices?.[name]
  if (sl?.color) return sl.color
  if (name === 'nav') return 'teal'
  const named = Object.keys(S.bench?.slices || {}).filter(k => S.bench.slices[k].cursor && k !== 'nav')
  return CURSOR_SLOTS[Math.max(0, named.indexOf(name)) % CURSOR_SLOTS.length]
}
function hashSlot(text) {
  let h = 2166136261
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return SLOTS[(h >>> 0) % 7]                                    // not slate: names get a hue
}
// a tile's color: picked in the page, else the script's color, else the bench's rule
function tileSlot(t, look = lookNow()) {
  const own = look.colors[t.id] ?? t.opts?.color
  if (own) return own === 'none' ? null : own
  let by = look.by
  if (by === 'auto') by = cursorsInUse().length > 1 ? 'cursor' : 'kind'
  if (by === 'cursor') return cursorOf(t) ? cursorSlot(cursorOf(t)) : null
  if (by === 'kind') return KIND_SLOT[t.kind] || 'slate'
  if (by === 'function') return t.context?.function ? hashSlot(t.context.function) : null
  return null
}
// a function's name, in the same color in every tile (look.names)
const NAME_COLS = new Set(['name', 'fn', 'function', 'caller', 'callee', 'in', 'a', 'b', 'from', 'to', 'target', 'handler'])
const isName = x => typeof x === 'string' && x.length < 80 && /^[A-Za-z_][\w:~<>.,() *&]*$/.test(x)
function nameTag(name, html) {
  const look = lookNow()
  if (!look.names || !isName(name)) return html ?? esc(name)
  return `<span class="ent" style="--e:${paint8(hashSlot(name), look)}">${html ?? esc(name)}</span>`
}
const enc = () => encodeURIComponent(S.name)

// --- server ---------------------------------------------------------------------------------------------------
async function api(method, path, body) {
  const res = await fetch('/api/' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const out = await res.json().catch(() => ({ error: 'The server sent something that is not JSON' }))
  if (!res.ok || out.error) throw new Error(out.error || res.statusText)
  return out
}
function toast(text, info) {
  const t = $('#toast'); t.textContent = text; t.className = 'toast' + (info ? ' info' : ''); t.hidden = false
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true }, info ? 2200 : 6000)
}
async function busy(fn) {
  S.busy++; status()
  try { return await fn() } catch (e) { toast(e.message) } finally { S.busy--; status() }
}
function status() {
  const b = S.bench
  const errs = b ? Object.values(b.tiles).filter(t => t.error).length : 0
  const w = working().length
  $('#status').textContent = S.busy ? 'working…' : b ? [`${Object.keys(b.tiles).length} tiles · ${b.ms} ms`, w && `${w} working`, errs && `${errs} with errors`, S.note].filter(Boolean).join(' · ') : ''
  const nav = S.local[S.focus] || S.local.nav || {}
  const who = S.focus !== 'nav' ? `${S.focus}: ` : ''
  $('#where').textContent = nav.fn || nav.address ? `${who}${nav.fn || '?'}${nav.address ? ' @ ' + nav.address : ''}` : ''
  $('#undo').disabled = !S.history.undo
  $('#redo').disabled = !S.history.redo
}

// --- workspaces ------------------------------------------------------------------------------------------------
async function loadInfo() {
  S.info = await api('GET', 'info')
  S.seq = Math.max(S.seq, S.info.seq)
  const sel = $('#ws')
  sel.innerHTML = S.info.workspaces.map(w => `<option value="${esc(w.name)}">${esc(w.title || w.name)}</option>`).join('')
  if (S.name) sel.value = S.name
  const a = S.info.agent
  $('#agent-model').textContent = a.ready ? `${a.provider} · ${a.model}` : 'not connected'
  $('#agent-why').textContent = a.ready ? '' : a.why
}
async function open(name, force) {
  if (!name) return
  if (name !== S.name) { S.bodies = new Map(); S.drawn = null; S.inflight = []; S.sort = {}; S.scroll = {}; S.focus = 'nav'; S.late = {}; S.rev = 0; S.note = '' }
  S.name = name
  if (![...$('#ws').options].some(o => o.value === name))           // a proposal is not in the list: show it while it's open
    $('#ws').insertAdjacentHTML('beforeend', `<option value="${esc(name)}">${esc(name.endsWith('.proposal') ? `${name.slice(0, -9)} (the agent's proposal)` : name)}</option>`)
  $('#ws').value = name
  await busy(async () => show(await api('GET', `ws/${enc()}${force ? '?force=1' : ''}`)))
}
function show(bench) {
  if (bench.seq) S.seq = Math.max(S.seq, bench.seq)
  for (const [id, l] of Object.entries(S.late)) {               // the worker finished these after this run started
    if (bench.tiles[id] && l.gen >= (bench.gen ?? 0)) bench.tiles[id] = l.tile
    else delete S.late[id]
  }
  S.bench = bench
  S.tilesRev++
  if (bench.rev === undefined || bench.rev >= S.rev) { S.state = bench.state; S.rev = bench.rev ?? S.rev }
  proposalBanner()
  if (bench.history) S.history = bench.history
  rebase()
  $('#title').textContent = bench.title
  const p = $('#problem'); p.hidden = !bench.problem; p.textContent = bench.problem || ''
  if (!S.dirty) { $('#script-text').value = bench.script; $('#script-banner').hidden = true }
  else if (bench.script !== S.lastScript) $('#script-banner').hidden = false
  S.lastScript = bench.script
  $('#script-state').textContent = S.dirty ? 'edited' : ''
  paint()
}

// --- the store ---------------------------------------------------------------------------------------------------
const ids = () => Object.keys(S.bench?.tiles || {})
function reduceAll(state, actions) {
  for (const a of actions) state = Store.reduce(state, a, S.bench.slices || {}, { ids: ids() })
  return { ...state, layout: Store.normalize(state.layout, ids(), state.closed || []) }
}
// the page's state: the server's, with the actions it hasn't answered yet applied on top
function rebase() {
  let st = S.state
  for (const acts of S.inflight) { try { st = reduceAll(st, acts) } catch (e) { /* the server will say */ } }
  S.local = st
}
let chain = Promise.resolve()
function dispatch(actions) {
  actions = actions.filter(Boolean)
  if (!actions.length || !S.bench) return
  const before = S.local
  let next
  try { next = reduceAll(before, actions) } catch (e) { toast(e.message); return }
  const changed = Store.diff(before, next)
  if (!changed.length) return
  S.local = next
  S.inflight.push(actions)
  const rerun = Store.touches(changed, S.bench.reads || []).length > 0
  S.note = rerun ? 'running…' : ''
  paint()
  const name = S.name
  chain = chain.then(async () => {
    try {
      const out = await api('POST', `ws/${encodeURIComponent(name)}/dispatch`, { actions, client: CLIENT })
      if (name !== S.name) return
      S.inflight.shift()
      accept(out)
    } catch (e) {
      if (name !== S.name) return
      S.inflight.shift()
      toast(e.message)
      rebase(); paint()
    }
  })
}
function accept(out) {
  if (out.seq) S.seq = Math.max(S.seq, out.seq)
  if (out.history) S.history = out.history
  const short = paths => [...new Set(paths.map(x => x.split('.').slice(0, 2).join('.')))].slice(0, 3).join(', ')
  S.note = out.rerun === 'tiles' ? `built again: ${(out.rebuilt || []).join(', ')} (read ${short(out.reason)})`
    : out.rerun ? `re-ran: ${short(out.reason)} changed` : out.changed?.length ? `drawn here: ${short(out.changed)}` : ''
  if (out.bench) { show(out.bench); return }
  if (out.rev === undefined || out.rev >= S.rev) { S.state = out.state; if (out.rev !== undefined) S.rev = out.rev }
  if (out.tiles) merge(out.tiles, out.gen)
  rebase()
  paint()
}
// tiles worked out after the reply: the worker's, a refresh's, files that changed (newer generations win)
function merge(tiles, gen = 0) {
  if (!S.bench || !tiles) return 0
  let n = 0
  for (const [id, t] of Object.entries(tiles)) {
    if (!S.bench.tiles[id] || (S.late[id] && S.late[id].gen > gen)) continue
    S.bench.tiles[id] = t
    S.late[id] = { gen, tile: t }
    n++
  }
  if (n) S.tilesRev++
  return n
}
const working = () => Object.values(S.bench?.tiles || {}).filter(t => t.status === 'loading' || t.status === 'stale')

// the state as tiles see it: s.derived (the script's selectors, worked out here too) and s.tiles (their values)
let V = { local: null, rev: -1, view: {} }
function view() {
  if (V.local === S.local && V.rev === S.tilesRev) return V.view
  const values = {}
  for (const [id, t] of Object.entries(S.bench?.tiles || {})) values[id] = t.bound !== undefined ? undefined : t.value
  V = { local: S.local, rev: S.tilesRev, view: Store.derive(S.local, S.bench?.selectors || [], values) }
  return V.view
}

async function undo(redo) {
  try { accept(await api('POST', `ws/${enc()}/${redo ? 'redo' : 'undo'}`, { client: CLIENT })) } catch (e) { toast(e.message) }
}

// an event in a tile: its selection (unless the widget says select: false), then its handlers, or the cursor's when synced
function fire(t, ev, payload, selection) {
  const acts = []
  if (selection !== undefined && t.opts?.select !== false) acts.push({ type: 'selection/set', id: t.id, value: selection })
  const handlers = t.opts?.on?.[ev]
  if (cursorOf(t)) S.focus = cursorOf(t)
  if (handlers) for (const tpl of handlers) acts.push(Store.fill(tpl, payload, view()))
  else if (t.opts?.sync) acts.push(syncAction(t, ev, payload))
  dispatch(acts)
}
const isAddr = x => typeof x === 'string' && /^0x[0-9a-f]+$/i.test(x)
function syncAction(t, ev, p) {
  if (!p) return null
  const type = `${cursorOf(t)}/goto`
  const fn = p.function ?? t.context?.function
  if (ev === 'call') return p.target ? { type, fn: p.target } : null
  if (t.kind === 'graph') {
    if (t.value?.function && isAddr(p.id)) return { type, fn: t.value.function, address: p.id }
    return p.id ? { type, fn: p.id } : null
  }
  if (t.kind === 'listing' || t.kind === 'hex') return p.address ? { type, address: p.address, ...(fn ? { fn } : {}) } : null
  const name = p.fn ?? p.name ?? p.function ?? p.caller ?? p.in
  const at = [p.address, p.at, p.call].find(isAddr)
  if (!name && !at) return null
  return { type, ...(name ? { fn: name } : {}), ...(at ? { address: at } : {}) }
}

// what a widget marks when it is drawn: its ui.bind()s resolved, and the cursor for synced tiles
function optsOf(t) {
  const o = Store.resolve(t.opts || {}, view())
  if (t.opts?.sync) {
    const nav = S.local[cursorOf(t)] || {}
    const cfg = t.kind === 'graph' && t.value?.function && t.value?.nodes
    if (o.mark === undefined) o.mark = t.kind === 'graph' ? (cfg ? nav.address ?? nav.fn : nav.fn)
      : t.kind === 'listing' || t.kind === 'hex' ? nav.address : [nav.fn, nav.address]
    if (o.scrollTo === undefined && (t.kind === 'listing' || t.kind === 'hex')) o.scrollTo = nav.address
  }
  return o
}
const num = x => typeof x === 'number' ? x : isAddr(x) ? parseInt(x, 16) : NaN
function hits(value, mark) {
  if (mark === null || mark === undefined || value === null || value === undefined) return false
  if (Array.isArray(mark)) return mark.some(m => hits(value, m))
  if (isAddr(mark) || isAddr(value)) return num(value) === num(mark)
  return value === mark
}

// --- the dock --------------------------------------------------------------------------------------------------
function paint() {
  if (!S.bench) return
  const look = lookNow()
  const heads = JSON.stringify([S.local.layout, ids().map(id => [S.bench.tiles[id].title, kindOf(S.bench.tiles[id]), tileSlot(S.bench.tiles[id], look)]), look.palette, look.tint])
  if (heads !== S.drawn) { renderDock(); S.drawn = heads }
  else refresh()
  renderTilesMenu()
  status()
  const h = hashOf()
  if (h !== location.hash) history.replaceState(null, '', h)
}
function renderDock() {
  const dock = $('#dock')
  for (const [id, rec] of S.bodies) if (rec.el.isConnected) S.scroll[id] = [rec.el.scrollTop, rec.el.scrollLeft]
  dock.innerHTML = ''
  for (const id of [...S.bodies.keys()]) if (!S.bench.tiles[id]) S.bodies.delete(id)
  const lay = S.local.layout
  if (!lay) { dock.innerHTML = '<div class="empty">This workspace has no tiles yet. Ask the agent to add some, or edit the script.</div>'; return }
  dock.appendChild(node(lay))
  refresh()
  for (const [id, rec] of S.bodies) { const s = S.scroll[id]; if (s && rec.el.isConnected && !rec.scrolled) { rec.el.scrollTop = s[0]; rec.el.scrollLeft = s[1] } rec.scrolled = false }
}
function node(n, path = []) {
  if (n.tabs) return group(n)
  const el = document.createElement('div')
  el.className = `split ${n.split}`
  n.children.forEach((c, i) => {
    if (i) {
      const g = document.createElement('div')
      g.className = 'gutter'
      g.addEventListener('pointerdown', e => resize(e, path, n, i - 1, el))
      el.appendChild(g)
    }
    const cell = document.createElement('div')
    cell.className = 'cell'
    cell.style.flex = `${n.sizes[i]} 1 0`
    cell.appendChild(node(c, [...path, i]))
    el.appendChild(cell)
  })
  return el
}
function group(n) {
  const el = document.createElement('div')
  const look = lookNow()
  const active = S.bench.tiles[n.active]
  const color = active && paint8(tileSlot(active, look), look)
  el.className = 'group' + (color ? ` tinted tint-${look.tint}` : '')
  if (color) el.style.setProperty('--tile', color)
  if (active && cursorOf(active)) el.style.setProperty('--cur', paint8(cursorSlot(cursorOf(active)), look))
  el.dataset.active = n.active
  const tabs = document.createElement('div')
  tabs.className = 'tabs'
  for (const id of n.tabs) {
    const t = S.bench.tiles[id] || { title: id, kind: '?' }
    const tab = document.createElement('div')
    tab.className = 'tab' + (id === n.active ? ' active' : '') + (t.opts?.sync ? ' synced' : '')
    tab.dataset.tile = id
    if (cursorOf(t) && cursorOf(t) !== 'nav') tab.dataset.cursor = cursorOf(t)
    const tdoc = t.opts?.doc ? (typeof t.opts.doc === 'string' ? t.opts.doc : t.opts.doc.summary || '') : ''
    tab.title = `${tdoc ? tdoc + '\n' : ''}${id} · ui.${t.kind}${t.opts?.sync ? ` · follows the cursor ${cursorOf(t)}` : ''} · drag to dock it somewhere else`
    const named = cursorOf(t) && cursorOf(t) !== 'nav' ? ` · ${cursorOf(t)}` : ''
    const c = paint8(tileSlot(t, look), look)
    if (c) tab.style.setProperty('--c', c)
    const shownAs = kindOf(t)
    tab.innerHTML = `<span class="dot" role="button" tabindex="0" title="Color of this tile" aria-label="Color of ${esc(t.title)}"></span><span>${esc(t.title)}</span><span class="kind${shownAs !== t.kind ? ' other' : ''}" role="button" tabindex="0" title="Show it with another widget" aria-label="${esc(t.title)} is shown as ${esc(shownAs)}; show it as…">${esc(shownAs + named)}</span><button type="button" aria-label="Close ${esc(t.title)}">×</button>`
    const kindBtn = tab.querySelector('.kind')
    kindBtn.addEventListener('pointerdown', e => e.stopPropagation())
    kindBtn.addEventListener('click', e => { e.stopPropagation(); viewsMenu(id, kindBtn) })
    kindBtn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); viewsMenu(id, kindBtn) } })
    tab.querySelector('button').addEventListener('click', e => { e.stopPropagation(); dispatch([{ type: 'layout/close', id }]) })
    const dot = tab.querySelector('.dot')
    dot.addEventListener('pointerdown', e => e.stopPropagation())
    dot.addEventListener('click', e => { e.stopPropagation(); swatches(id, dot) })
    dot.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); swatches(id, dot) } })
    tab.addEventListener('pointerdown', e => drag(e, id))
    tabs.appendChild(tab)
  }
  el.appendChild(tabs)
  const rec = mount(n.active)
  if (rec) { el.appendChild(rec.el); el.appendChild(rec.foot) }
  return el
}
function mount(id) {
  if (!S.bench.tiles[id]) return null
  let rec = S.bodies.get(id)
  if (!rec) {
    rec = { el: document.createElement('div'), foot: document.createElement('div'), key: null }
    rec.el.className = 'tile'
    rec.el.dataset.tile = id
    rec.foot.className = 'foot'
    S.bodies.set(id, rec)
  }
  return rec
}
// redraw the shown tiles whose drawing changed: their value, their bound options, their selection, the cursor
function refresh() {
  for (const tab of document.querySelectorAll('.tab[data-tile]')) {
    const t = S.bench.tiles[tab.dataset.tile]
    tab.classList.toggle('busy', !!t && (t.status === 'loading' || t.status === 'stale'))
  }
  for (const [id, rec] of S.bodies) {
    const t = S.bench.tiles[id]
    if (!t || !rec.el.isConnected) continue
    const bound = t.bound !== undefined ? JSON.stringify(Store.get(view(), t.bound) ?? null) : ''
    const look = lookNow()
    const extra = t.kind === 'buttons' ? JSON.stringify([S.local.running, (t.opts?.buttons || []).map(b => b.feed && (S.local[b.feed] || []).length)]) : ''
    const key = [t.hash, t.status, bound, extra, JSON.stringify(optsOf(t)), JSON.stringify(S.local.selection?.[id] ?? null), linkKey(t), JSON.stringify(S.sort[id] ?? null), look.names && look.palette,
      kindOf(t), JSON.stringify(S.local.views?.[id] ?? null)].join('|')
    if (key === rec.key) continue
    rec.key = key
    draw(t, rec)
  }
}
function draw(t, rec) {
  const el = rec.el, keep = [el.scrollTop, el.scrollLeft]
  el.classList.toggle('stale', t.status === 'stale')
  el.setAttribute('aria-busy', String(t.status === 'loading' || t.status === 'stale'))
  const o = optsOf(t)
  try { render(t, el, o) } catch (e) { el.innerHTML = `<div class="err">This tile could not be drawn: ${esc(e.message)}</div>` }
  el.scrollTop = keep[0]; el.scrollLeft = keep[1]
  const cur = o.scrollTo !== undefined && o.scrollTo !== null && el.querySelector('.cur')
  if (cur) {
    const r = cur.getBoundingClientRect(), box = el.getBoundingClientRect()
    if (r.top < box.top + 24 || r.bottom > box.bottom - 24) el.scrollTop += r.top - box.top - el.clientHeight / 2
    rec.scrolled = true
  }
  rec.foot.innerHTML = footer(t)
}
function footer(t) {
  const e = t.evidence
  const parts = []
  if (t.opts?.sync) parts.push(`<span class="synced">follows ${cursorOf(t) === 'nav' ? 'the cursor' : esc(cursorOf(t))}</span>`)
  if (e && e.basis === 'decoded') {
    parts.push(`<span class="basis ${e.issues ? 'unknown' : 'proven'}">${e.issues ? `${e.issues} issue${e.issues === 1 ? '' : 's'}` : 'decoded, no issues'}</span>`)
    if (e.files?.length) parts.push('reads ' + esc(e.files.join(', ')))
  } else if (e) {
    parts.push(`<span class="basis ${esc(e.basis)}">${esc(e.basis)}</span>`)
    const own = Object.keys(e.assumes || {}).filter(a => !/^A\d+$/.test(a))
    const lifting = Object.keys(e.assumes || {}).filter(a => /^A\d+$/.test(a))
    if (own.length || lifting.length) parts.push('assumes ' + esc([...own, ...(lifting.length ? [`A×${lifting.length}`] : [])].join(', ')))
    if (e.files?.length) parts.push('reads ' + esc(e.files.join(', ')))
    if (e.volatile) parts.push('may differ next run')
  }
  if (t.page) parts.push(`<span title="The server sent part of this tile; the rest comes as you scroll, sort or group">${t.page.total.toLocaleString('en-US')} items, sent in pages</span>`)
  if (t.builder) parts.push(`<span title="A builder (s => tile): built again alone when what it read changes">built alone${t.reads?.length ? ' · reads ' + esc(t.reads.slice(0, 4).join(', ') + (t.reads.length > 4 ? '…' : '')) : ''}</span>`)
  const provides = (t.tags || []).filter(x => !x.startsWith('file:'))
  if (provides.length) parts.push('provides ' + esc(provides.join(', ')))
  parts.push(t.status === 'loading' ? 'working…' : t.status === 'stale' ? 'updating…' : `${t.ms ?? 0} ms`)
  const rf = t.bound === undefined && t.kind !== 'buttons' ? `<button type="button" class="rf" data-refresh="${esc(t.id)}" title="Work this tile out again, from the files" aria-label="Work ${esc(t.title)} out again">↻</button>` : ''
  return `<span class="ft">${parts.join(' · ')}</span>${rf}`
}

// hovering a call or a node of a synced tile: warm what the tiles would need there (the server works it out in the background)
let hoverT = null, lastPre = ''
$('#dock').addEventListener('pointerover', e => {
  const el = e.target.closest('.tile'); if (!el || !S.bench) return
  const t = S.bench.tiles[el.dataset.tile]; if (!t || !t.opts?.sync || t.opts?.on) return
  const call = e.target.closest('.call'), nd = e.target.closest('.node')
  const a = call ? syncAction(t, 'call', { target: call.dataset.call }) : nd && t.kind === 'graph' ? syncAction(t, 'click', { id: nd.dataset.id }) : null
  clearTimeout(hoverT)
  if (a) hoverT = setTimeout(() => prefetch([a]), 250)
})
function prefetch(actions) {
  const key = S.name + JSON.stringify(actions)
  if (key === lastPre) return
  lastPre = key
  api('POST', `ws/${enc()}/prefetch`, { actions }).catch(() => {})
}
$('#dock').addEventListener('click', e => {
  const b = e.target.closest('.rf'); if (!b) return
  e.stopPropagation()
  api('POST', `ws/${enc()}/refresh`, { ids: [b.dataset.refresh] }).then(out => { S.note = `working out ${out.refreshing.join(', ')} again`; status() }).catch(err => toast(err.message))
})

// drag a tab onto another group: left, right, top, bottom, or into its tabs; a click makes it the active tab
function drag(e, id) {
  if (e.button !== 0 || e.target.closest('button')) return
  const start = [e.clientX, e.clientY]
  let on = false, target = null
  const ghost = $('#ghost'), drop = $('#drop')
  const move = ev => {
    if (!on && Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 6) return
    if (!on) { on = true; document.body.classList.add('dragging'); ghost.textContent = S.bench.tiles[id]?.title || id; ghost.hidden = false }
    ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 10 + 'px'
    target = zone(ev.clientX, ev.clientY)
    if (!target) { drop.hidden = true; return }
    const r = target.rect, w = r.width, h = r.height
    const box = { left: [r.left, r.top, w / 2, h], right: [r.left + w / 2, r.top, w / 2, h], top: [r.left, r.top, w, h / 2], bottom: [r.left, r.top + h / 2, w, h / 2], tab: [r.left, r.top, w, h] }[target.where]
    Object.assign(drop.style, { left: box[0] + 'px', top: box[1] + 'px', width: box[2] + 'px', height: box[3] + 'px' })
    drop.hidden = false
  }
  const up = () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up)
    document.body.classList.remove('dragging'); ghost.hidden = true; drop.hidden = true
    if (!on) { dispatch([{ type: 'layout/activate', id }]); return }
    if (!target || (target.tile === id && target.where === 'tab')) return
    if (Store.leaves(S.local.layout).length === 1) return
    dispatch([{ type: 'layout/dock', id, where: target.where, target: target.tile }])
  }
  addEventListener('pointermove', move); addEventListener('pointerup', up)
}
function zone(x, y) {
  const el = document.elementFromPoint(x, y)?.closest('.group')
  if (!el) return null
  const r = el.getBoundingClientRect()
  const fx = (x - r.left) / r.width, fy = (y - r.top) / r.height
  const onTabs = el.querySelector('.tabs').getBoundingClientRect().bottom > y
  let where = 'tab'
  if (!onTabs) {
    const d = { left: fx, right: 1 - fx, top: fy, bottom: 1 - fy }
    const [k, v] = Object.entries(d).sort((a, b) => a[1] - b[1])[0]
    if (v < 0.3) where = k
  }
  return { tile: el.dataset.active, where, rect: r }
}
function resize(e, path, n, i, el) {
  e.preventDefault()
  const g = e.currentTarget
  g.classList.add('on')
  const row = n.split === 'row'
  const rect = el.getBoundingClientRect()
  const total = row ? rect.width : rect.height
  const cells = [...el.children].filter(c => c.classList.contains('cell'))
  const start = row ? e.clientX : e.clientY
  const sizes = [...n.sizes], a = sizes[i], b = sizes[i + 1]
  const move = ev => {
    const d = ((row ? ev.clientX : ev.clientY) - start) / total * 100
    const na = Math.max(6, Math.min(a + b - 6, a + d))
    sizes[i] = Math.round(na * 100) / 100; sizes[i + 1] = Math.round((a + b - na) * 100) / 100
    cells[i].style.flex = `${sizes[i]} 1 0`; cells[i + 1].style.flex = `${sizes[i + 1]} 1 0`
  }
  const up = () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); g.classList.remove('on')
    const layout = JSON.parse(JSON.stringify(S.local.layout))
    let at = layout
    for (const k of path) at = at.children[k]
    at.sizes = sizes
    dispatch([{ type: 'layout/set', layout }])
  }
  addEventListener('pointermove', move); addEventListener('pointerup', up)
}
function renderTilesMenu() {
  const m = $('#tiles-menu')
  const shown = new Set(Store.leaves(S.local.layout))
  const all = Object.values(S.bench.tiles)
  const look = lookNow()
  m.innerHTML = '<div class="lab">Tiles in this bench</div>' + all.map(t => `<button type="button" data-id="${esc(t.id)}" data-on="${shown.has(t.id)}"><span style="color:${paint8(tileSlot(t, look), look) || 'var(--mute)'}">${shown.has(t.id) ? '●' : '○'}</span> ${esc(t.title)} <span class="muted">${esc(t.kind)}</span></button>`).join('')
    + '<div class="sep"></div><div class="lab">Closed tiles come back on the right. Ask the agent to add new ones.</div>'
  for (const b of m.querySelectorAll('button[data-id]')) b.addEventListener('click', () => {
    m.hidden = true; $('#tiles-btn').setAttribute('aria-expanded', 'false')
    dispatch([{ type: b.dataset.on === 'true' ? 'layout/close' : 'layout/open', id: b.dataset.id }])
  })
}

// --- widgets: R[kind](tile, element, value, options) ---------------------------------------------------------------
const sel = id => S.local.selection?.[id]
const same = (a, b) => a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b)
const R = {}

function render(t, el, o) {
  if (t.error) { el.innerHTML = `<div class="err">${esc(t.error)}</div>`; return }
  const f = R[kindOf(t)] || R.json
  if ((t.status === 'loading' || (t.status === 'stale' && t.value == null)) && t.bound === undefined && t.kind !== 'buttons' && t.kind !== 'controls') {
    el.innerHTML = '<div class="empty working"><span class="spin" aria-hidden="true"></span>Working it out…</div>'; return
  }
  f(t, el, t.bound !== undefined ? Store.get(view(), t.bound) ?? [] : t.value, o || {})
}

const LISTING_WORDS = new Set(['if', 'while', 'for', 'switch', 'return', 'sizeof', 'goto', 'ite', 'low8', 'low16', 'low32', 'load8', 'load16', 'load32', 'load64'])
function hlText(s, calls) {
  let h = esc(s).replace(/(&quot;.*?&quot;)/g, '<span class="s">$1</span>').replace(/\b(if|goto|return)\b/g, '<span class="k">$1</span>')
  if (calls && calls.length) {
    const known = new Set(calls)
    h = h.replace(/(^|[^\w:>"])([A-Za-z_][\w:~]*)(?=\()/g, (m, pre, name) =>
      known.has(name) && !LISTING_WORDS.has(name) ? `${pre}<span class="call" data-call="${name}" title="Go to ${name}"${lookNow().names ? ` style="color:${paint8(hashSlot(name))}"` : ''}>${name}</span>` : m)
  }
  return h
}
// the line a cursor address falls on: the first line at that address, or the last line before it
function cursorLine(rows, mark) {
  const m = num(mark)
  if (Number.isNaN(m)) return -1
  let exact = -1, before = -1, beforeAt = -Infinity, last = -Infinity
  rows.forEach((r, i) => {
    const a = num(r.address)
    if (Number.isNaN(a)) return
    last = Math.max(last, a)
    if (a === m && exact < 0) exact = i
    if (a <= m && a > beforeAt) { before = i; beforeAt = a }
  })
  if (exact >= 0) return exact
  return before < 0 || m > last + 64 ? -1 : before
}
R.listing = (t, el, v, o) => {
  const rows = (Array.isArray(v) ? v : []).map(r => typeof r === 'string' ? { text: r } : r)
  const s = sel(t.id)
  // marks: { address: tone }, or a list of addresses (or of { address }) to mark as bookmarks
  const marks = Array.isArray(o.marks) ? Object.fromEntries(o.marks.map(m => [typeof m === 'string' ? m : m?.address, 'hot'])) : o.marks || {}
  const cur = cursorLine(rows, Array.isArray(o.mark) ? o.mark[0] : o.mark)
  const calls = t.context?.calls
  const max = 3000
  el.innerHTML = `<div class="lst">${rows.slice(0, max).map((r, i) => {
    const on = s && (s.line === i || (s.line === undefined && s.address === r.address))
    const tone = marks[r.address] || ''
    const fx = Array.isArray(r.effects) && r.effects.length ? `<span class="fx">${esc(r.effects.join('; '))}</span>` : ''
    return `<div class="ln${on ? ' sel' : ''}${i === cur ? ' cur' : ''} ${esc(tone)}" data-i="${i}"><span class="ad">${esc((r.address || '').replace(/^0x/, ''))}</span><span class="tx">${hlText(r.text ?? r.insn ?? JSON.stringify(r), calls)}${fx}</span></div>`
  }).join('')}${rows.length > max ? `<div class="empty">… ${rows.length - max} more lines</div>` : ''}</div>`
  el.querySelector('.lst').addEventListener('click', e => {
    const ln = e.target.closest('.ln'); if (!ln) return
    const r = rows[+ln.dataset.i]
    const line = { line: +ln.dataset.i, address: r.address ?? null, text: r.text ?? null }
    const call = e.target.closest('.call')
    if (call) fire(t, 'call', { target: call.dataset.call, address: r.address ?? null, function: t.context?.function ?? null }, line)
    else fire(t, 'click', { ...line, function: t.context?.function ?? null }, line)
  })
  el.querySelector('.lst').addEventListener('dblclick', e => {
    const ln = e.target.closest('.ln'); if (!ln) return
    const r = rows[+ln.dataset.i]
    if (t.opts?.on?.dblclick) fire(t, 'dblclick', { line: +ln.dataset.i, address: r.address ?? null, text: r.text ?? null, function: t.context?.function ?? null })
  })
}

function fmt(v) {
  if (v === null || v === undefined) return ''
  if (typeof v === 'boolean') return `<span class="pill ${v ? 'yes' : 'no'}">${v ? 'yes' : 'no'}</span>`
  if (typeof v === 'object' && !Array.isArray(v) && 'answer' in v) return `<span class="pill ${esc(v.answer)}">${esc(v.answer)}</span> <span class="muted">${esc(v.basis || '')}</span>`
  if (Array.isArray(v)) return esc(v.map(x => typeof x === 'object' ? JSON.stringify(x) : x).join(', ')).slice(0, 400)
  if (typeof v === 'object') return esc(JSON.stringify(v)).slice(0, 400)
  return esc(v)
}
R.table = (t, el, v, o) => {
  if (paged(t)) return pagedTable(t, el, o)
  let rows = Array.isArray(v) ? v : v && typeof v === 'object' ? Object.entries(v).map(([key, value]) => ({ key, value })) : [{ value: v }]
  rows = rows.map(r => r !== null && typeof r === 'object' && !Array.isArray(r) ? r : { value: r })
  const all = rows
  const link = linked(t, rows, o)
  rows = link.rows
  const cols = o.columns || [...new Set(all.slice(0, 80).flatMap(r => Object.keys(r)))].slice(0, 12)
  const st = S.sort[t.id]
  const order = rows.map((r, i) => i)
  if (st) order.sort((a, b) => { const x = rows[a][st.col], y = rows[b][st.col]; return (x > y ? 1 : x < y ? -1 : 0) * st.dir })
  const s = sel(t.id)
  const tone = o.tone || null
  const max = 2000
  const marked = r => o.mark !== undefined && o.mark !== null && Object.values(r).some(x => hits(x, o.mark))
  el.innerHTML = `<table class="t"><thead><tr>${cols.map(c => `<th data-c="${esc(c)}" class="${st?.col === c ? 'sorted' : ''}">${esc(c)}${st?.col === c ? (st.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead><tbody>${order.slice(0, max).map(i => {
    const r = rows[i]
    const [key, kf] = keyOf(r, i, o)
    const cls = [same(s, r) || inSet(s, key, kf) ? 'sel' : '', marked(r) ? 'cur' : '', tone && tone.values ? esc(tone.values[String(r[tone.column])] || '') : '', link.dim && link.dim(r) ? 'dim' : ''].join(' ')
    return `<tr data-i="${i}" class="${cls}">${cols.map(c => window.NinqShapes.showsHex(c, r[c], o) ? `<td class="num mono">0x${r[c].toString(16)}</td>` : `<td class="${typeof r[c] === 'number' ? 'num' : /^0x/.test(r[c]) ? 'mono' : ''}">${isSpark(r[c]) ? spark(r[c]) : NAME_COLS.has(c) && isName(r[c]) ? nameTag(r[c]) : fmt(r[c])}</td>`).join('')}</tr>`
  }).join('')}</tbody></table>${rows.length > max ? `<div class="empty">… ${rows.length - max} more rows</div>` : rows.length ? '' : `<div class="empty">${all.length ? 'No rows inside the selection it is linked to.' : 'No rows.'}</div>`}${link.note ? `<div class="wnote bottom">${esc(link.note)}</div>` : ''}`
  el.querySelector('thead').addEventListener('click', e => {
    const th = e.target.closest('th'); if (!th) return
    const c = th.dataset.c, cur = S.sort[t.id]
    S.sort[t.id] = cur?.col === c ? (cur.dir > 0 ? { col: c, dir: -1 } : null) : { col: c, dir: 1 }
    refresh()
  })
  el.querySelector('tbody').addEventListener('click', e => { const tr = e.target.closest('tr'); if (!tr) return; const r = rows[+tr.dataset.i]; const [key, kf] = keyOf(r, +tr.dataset.i, o); choose(t, e, r, key, kf) })
}

R.badge = (t, el, v) => {
  if (v && typeof v === 'object' && 'answer' in v) {
    el.innerHTML = `<div class="badge"><div class="big"><span class="pill ${esc(v.answer)}" style="font-size:20px;line-height:30px;padding:0 14px">${esc(v.answer)}</span> <span class="muted" style="font-size:15px">${esc(v.basis || '')}</span></div><div class="why">${esc(v.why || v.how || '')}</div>${v.checked ? `<div class="why">checked ${esc(v.checked)}</div>` : ''}${v.tested ? `<div class="why muted">tested ${esc(v.tested)}</div>` : ''}</div>`
  } else el.innerHTML = `<div class="badge"><div class="big">${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</div></div>`
}

R.markdown = (t, el, v) => { el.innerHTML = `<div class="md">${md(String(v ?? ''))}</div>` }
function md(s) {
  const out = []
  const blocks = s.split(/```/)
  blocks.forEach((b, i) => {
    if (i % 2) { out.push(`<pre>${esc(b.replace(/^\w*\n/, ''))}</pre>`); return }
    let list = false
    for (const line of b.split('\n')) {
      const inline = x => esc(x).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      if (/^#{1,3} /.test(line)) { if (list) { out.push('</ul>'); list = false } const n = line.match(/^#+/)[0].length; out.push(`<h${n}>${inline(line.slice(n + 1))}</h${n}>`) }
      else if (/^\s*[-*] /.test(line)) { if (!list) { out.push('<ul>'); list = true } out.push(`<li>${inline(line.replace(/^\s*[-*] /, ''))}</li>`) }
      else if (line.trim()) { if (list) { out.push('</ul>'); list = false } out.push(`<p>${inline(line)}</p>`) }
    }
    if (list) out.push('</ul>')
  })
  return out.join('')
}
R.code = (t, el, v) => { el.innerHTML = `<pre class="code">${esc(typeof v === 'string' ? v : JSON.stringify(v, null, 2))}</pre>` }

R.json = (t, el, v) => {
  const tree = (x, k, depth) => {
    const key = k === undefined ? '' : `<span class="k">${esc(k)}</span>: `
    if (x === null || typeof x !== 'object') {
      const cls = typeof x === 'string' ? 's' : 'n'
      return `<div>${key}<span class="${cls}">${esc(typeof x === 'string' ? JSON.stringify(x) : String(x))}</span></div>`
    }
    const entries = Array.isArray(x) ? x.map((y, i) => [i, y]) : Object.entries(x)
    const label = Array.isArray(x) ? `[${x.length}]` : `{${entries.length}}`
    return `<details ${depth < 2 ? 'open' : ''}><summary>${key}${label}</summary>${entries.slice(0, 500).map(([kk, y]) => tree(y, kk, depth + 1)).join('')}</details>`
  }
  el.innerHTML = `<div class="json">${tree(v, undefined, 0)}</div>`
}

R.notebook = (t, el, v) => {
  if (!v || !v.steps) return R.json(t, el, v)
  el.innerHTML = `<div class="nb"><div class="claim">${esc(v.claim || v.text || '')}</div><div class="strength">${esc(v.answer || '')} · strength ${esc(v.strength || '')}</div>${
    v.steps.map(s => `<div class="step"><span class="dot ${esc(s.answer)}"></span><div><div>${esc(s.step)}</div><div class="ev">${esc(s.answer)} · ${esc(s.basis || '')}${s.how ? ' · ' + esc(s.how) : ''}${s.value !== undefined ? ' · ' + esc(JSON.stringify(s.value)).slice(0, 160) : ''}</div></div></div>`).join('')}${
    (v.missing || []).map(m => `<div class="step"><span class="dot"></span><div class="muted">missing: ${esc(typeof m === 'string' ? m : JSON.stringify(m))}</div></div>`).join('')}</div>`
}

R.tray = (t, el, v) => {
  const items = Array.isArray(v) ? v : []
  el.innerHTML = `<div class="tray">${items.map((it, i) => {
    if (it.error) return `<div class="card"><div class="row1"><span class="pill bad">error</span></div><div class="sub">${esc(it.error)}</div></div>`
    const recs = Array.isArray(it.value) ? it.value : [it.value]
    return recs.map(r => {
      const status = r?.status || 'ready'
      const what = r?.change ? `${r.change} ${r.name || r.text || ''}` : r?.action ? `${r.action} ${r.path || ''}` : JSON.stringify(r).slice(0, 160)
      const sub = [r?.function || r?.fn, r?.why, r?.by && `by ${r.by}`, r?.blocked || r?.reason].filter(Boolean).join(' · ')
      const tone = /written|installed|applied/.test(status) ? 'yes' : /blocked|failed|refused/.test(status) ? 'no' : 'unknown'
      return `<div class="card"><div class="row1"><span class="pill ${tone}">${esc(status)}</span><span class="what">${esc(what)}</span><span class="grow"></span><button type="button" class="btn small" data-i="${i}">Apply</button></div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>`
    }).join('')
  }).join('')}<div><button type="button" class="btn primary" data-all>Apply all</button> <span class="muted small">needs the server's --allow (write-db for names, --allow-write for files)</span></div></div>`
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return
    const index = b.dataset.all !== undefined ? null : +b.dataset.i
    busy(async () => {
      const out = await api('POST', `ws/${enc()}/apply`, { tile: t.id, index })
      const errs = out.results.filter(r => r.error)
      if (errs.length) toast(errs.map(r => r.error).join('\n')); else toast('Applied', true)
      show(out.bench)
    })
  }
}

R.controls = (t, el, v) => {
  const params = Array.isArray(v) ? v : []
  if (!params.length) { el.innerHTML = '<div class="empty">This script declares no parameters (param.slider, param.choice, …).</div>'; return }
  const now = S.local.params || {}
  el.innerHTML = `<div class="controls">${params.map(p => {
    const id = `p-${t.id}-${p.name}`
    const value = p.name in now ? now[p.name] : p.value
    const label = `<label for="${esc(id)}">${esc(p.label || p.name)}</label>`
    if (p.kind === 'slider') return `<div class="ctl">${label}<div class="row"><input id="${esc(id)}" data-n="${esc(p.name)}" type="range" min="${p.min ?? 0}" max="${p.max ?? 100}" step="${p.step ?? 1}" value="${esc(value)}"><span class="val">${esc(value)}</span></div></div>`
    if (p.kind === 'choice') return `<div class="ctl">${label}<select id="${esc(id)}" data-n="${esc(p.name)}">${(p.choices || []).map(c => `<option ${String(c) === String(value) ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>`
    if (p.kind === 'toggle') return `<div class="ctl"><label><input id="${esc(id)}" data-n="${esc(p.name)}" type="checkbox" ${value ? 'checked' : ''}> ${esc(p.label || p.name)}</label></div>`
    if (p.kind === 'number') return `<div class="ctl">${label}<input id="${esc(id)}" data-n="${esc(p.name)}" type="number"${p.min !== undefined ? ` min="${p.min}"` : ''}${p.max !== undefined ? ` max="${p.max}"` : ''}${p.step !== undefined ? ` step="${p.step}"` : ''} value="${esc(value ?? '')}"></div>`
    if (p.kind === 'hex') return `<div class="ctl">${label}<input id="${esc(id)}" data-n="${esc(p.name)}" type="text" spellcheck="false" class="mono" value="${esc(typeof value === 'number' ? '0x' + value.toString(16) : value ?? '')}"></div>`
    return `<div class="ctl">${label}<input id="${esc(id)}" data-n="${esc(p.name)}" type="text" value="${esc(value ?? '')}"></div>`
  }).join('')}</div>`
  for (const inp of el.querySelectorAll('[data-n]')) {
    const kind = params.find(p => p.name === inp.dataset.n).kind
    if (kind === 'slider') inp.addEventListener('input', () => { inp.nextElementSibling.textContent = inp.value })
    inp.addEventListener('change', () => {
      const value = kind === 'toggle' ? inp.checked : kind === 'slider' || kind === 'number' ? Number(inp.value) : kind === 'hex' ? (/^\s*(0x)?[0-9a-f]+\s*$/i.test(inp.value) ? parseInt(inp.value.trim().replace(/^0x/i, ''), 16) : inp.value) : inp.value
      dispatch([{ type: 'params/set', name: inp.dataset.n, value }])
    })
  }
}

// graphs: {nodes, edges} (a CFG), paths [[a, b, c], …], or rows {from, to}
function graphOf(v) {
  if (v && v.nodes && v.edges) return { nodes: v.nodes.map(n => ({ id: n.id, end: n.end, label: n.label ?? n.id, lines: (n.lines && n.lines.length ? n.lines : n.asm) || [] })), edges: v.edges }
  const nodes = new Map(), edges = []
  const add = id => { if (!nodes.has(id)) nodes.set(id, { id, label: id, lines: [] }) }
  if (Array.isArray(v) && v.every(Array.isArray)) {
    for (const p of v) p.forEach((x, i) => { add(String(x)); if (i) edges.push({ from: String(p[i - 1]), to: String(x), label: '' }) })
  } else if (Array.isArray(v)) {
    for (const r of v) if (r && r.from !== undefined && r.to !== undefined) { add(String(r.from)); add(String(r.to)); edges.push({ from: String(r.from), to: String(r.to), label: r.kind && r.kind !== 'direct' ? r.kind : (r.label || '') }) }
  }
  const seen = new Set(), uniq = []
  for (const e of edges) { const k = e.from + '\u0000' + e.to; if (!seen.has(k)) { seen.add(k); uniq.push(e) } }
  return { nodes: [...nodes.values()], edges: uniq }
}
function nodeHit(n, mark) {
  if (mark === null || mark === undefined) return false
  if (Array.isArray(mark)) return mark.some(m => nodeHit(n, m))
  if (isAddr(mark) && isAddr(n.id)) {
    const m = num(mark), a = num(n.id), b = isAddr(n.end) ? num(n.end) : a + 1
    return m >= a && m < b
  }
  return n.id === mark || n.label === mark
}
R.graph = (t, el, v, o) => {
  const g = graphOf(v)
  if (!g.nodes.length) { el.innerHTML = '<div class="empty">Nothing to draw.</div>'; return }
  if (g.nodes.length > 400) { el.innerHTML = `<div class="empty">${g.nodes.length} nodes is too many to draw; narrow the query.</div>`; return }
  const tb = (o.dir || (g.nodes.some(n => n.lines.length) ? 'TB' : 'LR')) === 'TB'
  const nodeIds = g.nodes.map(n => n.id), byId = new Map(g.nodes.map(n => [n.id, n]))
  const out = new Map(nodeIds.map(i => [i, []])), inn = new Map(nodeIds.map(i => [i, []]))
  for (const e of g.edges) if (out.has(e.from) && out.has(e.to)) { out.get(e.from).push(e.to); inn.get(e.to).push(e.from) }
  // layers: depth-first order, back edges ignored
  const order = [], state = new Map(), back = new Set()
  const visit = id => { state.set(id, 1); for (const t2 of out.get(id)) { if (state.get(t2) === 1) back.add(id + '\u0000' + t2); else if (!state.has(t2)) visit(t2) } state.set(id, 2); order.push(id) }
  for (const id of nodeIds) if (!inn.get(id).length && !state.has(id)) visit(id)
  for (const id of nodeIds) if (!state.has(id)) visit(id)
  const layer = new Map()
  for (const id of order.reverse()) {
    const preds = inn.get(id).filter(p => !back.has(p + '\u0000' + id))
    layer.set(id, preds.length ? Math.max(...preds.map(p => (layer.get(p) ?? 0) + 1)) : 0)
  }
  const layers = []
  for (const id of nodeIds) (layers[layer.get(id)] ||= []).push(id)
  for (let pass = 0; pass < 2; pass++) for (let i = 1; i < layers.length; i++) {
    const pos = new Map((layers[i - 1] || []).map((id, j) => [id, j]))
    const bc = id => { const ps = inn.get(id).filter(p => pos.has(p)); return ps.length ? ps.reduce((a, p) => a + pos.get(p), 0) / ps.length : 1e9 }
    if (layers[i]) layers[i].sort((a, b) => bc(a) - bc(b))
  }
  const CH = 7, LH = 14
  const size = id => { const n = byId.get(id); const lines = n.lines.slice(0, 8); const w = Math.max(n.label.length, ...lines.map(l => Math.min(l.length, 56))) * CH + 18; return [Math.min(w, 420), 24 + lines.length * LH] }
  const pos = new Map()
  const GAPL = tb ? 56 : 90, GAPN = tb ? 26 : 18
  let along = 12
  for (const ids2 of layers) {
    if (!ids2) continue
    let across = 12, thick = 0
    for (const id of ids2) { const [w, h] = size(id); pos.set(id, tb ? [across, along, w, h] : [along, across, w, h]); across += (tb ? w : h) + GAPN; thick = Math.max(thick, tb ? h : w) }
    along += thick + GAPL
  }
  let W = 0, H = 0
  for (const [x, y, w, h] of pos.values()) { W = Math.max(W, x + w + 20); H = Math.max(H, y + h + 20) }
  const s = sel(t.id)
  const hot = new Set((o.path || []).map(String))
  const edges = g.edges.filter(e => pos.has(e.from) && pos.has(e.to)).map(e => {
    const [x1, y1, w1, h1] = pos.get(e.from), [x2, y2, w2, h2] = pos.get(e.to)
    const isBack = back.has(e.from + '\u0000' + e.to)
    let d, lx, ly
    if (tb) {
      const a = [x1 + w1 / 2, y1 + h1], b = [x2 + w2 / 2, y2]
      if (isBack) { const xx = Math.max(x1 + w1, x2 + w2) + 30; d = `M${x1 + w1},${y1 + h1 / 2} C${xx},${y1 + h1 / 2} ${xx},${y2 + h2 / 2} ${x2 + w2},${y2 + h2 / 2}`; lx = xx; ly = (y1 + y2) / 2 }
      else { const m = (a[1] + b[1]) / 2; d = `M${a[0]},${a[1]} C${a[0]},${m} ${b[0]},${m} ${b[0]},${b[1]}`; lx = (a[0] + b[0]) / 2; ly = m }
    } else {
      const a = [x1 + w1, y1 + h1 / 2], b = [x2, y2 + h2 / 2]
      if (isBack) { const yy = Math.max(y1 + h1, y2 + h2) + 24; d = `M${x1 + w1 / 2},${y1 + h1} C${x1 + w1 / 2},${yy} ${x2 + w2 / 2},${yy} ${x2 + w2 / 2},${y2 + h2}`; lx = (x1 + x2) / 2; ly = yy }
      else { const m = (a[0] + b[0]) / 2; d = `M${a[0]},${a[1]} C${m},${a[1]} ${m},${b[1]} ${b[0]},${b[1]}`; lx = m; ly = (a[1] + b[1]) / 2 }
    }
    const on = hot.has(e.from) && hot.has(e.to)
    return `<path class="edge${isBack ? ' back' : ''}${on ? ' hot' : ''}" d="${d}" marker-end="url(#gm)"/>${e.label ? `<text class="el" x="${lx}" y="${ly - 3}" text-anchor="middle">${esc(String(e.label).slice(0, 40))}</text>` : ''}`
  }).join('')
  const nodes = g.nodes.map(n => {
    const [x, y, w, h] = pos.get(n.id)
    const on = s && (s.id === n.id)
    const ent = lookNow().names && !isAddr(n.id) && isName(n.id) ? ` style="--e:${paint8(hashSlot(n.id))}"` : ''
    return `<g class="node${on ? ' sel' : ''}${nodeHit(n, o.mark) ? ' cur' : ''}${ent ? ' ent' : ''}" data-id="${esc(n.id)}"${ent} transform="translate(${x},${y})"><rect width="${w}" height="${h}" rx="5"/><text x="9" y="16">${esc(n.label.slice(0, 58))}</text>${
      n.lines.slice(0, 8).map((l, i) => `<text class="l" x="9" y="${32 + i * LH}">${esc(l.slice(0, 56))}</text>`).join('')}</g>`
  }).join('')
  el.innerHTML = `<div class="graph"><svg width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}"><defs><marker id="gm" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8f98a8"/></marker></defs>${edges}${nodes}</svg></div>`
  el.querySelector('svg').addEventListener('click', e => {
    const n = e.target.closest('.node'); if (!n) return
    const node = byId.get(n.dataset.id)
    const value = { id: node.id, label: node.label }
    fire(t, 'click', { ...value, address: isAddr(node.id) ? node.id : null, function: v?.function ?? null }, value)
  })
}

// ui.buttons(): actions recorded in the script, filled with the state when pressed; a feed's start/stop with its status
R.buttons = (t, el) => {
  const bs = t.opts?.buttons || []
  el.innerHTML = `<div class="buttons">${bs.map((b, i) => {
    if (!b.feed) return `<button type="button" class="btn${b.tone ? ' ' + esc(b.tone) : ''}" data-i="${i}">${esc(b.label)}</button>`
    const st = S.local.running?.[b.feed] || 'idle', on = st === 'running'
    const n = (S.local[b.feed] || []).length
    return `<span class="feedbtn"><button type="button" class="btn${on ? '' : ' primary'}" data-i="${i}" aria-pressed="${on}">${on ? '■ Stop' : '▶ Start'} ${esc(b.label)}</button><span class="muted">${esc(st)} · ${n} item${n === 1 ? '' : 's'}</span></span>`
  }).join('')}</div>`
  el.querySelector('.buttons').addEventListener('click', e => {
    const btn = e.target.closest('button[data-i]'); if (!btn) return
    const b = bs[+btn.dataset.i]
    if (b.feed) dispatch([{ type: S.local.running?.[b.feed] === 'running' ? 'feeds/stop' : 'feeds/start', name: b.feed }])
    else dispatch((b.actions || []).map(tpl => Store.fill(tpl, {}, view())))
  })
}

R.path = (t, el, v, o) => {
  const steps = Array.isArray(v) ? v : v?.steps || v?.path || []
  const s = sel(t.id)
  el.innerHTML = `<div class="chain">${steps.map((st, i) => `<div class="st${same(s, st) ? ' sel' : ''}${hits(st.fn, o.mark) ? ' cur' : ''}${st.step === 'constant' ? ' bad' : ''}" data-i="${i}"><div class="h"><span class="pill">${esc(st.step || '')}</span><span>${st.fn ? nameTag(st.fn) : ''}</span><span class="muted">${esc(st.at || '')}</span></div><div class="v">${esc(st.value ?? st.member ?? '')}</div></div>`).join('')}</div>`
  el.querySelector('.chain').addEventListener('click', e => { const c = e.target.closest('.st'); if (c) fire(t, 'click', steps[+c.dataset.i], steps[+c.dataset.i]) })
}

const TONES = ['#3dbac2', '#7aa7f2', '#e8c25a', '#ec6d92', '#b48ef0', '#7cd992', '#f0a35e', '#5fd3e8']
R.hex = (t, el, v, o) => {
  let bytes = v, fields = o.fields || []
  const session = v && v.session, legendOn = v && v.legend !== undefined ? v.legend : true
  if (v && typeof v === 'object' && v.hex && typeof v.hex === 'object') { fields = v.fields || fields; bytes = v.hex }
  else if (v && typeof v === 'object' && v.fields && v.hex) fields = v.fields
  const hex = typeof bytes === 'string' ? bytes : bytes?.hex || ''
  const base = parseInt(bytes?.address || '0x0', 16) || 0
  const data = []
  for (let i = 0; i + 1 < hex.length && data.length < 8192; i += 2) data.push(parseInt(hex.slice(i, i + 2), 16))
  fields = (Array.isArray(fields) ? fields : []).map((f, i) => ({ ...f, off: (typeof f.at === 'string' ? parseInt(f.at, 16) - base : f.offset) ?? 0, tone: f.issue ? '#ec6d92' : f.pad ? '#5b6270' : TONES[i % TONES.length] }))
  const byteField = new Map()
  for (const f of fields) for (let k = 0; k < (f.size || 1); k++) byteField.set(f.off + k, f)
  const followed = o.follow ? sel(o.follow) : null
  const s = followed && followed.from !== undefined ? { ...followed, from: followed.from - base } : sel(t.id)
  const inSel = i => s && s.from !== undefined && i >= s.from && i < s.from + (s.size || 1)
  const curAt = isAddr(o.mark) ? num(o.mark) - base : -1
  const rows = []
  for (let r = 0; r < data.length; r += 16) {
    const cells = [], asc = []
    for (let i = r; i < Math.min(r + 16, data.length); i++) {
      const f = byteField.get(i)
      const style = f && !inSel(i) ? ` style="background:${f.tone}33;box-shadow:inset 0 -2px 0 ${f.tone}"` : ''
      const tip = f ? [`${f.name} = ${typeof f.value === 'string' ? f.value : JSON.stringify(f.value)}`, f.kind && `${f.kind} · ${f.size} byte${f.size === 1 ? '' : 's'} at ${f.at}`, f.doc, f.check && `check: ${f.check}`, f.issue && `⚠ ${f.issue}`].filter(Boolean).join('\n') : ''
      cells.push(`<span class="b${(i - r) === 8 ? ' g8' : ''}${inSel(i) ? ' sel' : ''}${i === curAt ? ' cur' : ''}${f && f.issue ? ' bad' : ''}" data-i="${i}"${style} title="${esc(tip)}">${data[i].toString(16).padStart(2, '0')}</span>`)
      asc.push(data[i] >= 32 && data[i] < 127 ? esc(String.fromCharCode(data[i])) : '.')
    }
    rows.push(`<div class="row"><span class="off">${(base + r).toString(16).padStart(8, '0')}</span><span>${cells.join('')}</span><span class="asc">${asc.join('')}</span></div>`)
  }
  const shown = legendOn ? fields.filter(f => !f.pad) : []
  const bar = session && s && s.from !== undefined ? defineBar(session, s, base) : ''
  el.innerHTML = bar + (shown.length ? `<div class="legend">${shown.map(f => `<button type="button" data-f="${fields.indexOf(f)}" title="${esc([f.doc, f.issue && '⚠ ' + f.issue].filter(Boolean).join('\n'))}"><i style="background:${f.tone}"></i>${esc(f.name.split('.').slice(-2).join('.'))} <span class="muted">${esc(typeof f.value === 'string' ? f.value : JSON.stringify(f.value ?? ''))}</span>${f.check ? `<span class="chk ${f.check}">${f.check === 'ok' ? '✓' : '✗'}</span>` : ''}</button>`).join('')}</div>` : '')
    + `<div class="hex">${rows.join('')}</div>`
  if (followed && followed.from !== undefined) requestAnimationFrame(() => el.querySelector('.hex .b.sel')?.scrollIntoView({ block: 'center' }))
  el.querySelector('.define')?.addEventListener('click', e => {
    const b = e.target.closest('button[data-as]'); if (!b) return
    const name = el.querySelector('.define input').value.trim() || null
    if (name && !/^[A-Za-z_$][\w$]*$/.test(name)) { toast('A field name is a JavaScript name.'); return }
    dispatch([{ type: `${session}/define`, at: s.from, as: b.dataset.as, name, target: 'root' }])
  })
  let anchor = null
  const pick = value => fire(t, 'click', value, value)
  el.querySelector('.hex').addEventListener('click', e => {
    const b = e.target.closest('.b'); if (!b) return
    const i = +b.dataset.i
    if (e.shiftKey && anchor !== null) { const from = Math.min(anchor, i); pick({ from, size: Math.abs(i - anchor) + 1, address: '0x' + (base + from).toString(16) }) }
    else { anchor = i; const f = byteField.get(i); pick(f ? { from: f.off, size: f.size, field: f.name, address: '0x' + (base + f.off).toString(16) } : { from: i, size: 1, address: '0x' + (base + i).toString(16) }) }
  })
  el.querySelector('.legend')?.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const f = fields[+b.dataset.f]; pick({ from: f.off, size: f.size, field: f.name, address: '0x' + (base + f.off).toString(16) }) })
}

// a session's hex tile: define the selected bytes as a field (the same <session>/define action the agent dispatches)
function defineBar(session, s, base) {
  const n = s.size || 1
  const types = n === 1 ? ['u8', 'i8', 'bool'] : n === 2 ? ['u16.le', 'u16.be', 'i16.le', 'i16.be'] : n === 4 ? ['u32.le', 'u32.be', 'i32.le', 'f32.le', 'u32.le.unix()', 'u32.be.ipv4()'] : n === 8 ? ['u64.le', 'u64.be', 'f64.le'] : []
  const all = [...types, `bytes(${n})`, `str(${n}).untilNul()`, `magic([${'…'}])`].filter(x => !x.includes('…'))
  return `<div class="define"><span class="muted">${n} byte${n === 1 ? '' : 's'} at 0x${(base + s.from).toString(16)}: define as</span>${all.map(x => `<button type="button" class="btn small" data-as="${esc(x)}">${esc(x)}</button>`).join('')}<input type="text" placeholder="name" aria-label="Field name" spellcheck="false"></div>`
}

// ninq/fmt: the structure of what was decoded, with offsets, docs, checks and issues
R.tree = (t, el, v, o) => {
  if (!v || typeof v !== 'object') { el.innerHTML = '<div class="empty">Nothing decoded.</div>'; return }
  const s = sel(t.id)
  const node = (n, depth) => {
    const at = n.start !== undefined ? `<span class="off">${(n.start).toString(16).padStart(4, '0')}</span>` : ''
    const size = n.end !== undefined && n.start !== undefined ? `<span class="sz">${n.end - n.start}</span>` : ''
    const badges = `${n.check ? `<span class="chk ${n.check}" title="check ${n.check}">${n.check === 'ok' ? '✓' : '✗'}</span>` : ''}${n.issue ? `<span class="iss" title="${esc(n.issue)}">⚠</span>` : ''}${n.case !== undefined ? `<span class="case" title="the case chosen">${esc(n.case)}</span>` : ''}${n.stream ? `<span class="muted" title="decoded from transformed bytes"> ⟨${esc(n.stream.split('(').pop().replace(')', ''))}⟩</span>` : ''}`
    const title = esc([n.path, n.kind, n.doc, n.issue && '⚠ ' + n.issue].filter(Boolean).join('\n'))
    const on = s && s.path === n.path ? ' sel' : ''
    const label = `<span class="row${on}" data-path="${esc(n.path || '')}" data-from="${n.start ?? ''}" data-size="${n.end !== undefined ? n.end - n.start : ''}" title="${title}">${at}<span class="nm${n.hidden ? ' muted' : ''}">${esc(n.name)}</span><span class="ty">${esc(n.kind || '')}</span>${n.value !== undefined && !n.children ? `<span class="val">${esc(typeof n.value === 'string' ? n.value : JSON.stringify(n.value))}</span>` : n.value !== undefined ? `<span class="muted">${esc(n.value)}</span>` : ''}${badges}${size}${n.doc ? `<span class="doc">${esc(n.doc)}</span>` : ''}</span>`
    if (!n.children) return `<div class="leaf">${label}</div>`
    return `<details ${depth < (o.open ?? 2) ? 'open' : ''}><summary>${label}</summary>${n.children.map(c => node(c, depth + 1)).join('')}</details>`
  }
  el.innerHTML = `<div class="ftree">${node(v, 0)}</div>`
  el.querySelector('.ftree').addEventListener('click', e => {
    const r = e.target.closest('.row'); if (!r || !r.dataset.path) return
    if (e.target.closest('summary') && !e.altKey && e.offsetX < 14) return
    fire(t, 'click', { path: r.dataset.path, from: +r.dataset.from, size: +r.dataset.size }, { path: r.dataset.path, from: +r.dataset.from, size: +r.dataset.size })
  })
}

// docs: doc-shaped data (a grammar's .docs(), a bench's workspace.docs()), with links between its parts
R.docs = (t, el, v) => {
  if (!v || !v.types) return R.json(t, el, v)
  const id = x => `doc-${t.id}-${String(x).replace(/[^\w.-]/g, '_')}`
  const link = name => v.types.some(x => x.name === name) ? `<a href="#${id(name)}" data-go="${esc(name)}">${esc(name)}</a>` : esc(name)
  const linkPath = p => { const [ty, f] = String(p).split('.'); return v.types.some(x => x.name === ty) ? `<a href="#${id(p)}" data-go="${esc(p)}">${esc(p)}</a>` : esc(p) }
  const field = (ty, f) => `<tr id="${id(ty.name + '.' + f.name)}"${f.hidden ? ' class="muted"' : ''}>
    <td class="off">${f.offset === null || f.offset === undefined ? '…' : '0x' + f.offset.toString(16)}</td>
    <td><b>${esc(f.name)}</b></td>
    <td>${f.ref ? link(f.ref) : f.refs ? f.refs.map(link).join(' | ') : esc(f.type)}${f.ref ? `<span class="muted"> ${esc(f.type.replace(f.ref, '').trim())}</span>` : ''}</td>
    <td>${[f.summary && esc(f.summary), f.units && `<span class="muted">(${esc(f.units)})</span>`, f.constant && `always <code>${esc(f.constant)}</code>`,
      f.check && `<span class="chk ok">check</span> ${esc(f.check)}`, f.derived && '<span class="muted">computed when encoding</span>',
      f.reads && `reads ${f.reads.map(r => r.startsWith('$') ? esc(r) : linkPath(ty.name + '.' + r.split('.')[0])).join(', ')}`,
      f.readsTo && f.readsTo.length && `reads ${f.readsTo.map(link).join(', ')}`,
      f.keysTo && f.keysTo.length && `keys ${f.keysTo.map(k => `<kbd>${esc(k)}</kbd>`).join(' ')}`,
      f.readBy && `read by ${f.readBy.map(linkPath).join(', ')}`,
      f.values && `<span class="vals">${f.values.map(x => `<code>${esc(x.value)}</code> ${esc(x.name)}`).join(' · ')}</span>`,
      f.cases && `cases: ${f.cases.map(c => `<code>${esc(c.key)}</code> → ${c.ref ? link(c.ref) : esc(c.type)}${c.summary ? ` <span class="muted">${esc(c.summary)}</span>` : ''}`).join('; ')}`,
      f.dynamic && '<span class="muted">its doc depends on the value</span>'].filter(Boolean).join('<br>')}</td></tr>`
  el.innerHTML = `<div class="fdocs">${v.types.map(ty => `<section id="${id(ty.name)}">
    <h3>${esc(ty.name)} <span class="muted">${ty.kind && ty.kind !== 'struct' ? esc(ty.kind) : ty.size === 'varies' ? 'size varies' : `${ty.size} bytes`}${ty.endian ? ` · ${ty.endian === 'le' ? 'little' : ty.endian === 'be' ? 'big' : ty.endian}-endian` : ''}</span></h3>
    ${ty.summary ? `<p>${esc(ty.summary)}</p>` : ''}${ty.details ? `<p class="muted">${esc(ty.details)}</p>` : ''}${ty.spec ? `<p class="muted">Spec: ${esc(ty.spec)}</p>` : ''}${ty.example ? `<p class="muted">Example: ${esc(ty.example)}</p>` : ''}
    ${ty.fields.length ? `<table class="t mini"><thead><tr><th>offset</th><th>field</th><th>type</th><th>about</th></tr></thead><tbody>${ty.fields.map(f => field(ty, f)).join('')}</tbody></table>` : ''}
    ${ty.usedBy ? `<p class="muted">Used by ${ty.usedBy.map(linkPath).join(', ')}</p>` : ''}${ty.see && ty.see.length ? `<p class="muted">See ${ty.see.map(link).join(', ')}</p>` : ''}
  </section>`).join('')}${v.sample ? `<section><h3>This file <span class="muted">${esc(v.sample.source || '')} · ${v.sample.issues ?? 0} issue${v.sample.issues === 1 ? '' : 's'}</span></h3><table class="t mini"><tbody>${(v.sample.values || []).slice(0, 200).map(x => `<tr><td class="off">${esc(x.offset)}</td><td>${linkPath(x.path.split('.').slice(0, 2).join('.').replace(/\[\d+\]/g, ''))}</td><td>${esc(typeof x.value === 'string' ? x.value : JSON.stringify(x.value))}</td><td class="muted">${esc(x.doc || '')}</td></tr>`).join('')}</tbody></table></section>` : ''}</div>`
  el.querySelector('.fdocs').addEventListener('click', e => {
    const a = e.target.closest('a[data-go]'); if (!a) return
    e.preventDefault()
    const target = el.querySelector(`#${CSS.escape(id(a.dataset.go))}`)
    if (target) { target.scrollIntoView({ block: 'start', behavior: 'smooth' }); target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 900) }
  })
}

R.struct = (t, el, v) => {
  const fields = Array.isArray(v) ? v : v?.fields || v?.members || []
  const total = Math.max(1, v?.size || fields.reduce((a, f) => Math.max(a, (f.offset || 0) + (f.size || 0)), 0))
  const s = sel(t.id)
  el.innerHTML = `${v?.name ? `<div class="legend"><b>struct ${esc(v.name)}</b><span class="muted">${total} bytes</span></div>` : ''}<table class="t"><thead><tr><th>offset</th><th>size</th><th>name</th><th>type</th>${fields.some(f => 'value' in f) ? '<th>value</th>' : ''}<th>layout</th></tr></thead><tbody>${
    fields.map((f, i) => `<tr data-i="${i}" class="${same(s, f) ? 'sel' : ''}"><td class="mono">0x${(f.offset || 0).toString(16)}</td><td class="num">${f.size ?? ''}</td><td>${esc(f.name)}</td><td class="mono">${esc(f.type || '')}</td>${'value' in f ? `<td class="mono">${fmt(f.value)}</td>` : fields.some(g => 'value' in g) ? '<td></td>' : ''}<td style="min-width:140px"><div style="margin-left:${(f.offset || 0) / total * 100}%;width:${Math.max(1, (f.size || 0) / total * 100)}%;height:10px;background:${TONES[i % TONES.length]};border-radius:2px"></div></td></tr>`).join('')}</tbody></table>`
  el.querySelector('tbody').addEventListener('click', e => { const tr = e.target.closest('tr'); if (tr) fire(t, 'click', fields[+tr.dataset.i], fields[+tr.dataset.i]) })
}

R.diff = (t, el, v) => {
  const text = typeof v === 'string' ? v : v?.diff ?? (Array.isArray(v) ? v.join('\n') : '')
  const lines = Array.isArray(text) ? text : String(text).split('\n')
  const L = [], Rr = []
  let dels = [], adds = []
  const flush = () => { const n = Math.max(dels.length, adds.length); for (let i = 0; i < n; i++) { L.push(dels[i] !== undefined ? ['del', dels[i]] : ['', '']); Rr.push(adds[i] !== undefined ? ['add', adds[i]] : ['', '']) } dels = []; adds = [] }
  for (const l of lines) {
    if (l.startsWith('---') || l.startsWith('+++')) continue
    if (l.startsWith('@@')) { flush(); L.push(['hd', l]); Rr.push(['hd', '']); continue }
    if (l.startsWith('-')) { dels.push(l.slice(1)); continue }
    if (l.startsWith('+')) { adds.push(l.slice(1)); continue }
    flush(); L.push(['', l.slice(1)]); Rr.push(['', l.slice(1)])
  }
  flush()
  el.innerHTML = `<div class="diff">${L.map((a, i) => `<div class="l ${a[0]}">${esc(a[1])}</div><div class="${Rr[i][0]}">${esc(Rr[i][1])}</div>`).join('')}</div>${L.length ? '' : '<div class="empty">No differences.</div>'}`
}

R.ribbon = (t, el, v, o) => {
  const rows = (Array.isArray(v) ? v : []).filter(r => r && typeof r === 'object')
  const key = o.value || 'entropy', max = o.max || 8
  const total = rows.reduce((a, r) => a + Math.max(r.size || 0, 1), 0) || 1
  const s = sel(t.id)
  const color = r => { const x = Math.max(0, Math.min(1, (r[key] ?? 0) / max)); return x > 0.9 ? '#ec6d92' : `hsl(${186 - x * 40} ${30 + x * 45}% ${28 + x * 30}%)` }
  el.innerHTML = `<div class="ribbon">${rows.map((r, i) => `<div data-i="${i}" class="${same(s, r) ? 'sel' : ''}" style="flex:${Math.max(r.size || 0, total / 300)} 1 0;background:${color(r)}" title="${esc(r.name)} · ${esc(r.size)} bytes · ${key} ${esc(r[key])}">${esc(r.name)}</div>`).join('')}</div>`
  const sub = document.createElement('div')
  el.appendChild(sub)
  R.table(t, sub, rows, { columns: o.columns, mark: o.mark })
  el.querySelector('.ribbon').addEventListener('click', e => { const d = e.target.closest('[data-i]'); if (d) fire(t, 'click', rows[+d.dataset.i], rows[+d.dataset.i]) })
}

R.heat = (t, el, v, o) => {
  let rows = Array.isArray(v) ? v : []
  let rowKey, cols
  if (o.rows && o.cols) {                                    // long rows: {row, col, value}
    const rk = [...new Set(rows.map(r => r[o.rows]))], ck = [...new Set(rows.map(r => r[o.cols]))]
    const m = new Map(rows.map(r => [r[o.rows] + '\u0000' + r[o.cols], r[o.value || 'value']]))
    rows = rk.map(k => ({ __k: k, ...Object.fromEntries(ck.map(c => [c, m.get(k + '\u0000' + c)])) }))
    rowKey = '__k'; cols = ck.map(String)
  } else {
    rowKey = o.label || Object.keys(rows[0] || {}).find(k => typeof rows[0][k] === 'string') || Object.keys(rows[0] || {})[0]
    cols = o.columns || [...new Set(rows.flatMap(r => Object.keys(r)))].filter(k => k !== rowKey)
  }
  const nums = rows.flatMap(r => cols.map(c => r[c])).filter(x => typeof x === 'number')
  const lo = Math.min(...nums, 0), hi = Math.max(...nums, 1)
  const tone = x => {
    if (typeof x === 'number') { const f = (x - lo) / (hi - lo || 1); return `background:rgba(61,186,194,${0.12 + 0.88 * f})` }
    if (x === true || x === 'ok' || x === 'yes') return 'background:#3dbac2'
    if (x === false || x === 'fail' || x === 'no' || x === 'error') return 'background:#ec6d92'
    if (x === undefined || x === null || x === '' || x === 'absent') return 'background:#262a32'
    return 'background:#e8c25a'
  }
  const s = sel(t.id)
  el.innerHTML = `<div style="overflow:auto"><table class="heat"><thead><tr><th></th>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr class="${hits(r[rowKey], o.mark) ? 'cur' : ''}"><th>${esc(r[rowKey])}</th>${cols.map(c => {
    const x = r[c]; const on = s && s.row === r[rowKey] && s.col === c
    return `<td data-i="${i}" data-c="${esc(c)}" class="${on ? 'sel' : ''}" style="${tone(x)}" title="${esc(r[rowKey])} · ${esc(c)}: ${esc(JSON.stringify(x))}">${typeof x === 'number' ? esc(Math.round(x * 100) / 100) : ''}</td>`
  }).join('')}</tr>`).join('')}</tbody></table></div>`
  el.querySelector('tbody').addEventListener('click', e => {
    const td = e.target.closest('td'); if (!td) return
    const r = rows[+td.dataset.i]
    const value = { row: r[rowKey], col: td.dataset.c, value: r[td.dataset.c] ?? null }
    fire(t, 'click', value, value)
  })
}

R.bars = (t, el, v, o) => {
  const link = linked(t, (Array.isArray(v) ? v : []).filter(r => r && typeof r === 'object'), o)
  const rows = link.rows
  const lk = o.label || Object.keys(rows[0] || {}).find(k => typeof rows[0][k] === 'string')
  const vk = o.value || Object.keys(rows[0] || {}).find(k => typeof rows[0][k] === 'number')
  const max = Math.max(1, ...rows.map(r => r[vk] || 0))
  const s = sel(t.id)
  el.innerHTML = `<div class="bars">${rows.slice(0, 300).map((r, i) => `<div class="bar${same(s, r) ? ' sel' : ''}${hits(r[lk], o.mark) ? ' cur' : ''}${link.dim && link.dim(r) ? ' dim' : ''}" data-i="${i}"><span class="lb" title="${esc(r[lk])}">${nameTag(r[lk])}</span><span><div class="tr" style="width:${(r[vk] || 0) / max * 100}%"></div></span><span class="vl">${esc(r[vk])}</span></div>`).join('')}</div>`
  el.querySelector('.bars').addEventListener('click', e => { const b = e.target.closest('.bar'); if (b) fire(t, 'click', rows[+b.dataset.i], rows[+b.dataset.i]) })
}

// --- the general-purpose widgets (widgets.js): they add to R, and give back what the dock uses of them ------------
const { kindOf, linkKey, viewsMenu, paged, pagedTable, linked, keyOf, inSet, choose, isSpark, spark } =
  window.NinqWidgets({ R, S, fire, dispatch, sel, same, esc, api, enc, toast, view, Store, TONES, paint8, hashSlot, refresh, fmt, NAME_COLS, isName, nameTag })

// --- script drawer ---------------------------------------------------------------------------------------------
$('#toggle-script').addEventListener('click', () => { const d = $('#script'); d.hidden = !d.hidden; $('#toggle-script').setAttribute('aria-pressed', String(!d.hidden)) })
$('#script-text').addEventListener('input', () => { S.dirty = true; $('#script-state').textContent = 'edited' })
$('#script-text').addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveScript() }
  if (e.key === 'Tab') { e.preventDefault(); const ta = e.target, a = ta.selectionStart; ta.setRangeText('  ', a, ta.selectionEnd, 'end'); S.dirty = true }
})
async function saveScript() {
  const source = $('#script-text').value
  await busy(async () => { const out = await api('PUT', `ws/${enc()}/script`, { source }); S.dirty = false; show(out) })
}
$('#script-save').addEventListener('click', saveScript)
$('#script-revert').addEventListener('click', () => { S.dirty = false; $('#script-text').value = S.bench.script; $('#script-banner').hidden = true; $('#script-state').textContent = '' })
$('#script-load').addEventListener('click', () => { S.dirty = false; $('#script-text').value = S.lastScript; $('#script-banner').hidden = true; $('#script-state').textContent = '' })

// --- top bar -------------------------------------------------------------------------------------------------------
$('#ws').addEventListener('change', e => open(e.target.value))
$('#rerun').addEventListener('click', () => open(S.name, true))
const menus = [['#tiles-btn', '#tiles-menu'], ['#history-btn', '#history-menu'], ['#look-btn', '#look-menu'], ['#store-btn', '#store-menu']]
for (const [b, m] of menus) $(b).addEventListener('click', () => {
  const el = $(m); el.hidden = !el.hidden; $(b).setAttribute('aria-expanded', String(!el.hidden))
  if (!el.hidden && m === '#history-menu') showHistory()
  if (!el.hidden && m === '#look-menu') lookMenu()
  if (!el.hidden && m === '#store-menu') showStore()
})

// --- the store inspector: what runs where, what each tile read, who last changed each part of the state ------------
async function showStore() {
  const m = $('#store-menu'), st = S.bench?.store
  if (!st) { m.innerHTML = '<div class="lab">Run the bench first.</div>'; return }
  let blame = {}
  try { blame = await api('GET', `ws/${enc()}/blame`) } catch (e) { /* shown without it */ }
  const ago = t => { const x = Math.round(Date.now() / 1000 - t); return x < 60 ? `${x}s` : x < 3600 ? `${Math.round(x / 60)}m` : `${Math.round(x / 3600)}h` }
  const who = path => { const b = Object.entries(blame).find(([k]) => k === path || k.startsWith(path + '.')); return b ? `${esc(b[1].by)} · ${esc(b[1].types.join(', '))}${b[1].why ? ` · <i>${esc(b[1].why)}</i>` : ''} · ${ago(b[1].time)} ago` : '<span class="muted">not changed yet</span>' }
  const row = cells => `<tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`
  const table = (head, rows) => rows.length ? `<table class="t mini"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>` : '<div class="lab">none</div>'
  const view0 = view()
  m.innerHTML = `<div class="lab">Where each piece runs. Reducers and selectors are pure, so they run here and on the server; the script, builders, effects and producers run on the server.</div>
    <h4>Slices</h4>${table(['slice', 'kind', 'runs', 'kept', 'last change'], [
      ['nav', { kind: 'cursor', runs: 'page + server', persist: true, scope: 'bench' }], ...Object.entries(st.slices).filter(([k]) => k !== 'nav')]
      .map(([k, v]) => row([`<b>${esc(k)}</b>`, esc(v.kind) + (v.reducers?.length ? ` <span class="muted">${esc(v.reducers.join(', '))}</span>` : ''), esc(v.runs),
        esc(v.scope === 'project' ? 'project (every bench)' : v.persist === false ? 'memory' : 'script'), who(k)])))}
    <h4>Selectors</h4>${table(['s.derived', 'runs', 'now'], Object.entries(st.selectors).map(([k, v]) => row([`<b>${esc(k)}</b>`, esc(v.runs), `<code>${esc((JSON.stringify(view0.derived?.[k]) ?? '').slice(0, 120))}</code>`])))}
    <h4>Tiles</h4>${table(['tile', 'built', 'worked out', 'reads', 'status'], Object.entries(st.tiles).map(([k, v]) => {
      const t = S.bench.tiles[k] || {}
      return row([`<b>${esc(k)}</b>`, esc(v.built), esc(v.computed), esc((t.reads || v.reads || []).join(', ') || '—'), esc(t.status || '') + (t.tags?.length ? ` <span class="muted">${esc(t.tags.join(' '))}</span>` : '')])
    }))}
    <h4>On the server</h4>${table(['what', 'runs'], [...Object.keys(st.effects).map(k => row([`effect for <b>${esc(k)}</b>`, 'server, before the reducers'])),
      ...Object.keys(st.producers).map(k => row([`producer for the feed <b>${esc(k)}</b>`, `server (worker) · ${esc(S.local.running?.[k] || 'idle')}`])),
      row([`the script <span class="muted">reads ${esc((st.script.reads || []).join(', ') || 'nothing of the state')}</span>`, 'server: runs again when what it read changes'])])}
    <h4>Other parts of the state</h4>${table(['path', 'last change'], ['selection', 'params', 'layout', 'look'].map(k => row([esc(k), who(k)])))}`
}
document.addEventListener('click', e => { if (!e.target.closest('.menu')) for (const [b, m] of menus) { $(m).hidden = true; $(b).setAttribute('aria-expanded', 'false') } })
$('#undo').addEventListener('click', () => undo(false))
$('#redo').addEventListener('click', () => undo(true))
async function showHistory() {
  const m = $('#history-menu')
  m.innerHTML = '<div class="lab">Loading…</div>'
  try {
    const out = await api('GET', `ws/${enc()}/history?limit=40`)
    const ago = t => { const s = Math.round(Date.now() / 1000 - t); return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h` }
    const what = h => h.kind === 'do' || h.kind === 'event' ? (h.actions || []).map(a => a.type + (a.items ? ` ×${a.items}` : a.status ? ` ${a.status}` : '')).join(', ')
      : h.kind === 'script' ? `script: ${h.op}` : `${h.kind} #${h.of}`
    m.innerHTML = `<div class="lab">Changes to this workspace, newest first. ↺ puts the bench back as it was after that step (you can undo that too).</div>${out.history.map(h => `<div class="hist${h.undone ? ' undone' : ''}${h.kind === 'event' ? ' bg' : ''}"><span class="pill ${h.by === 'agent' ? 'agent' : ''}">${esc(h.by)}</span><span class="what">${esc(what(h))}${h.why ? `<i class="why">${esc(h.why)}</i>` : ''}</span><span class="muted">${ago(h.time)}</span>${h.kind === 'do' ? `<button type="button" class="restore" data-n="${h.n}" title="Back to the bench as it was after this step" aria-label="Back to step ${h.n}">↺</button>` : '<span></span>'}</div>`).join('') || '<div class="lab">Nothing yet.</div>'}`
    m.onclick = async e => {
      const b = e.target.closest('.restore'); if (!b) return
      e.stopPropagation()
      try { accept(await api('POST', `ws/${enc()}/restore`, { n: +b.dataset.n, client: CLIENT })); showHistory() } catch (err) { toast(err.message) }
    }
  } catch (e) { m.innerHTML = `<div class="lab">${esc(e.message)}</div>` }
}
$('#toggle-agent').addEventListener('click', () => { const d = $('#agent'); d.hidden = !d.hidden; $('#toggle-agent').setAttribute('aria-pressed', String(!d.hidden)); try { localStorage.setItem('ninq.agent', d.hidden ? 'off' : 'on') } catch (e) {} })
$('#new').addEventListener('click', presetsDialog)
function presetsDialog() {
  const m = $('#modal')
  const groups = {}
  for (const p of S.info.presets) (groups[p.group] ||= []).push(p)
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="New workspace"><div class="sh"><b>New workspace</b><span class="grow"></span>
    <label class="newname">Name <input id="newname" type="text" placeholder="from the preset" aria-label="Workspace name"></label><button type="button" class="btn" id="blank">Blank</button><button type="button" class="btn" id="close-modal">Close</button></div>
    <div class="sb">${Object.entries(groups).map(([g, ps]) => `<div class="pgroup"><h3>${esc(g)}</h3><div class="pgrid">${ps.map(p => `<button type="button" class="pcard" data-p="${esc(p.id)}"><b>${esc(p.title)}</b><span>${esc(p.about)}</span></button>`).join('')}</div></div>`).join('')}</div></div>`
  m.hidden = false
  const close = () => { m.hidden = true; m.innerHTML = '' }
  m.querySelector('#close-modal').addEventListener('click', close)
  m.addEventListener('click', e => { if (e.target === m) close() }, { once: true })
  const make = async (preset) => {
    let name = $('#newname').value.trim() || (preset ? preset.replace(/^[a-z]-/, '') : 'scratch')
    const taken = new Set(S.info.workspaces.map(w => w.name))
    let n = name, i = 2
    while (taken.has(n)) n = `${name}-${i++}`
    await busy(async () => { await api('POST', 'workspaces', { name: n, preset }); close(); await loadInfo(); await open(n) })
  }
  m.querySelector('#blank').addEventListener('click', () => make(null))
  for (const b of m.querySelectorAll('.pcard')) b.addEventListener('click', () => make(b.dataset.p))
}

// --- the look: palette, tint, the rule that colors tiles, function names; and one tile's color ------------------------
function lookMenu() {
  const m = $('#look-menu'), look = lookNow()
  const radios = (field, opts) => `<div class="lrow" role="radiogroup" aria-label="${field}">${opts.map(([v, label]) =>
    `<label><input type="radio" name="look-${field}" value="${v}" ${look[field] === v ? 'checked' : ''}> ${label}</label>`).join('')}</div>`
  const strip = name => `<span class="strip">${PALETTES[name].map(c => `<i style="background:${c}"></i>`).join('')}</span>`
  m.innerHTML = `<div class="lab">Color tiles by</div>${radios('by', [['auto', 'auto'], ['cursor', 'cursor'], ['kind', 'kind'], ['function', 'function'], ['none', 'none']])}
    <div class="lab">Palette</div>${radios('palette', Object.keys(PALETTES).map(k => [k, `${k} ${strip(k)}`]))}
    <div class="lab">How much color</div>${radios('tint', [['edge', 'edge'], ['header', 'header'], ['body', 'body']])}
    <div class="sep"></div><label class="lcheck"><input type="checkbox" id="look-names" ${look.names ? 'checked' : ''}> Same color for a function's name in every tile</label>
    <div class="sep"></div><button type="button" id="look-reset">Back to the script's look</button>
    <div class="lab">auto colors by cursor when the bench has more than one, else by kind. Click a tab's dot for one tile.</div>`
  m.onchange = e => {
    const x = e.target
    if (x.id === 'look-names') dispatch([{ type: 'look/set', names: x.checked }])
    else if (x.name?.startsWith('look-')) dispatch([{ type: 'look/set', [x.name.slice(5)]: x.value }])
  }
  m.querySelector('#look-reset').onclick = () => dispatch([{ type: 'look/set', palette: null, tint: null, by: null, names: null }, ...Object.keys(S.local.look?.colors || {}).map(id => ({ type: 'look/color', id, color: null }))])
}
function swatches(id, anchor) {
  const box = $('#swatches'), look = lookNow(), t = S.bench.tiles[id]
  const now = look.colors[id] ?? t.opts?.color ?? null
  box.innerHTML = `<div class="lab">${esc(t.title)}</div><div class="sw">${SLOTS.map(sl => `<button type="button" data-c="${sl}" class="${now === sl ? 'on' : ''}" title="${sl}" aria-label="${sl}" style="background:${paint8(sl, look)}"></button>`).join('')}</div>
    <div class="sw2"><button type="button" data-c="auto">auto</button><button type="button" data-c="none">no color</button></div>`
  const r = anchor.getBoundingClientRect()
  Object.assign(box.style, { left: Math.min(r.left, innerWidth - 230) + 'px', top: r.bottom + 6 + 'px' })
  box.hidden = false
  box.onclick = e => {
    const b = e.target.closest('button'); if (!b) return
    dispatch([{ type: 'look/color', id, color: b.dataset.c === 'auto' ? null : b.dataset.c }])
    box.hidden = true
  }
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('#swatches') && !e.target.closest('.tab .dot')) $('#swatches').hidden = true })

// --- keys: the bench's (ui.keys, slice keys), then the page's own ------------------------------------------------------
function combo(e) {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  return { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, key }
}
function matches(spec, c) {
  const parts = spec.split('+').map(p => p.trim())
  const key = parts.pop()
  const mods = new Set(parts.map(p => p.toLowerCase()))
  const k = key.length === 1 ? key.toLowerCase() : key
  if (k !== c.key) return false
  for (const m of ['ctrl', 'alt', 'meta']) if (mods.has(m) !== c[m]) return false
  if (mods.has('shift') && !c.shift) return false
  if (!mods.has('shift') && c.shift && key.length !== 1) return false
  return true
}
addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#modal').hidden) { $('#modal').hidden = true; return }
  if (e.key === 'Escape' && !$('#swatches').hidden) { $('#swatches').hidden = true; return }
  if (e.target.closest('input, textarea, select, [contenteditable]') || !S.bench) return
  const c = combo(e)
  for (const [spec, templates] of Object.entries(S.bench.keys || {})) {
    if (matches(spec, c)) { e.preventDefault(); dispatch(templates.map(tpl => Store.fill(tpl, {}, view()))); return }
  }
  if (matches('Alt+ArrowLeft', c)) { e.preventDefault(); dispatch([{ type: `${S.focus}/back` }]) }
  else if (matches('Alt+ArrowRight', c)) { e.preventDefault(); dispatch([{ type: `${S.focus}/forward` }]) }
  else if ((c.ctrl || c.meta) && c.key === 'z') { e.preventDefault(); undo(c.shift) }
  else if ((c.ctrl || c.meta) && c.key === 'y') { e.preventDefault(); undo(true) }
})

// --- the agent's proposals: it changed a copy of the bench; look at it, then accept or reject it -----------------------
function proposalBanner() {
  const el = $('#proposal'), p = S.bench?.proposal
  if (!p) { el.hidden = true; return }
  el.hidden = false
  if (p.of) {
    el.innerHTML = `<b>This is the agent's proposal for ${esc(p.of)}.</b> What it changed is only here until you accept it.
      <span class="grow"></span><button type="button" class="btn small" data-go="${esc(p.of)}">Back to ${esc(p.of)}</button>
      <button type="button" class="btn small primary" data-settle="accept" data-of="${esc(p.of)}">Accept</button><button type="button" class="btn small" data-settle="reject" data-of="${esc(p.of)}">Reject</button>`
  } else {
    const n = p.changed?.length || 0
    const what = [p.script && 'its script', n && `${n} part${n === 1 ? '' : 's'} of its state (${[...new Set(p.changed.map(c => c.split('.')[0]))].join(', ')})`].filter(Boolean).join(' and ')
    el.innerHTML = `<b>The agent proposes changes</b> to ${what || 'nothing yet'} in ${p.steps} step${p.steps === 1 ? '' : 's'}${p.behind ? ' <span class="muted">(this bench changed since it started)</span>' : ''}.
      <span class="grow"></span><button type="button" class="btn small" data-go="${esc(p.branch)}">Look at it</button>
      <button type="button" class="btn small primary" data-settle="accept" data-of="${esc(S.name)}">Accept</button><button type="button" class="btn small" data-settle="reject" data-of="${esc(S.name)}">Reject</button>`
  }
}
$('#proposal').addEventListener('click', async e => {
  const go = e.target.closest('[data-go]'), settle = e.target.closest('[data-settle]')
  if (go) open(go.dataset.go)
  if (settle) {
    const of = settle.dataset.of
    await busy(async () => {
      const out = await api('POST', `ws/${encodeURIComponent(of)}/proposal/${settle.dataset.settle}`)
      toast(settle.dataset.settle === 'accept' ? 'Accepted: the bench is now the proposal.' : 'Rejected: the proposal is gone.', true)
      if (S.name !== of) await open(of)
      else if (out.bench) show(out.bench)
      else { S.bench.proposal = null; proposalBanner() }
    })
  }
})

// --- agent -----------------------------------------------------------------------------------------------------------
const form = $('#agent-form')
form.addEventListener('change', () => { const js = form.mode.value === 'js'; form.classList.toggle('js', js); $('#agent-input').placeholder = js ? "dispatch(ui.nav.goto({ fn: 'main' }))" : 'Ask about the binary, or to change the bench…' })
form.addEventListener('submit', async e => {
  e.preventDefault()
  const text = $('#agent-input').value.trim()
  if (!text) return
  try {
    await api('POST', 'agent', { message: text, workspace: S.name, mode: form.mode.value })
    $('#agent-input').value = ''
    pollAgent()
  } catch (err) { toast(err.message) }
})
$('#agent-input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit() } })
$('#agent-stop').addEventListener('click', () => api('POST', 'agent/stop').catch(e => toast(e.message)))
$('#agent-reset').addEventListener('click', async () => { try { await api('POST', 'agent/reset'); $('#agent-log').innerHTML = ''; S.agentSeq = 0; pollAgent() } catch (e) { toast(e.message) } })
function entry(e) {
  const d = document.createElement('div')
  if (e.kind === 'user') { d.className = 'msg user'; d.textContent = (e.mode === 'propose' ? `On a copy (${e.target}): ` : '') + e.text }
  else if (e.kind === 'text') { d.className = 'msg text'; d.innerHTML = md(e.text) }
  else if (e.kind === 'status') { d.className = 'msg status'; d.textContent = e.text }
  else if (e.kind === 'error') { d.className = 'msg error'; d.textContent = e.text }
  else if (e.kind === 'eval') { d.className = 'msg eval'; d.innerHTML = `<div class="mh">eval() · ${esc(e.by)}</div><pre>${esc(e.code)}</pre>` }
  else if (e.kind === 'result') {
    const r = e.result || {}
    const bad = !!r.error
    const body = bad ? r.error : JSON.stringify(r.value, null, 2)
    const extra = [r.evidence?.basis, r.ms !== undefined && `${r.ms} ms`, r.changed?.length && `changed ${r.changed.map(c => c[0]).join(', ')}`, r.note].filter(Boolean).join(' · ')
    d.className = 'msg result' + (bad ? ' bad' : '')
    d.innerHTML = `<div class="mh">${bad ? 'error' : 'result'}${extra ? ' · ' + esc(extra) : ''}</div><pre>${esc((body ?? 'undefined').slice(0, 6000))}</pre>${r.logs?.length ? `<pre class="muted">${esc(r.logs.join('\n'))}</pre>` : ''}`
  }
  return d
}
let polling = false
async function pollAgent() {
  if (polling) return
  polling = true
  try {
    const out = await api('GET', `agent?since=${S.agentSeq}`)
    const log = $('#agent-log')
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40
    for (const e of out.entries) { log.appendChild(entry(e)); S.agentSeq = Math.max(S.agentSeq, e.seq) }
    if (out.entries.length && atEnd) log.scrollTop = log.scrollHeight
    $('#agent-stop').hidden = out.status !== 'running'
    $('#agent-why').textContent = out.status === 'running' ? 'working…' : (out.agent.ready ? '' : out.agent.why)
  } catch (e) { /* the next poll tries again */ }
  polling = false
}

// --- events: the agent, or another tab, changed something -------------------------------------------------------
async function poll() {
  try {
    const out = await api('GET', `events?since=${S.seq}&wait=10`)
    S.seq = Math.max(S.seq, out.seq)
    let reload = false, openName = null, list = false, state = null, drawn = 0
    for (const e of out.events) {
      if (e.type === 'state' && e.name === S.name && e.client !== CLIENT && (e.rev === undefined || e.rev > S.rev)) {
        state = e; S.rev = e.rev ?? S.rev
        if (e.rerun === 'script') reload = true
        drawn += merge(e.tiles, e.gen)
      }
      if (e.type === 'tiles' && e.name === S.name) drawn += merge(e.tiles, e.gen)
      if (e.type === 'invalidated' && e.tiles?.[S.name]) S.note = `${e.tags.join(', ')} changed: ${e.tiles[S.name].join(', ')} again`
      if (e.type === 'proposal' && S.bench) {
        if (e.name === S.name) { S.bench.proposal = e.proposal; proposalBanner() }
        else if (S.name === e.name + '.proposal' && (e.what === 'accepted' || e.what === 'rejected')) openName = e.name
      }
      if (e.type === 'script' && e.name === S.name && e.by !== 'person') reload = true
      if (e.type === 'eval' && e.name === S.name) reload = true
      if (e.type === 'open') openName = e.name
      if (e.type === 'workspaces') list = true
      if (e.type === 'agent') pollAgent()
    }
    if (list || openName) await loadInfo()
    if (openName && openName !== S.name) await open(openName)
    else if (reload) await open(S.name)
    else if (state) { S.state = state.state; S.note = `${state.by} changed ${[...new Set(state.changed.map(x => x.split('.')[0]))].join(', ')}`; rebase(); paint() }
    else if (drawn) paint()
  } catch (e) { await new Promise(r => setTimeout(r, 1500)) }
  setTimeout(poll, 50)
}

// --- start -------------------------------------------------------------------------------------------------------------
// --- the URL: the workspace and where its cursors are (#name?nav=main@0x1189&left=crc16), kept up to date ------------
const cursorNames = () => ['nav', ...Object.entries(S.bench?.slices || {}).filter(([k, v]) => v.cursor && k !== 'nav').map(([k]) => k)]
function hashOf() {
  const parts = []
  for (const k of cursorNames()) {
    const c = S.local[k]
    if (c && (c.fn || c.address)) parts.push(`${k}=${encodeURIComponent(c.fn || '')}${c.address ? '@' + c.address : ''}`)
  }
  return '#' + encodeURIComponent(S.name || '') + (parts.length ? '?' + parts.join('&') : '')
}
function parseHash(h = location.hash) {
  const [name, q = ''] = h.slice(1).split('?')
  const at = {}
  for (const part of q.split('&').filter(Boolean)) {
    const [k, v = ''] = part.split('=')
    const [fn, address] = decodeURIComponent(v).split('@')
    at[k] = { fn: fn || null, address: address || null }
  }
  return { name: decodeURIComponent(name), at }
}
function goTo(at) {
  const acts = []
  for (const [k, c] of Object.entries(at)) {
    const now = S.local[k]
    if (!now || !cursorNames().includes(k)) continue
    if ((c.fn && c.fn !== now.fn) || (c.address && c.address !== now.address)) acts.push({ type: `${k}/goto`, ...(c.fn ? { fn: c.fn } : {}), ...(c.address ? { address: c.address } : {}) })
  }
  dispatch(acts)
}
$('#copy-link').addEventListener('click', async () => {
  const url = location.origin + location.pathname + hashOf()
  try { await navigator.clipboard.writeText(url); toast('Copied a link to this bench, at its cursors.', true) } catch (e) { toast(url, true) }
})

async function start() {
  try { if (localStorage.getItem('ninq.agent') === 'off') { $('#agent').hidden = true; $('#toggle-agent').setAttribute('aria-pressed', 'false') } } catch (e) {}
  await loadInfo()
  const want = parseHash()
  const names = S.info.workspaces.map(w => w.name)
  addEventListener('hashchange', async () => {
    const h = parseHash()
    if (h.name && h.name !== S.name) await open(h.name)
    goTo(h.at)
  })
  await open(names.includes(want.name) || want.name.endsWith('.proposal') ? want.name : names[0])
  goTo(want.at)
  pollAgent()
  poll()
}
start()
}
