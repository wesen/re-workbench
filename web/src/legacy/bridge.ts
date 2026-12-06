// The bridge between the React page and the original widget renderers (R[kind](tile, element, value, options)).
// Ported from app.js: colors (lines 23–78), fire/syncAction/optsOf/hits (231–276), the redraw key (refresh, 374–391),
// draw (392–406). The widgets read `S` (the page state), which here is a facade over the Redux store.
import '../shared/ninq'
import { Store } from '../shared/ninq'
import { client } from '../app/client'
import { store, selectBench, selectLocal, selectView } from '../app/store'
import { page } from '../app/pageSlice'
import { sendActions, showBench, toast as toastThunk } from '../app/actions'
// @ts-ignore generated JavaScript (scripts/extract-legacy.mjs)
import { createLegacyWidgets } from './coreWidgets.js'

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

// --- the page state the widgets read ------------------------------------------------------------------------------
export const S: any = {
  get bench() { return selectBench(store.getState()) },
  get local() { return selectLocal(store.getState()) },
  get name() { return store.getState().page.name },
  get focus() { return store.getState().page.focus },
  sort: {} as Record<string, any>,          // page-only: a table's sort (widgets write it, then call refresh())
  scroll: {} as Record<string, [number, number]>,
  // tile id → { key, el }: the drawn tiles; widgets.js redrawTile() sets key to null and calls refresh()
  bodies: new Map<string, { key: string | null; el: HTMLElement | null }>(),
}
const view = () => selectView(store.getState())
const dispatch = (acts: any[]) => store.dispatch(sendActions(acts))
const toast = (text: string, info?: boolean) => store.dispatch(toastThunk(text, info))
const enc = () => encodeURIComponent(S.name)
const api = (method: any, path: string, body?: unknown) => client.request(method, path, body)
async function busy<T>(fn: () => Promise<T>) {
  store.dispatch(page.actions.busy(1))
  try { return await fn() } catch (e: any) { toast(e.message) } finally { store.dispatch(page.actions.busy(-1)) }
}
const show = (bench: any) => store.dispatch(showBench(bench))
const refresh = () => store.dispatch(page.actions.redraw())

// --- colors: a palette draws eight slots; each tile gets a slot (or none) -------------------------------------------
export const SLOTS = ['teal', 'blue', 'violet', 'pink', 'amber', 'green', 'orange', 'slate']
export const PALETTES: Record<string, string[]> = {
  bench: ['#3dbac2', '#7aa7f2', '#b48ef0', '#ec6d92', '#e8c25a', '#7cd992', '#f0a35e', '#8f98a8'],
  muted: ['#6fa8ab', '#8ea4c8', '#a597c2', '#c28a9c', '#c4ad72', '#8fb894', '#c79a74', '#8a919c'],
  okabe: ['#009E73', '#56B4E9', '#CC79A7', '#D55E00', '#F0E442', '#0072B2', '#E69F00', '#999999'],
}
const KIND_SLOT: Record<string, string> = { listing: 'teal', code: 'teal', table: 'blue', bars: 'blue', ribbon: 'blue', heat: 'blue', graph: 'violet', path: 'violet',
  hex: 'amber', struct: 'amber', diff: 'orange', badge: 'green', notebook: 'green', tray: 'pink', markdown: 'slate', json: 'slate', controls: 'slate',
  tree: 'amber', docs: 'slate', icicle: 'violet', treemap: 'violet', sunburst: 'violet', sankey: 'violet', sequence: 'violet', ranges: 'orange', timeline: 'orange',
  structdiff: 'orange', plot: 'blue', matrix: 'blue', pivot: 'blue', log: 'teal', pixels: 'amber', inspector: 'slate', board: 'green', gallery: 'pink' }
const CURSOR_SLOTS = ['blue', 'amber', 'pink', 'green', 'violet', 'orange']

/** the cursor a synced tile follows: sync: true is the bench's (nav), sync: 'left' is ui.cursor('left') */
export const cursorOf = (t: any): string | null => t?.opts?.sync === true ? 'nav' : t?.opts?.sync || null

export function lookNow() {
  const a = S.bench?.look || {}, b = S.local?.look || {}
  return { palette: 'bench', tint: 'header', by: 'auto', names: false, ...a, ...b, colors: { ...(a.colors || {}), ...(b.colors || {}) } }
}
export function paint8(slot: string | null | undefined, look = lookNow()) {
  if (!slot || slot === 'none') return null
  if (slot.startsWith('#')) return slot
  const i = SLOTS.indexOf(slot)
  return i < 0 ? null : (PALETTES[look.palette] || PALETTES.bench)[i]
}
const cursorsInUse = () => [...new Set(Object.values<any>(S.bench?.tiles || {}).map(cursorOf).filter(Boolean))]
export function cursorSlot(name: string) {
  const sl = S.bench?.slices?.[name]
  if (sl?.color) return sl.color
  if (name === 'nav') return 'teal'
  const named = Object.keys(S.bench?.slices || {}).filter(k => S.bench.slices[k].cursor && k !== 'nav')
  return CURSOR_SLOTS[Math.max(0, named.indexOf(name)) % CURSOR_SLOTS.length]
}
export function hashSlot(text: unknown) {
  let h = 2166136261
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return SLOTS[(h >>> 0) % 7]
}
export function tileSlot(t: any, look = lookNow()) {
  const own = look.colors[t.id] ?? t.opts?.color
  if (own) return own === 'none' ? null : own
  let by = look.by
  if (by === 'auto') by = cursorsInUse().length > 1 ? 'cursor' : 'kind'
  if (by === 'cursor') return cursorOf(t) ? cursorSlot(cursorOf(t)!) : null
  if (by === 'kind') return KIND_SLOT[t.kind] || 'slate'
  if (by === 'function') return t.context?.function ? hashSlot(t.context.function) : null
  return null
}
const NAME_COLS = new Set(['name', 'fn', 'function', 'caller', 'callee', 'in', 'a', 'b', 'from', 'to', 'target', 'handler'])
const isName = (x: unknown) => typeof x === 'string' && x.length < 80 && /^[A-Za-z_][\w:~<>.,() *&]*$/.test(x)
function nameTag(name: unknown, html?: string) {
  const look = lookNow()
  if (!look.names || !isName(name)) return html ?? esc(name)
  return `<span class="ent" style="--e:${paint8(hashSlot(name), look)}">${html ?? esc(name)}</span>`
}

// --- events in tiles ------------------------------------------------------------------------------------------------
export const isAddr = (x: unknown): x is string => typeof x === 'string' && /^0x[0-9a-f]+$/i.test(x)
const num = (x: any) => typeof x === 'number' ? x : isAddr(x) ? parseInt(x, 16) : NaN
function hits(value: any, mark: any): boolean {
  if (mark === null || mark === undefined || value === null || value === undefined) return false
  if (Array.isArray(mark)) return mark.some(m => hits(value, m))
  if (isAddr(mark) || isAddr(value)) return num(value) === num(mark)
  return value === mark
}

/** an event in a tile: its selection (unless the widget says select: false), then its handlers, or the cursor's when synced */
export function fire(t: any, ev: string, payload: any, selection?: any) {
  const acts: any[] = []
  if (selection !== undefined && t.opts?.select !== false) acts.push({ type: 'selection/set', id: t.id, value: selection })
  const handlers = t.opts?.on?.[ev]
  if (cursorOf(t)) store.dispatch(page.actions.focus(cursorOf(t)!))
  if (handlers) for (const tpl of handlers) acts.push(Store.fill(tpl, payload, view()))
  else if (t.opts?.sync) acts.push(syncAction(t, ev, payload))
  dispatch(acts)
}
export function syncAction(t: any, ev: string, p: any) {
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

/** what a widget marks when it is drawn: its ui.bind()s resolved, and the cursor for synced tiles */
export function optsOf(t: any) {
  const o = Store.resolve(t.opts || {}, view())
  if (t.opts?.sync) {
    const nav = S.local[cursorOf(t)!] || {}
    const cfg = t.kind === 'graph' && t.value?.function && t.value?.nodes
    if (o.mark === undefined) o.mark = t.kind === 'graph' ? (cfg ? nav.address ?? nav.fn : nav.fn)
      : t.kind === 'listing' || t.kind === 'hex' ? nav.address : [nav.fn, nav.address]
    if (o.scrollTo === undefined && (t.kind === 'listing' || t.kind === 'hex')) o.scrollTo = nav.address
  }
  return o
}

// --- the widgets ----------------------------------------------------------------------------------------------------
export const W = createLegacyWidgets({ S, esc, fire, dispatch, view, Store, api, enc, toast, busy, show, lookNow, paint8, hashSlot, isAddr, num, hits, NAME_COLS, isName, nameTag, refresh })

export const kindOf = (t: any): string => W.kindOf(t)

/** everything a tile's drawing depends on (app.js refresh()): when it changes, the tile is drawn again */
export function drawKey(t: any) {
  const v = view()
  const bound = t.bound !== undefined ? JSON.stringify(Store.get(v, t.bound) ?? null) : ''
  const look = lookNow()
  const local = S.local
  // controls show the state's params (R.controls reads S.local.params): a change from another client, an undo or an
  // agent must redraw them too. The original's key had no params (app.js:385), so its controls kept the old values
  // until the next run (REWB-002, j7ld).
  const extra = t.kind === 'buttons' ? JSON.stringify([local.running, (t.opts?.buttons || []).map((b: any) => b.feed && (local[b.feed] || []).length)])
    : kindOf(t) === 'controls' ? JSON.stringify(local.params ?? null) : ''
  return [t.hash, t.status, bound, extra, JSON.stringify(optsOf(t)), JSON.stringify(local.selection?.[t.id] ?? null), W.linkKey(t),
    JSON.stringify(S.sort[t.id] ?? null), look.names && look.palette, kindOf(t), JSON.stringify(local.views?.[t.id] ?? null)].join('|')
}

/** A widget draws by replacing its element's HTML, so an input being used would lose its focus and caret when the
 *  tile is drawn again (the controls are, when params change: drawKey). This finds the same input afterwards (by its
 *  data-n, or its id) and gives them back. Returns null when nothing in the tile has the focus. */
function focusIn(el: HTMLElement): (() => void) | null {
  const had = document.activeElement as HTMLInputElement | null
  if (!had || !el.contains(had) || had === el) return null
  const sel = had.dataset.n ? `[data-n="${CSS.escape(had.dataset.n)}"]` : had.id ? `#${CSS.escape(had.id)}` : null
  if (!sel) return null
  const range = typeof had.selectionStart === 'number' ? [had.selectionStart, had.selectionEnd ?? had.selectionStart] : null
  return () => {
    const now = el.querySelector<HTMLInputElement>(sel)
    if (!now) return
    now.focus()
    if (range && now.type === 'text') now.setSelectionRange(range[0], range[1])
  }
}

/** draw one tile into its element (app.js draw(), without the footer: React draws that) */
export function draw(t: any, el: HTMLElement) {
  const keep = [el.scrollTop, el.scrollLeft]
  el.classList.toggle('stale', t.status === 'stale')
  el.setAttribute('aria-busy', String(t.status === 'loading' || t.status === 'stale'))
  const o = optsOf(t)
  const focus = focusIn(el)
  try { W.render(t, el, o) } catch (e: any) { el.innerHTML = `<div class="err">This tile could not be drawn: ${esc(e.message)}</div>` }
  el.scrollTop = keep[0]; el.scrollLeft = keep[1]
  focus?.()
  const cur = o.scrollTo !== undefined && o.scrollTo !== null && el.querySelector('.cur')
  if (cur) {
    const r = cur.getBoundingClientRect(), box = el.getBoundingClientRect()
    if (r.top < box.top + 24 || r.bottom > box.bottom - 24) el.scrollTop += r.top - box.top - el.clientHeight / 2
    return true
  }
  return false
}

export { esc }
