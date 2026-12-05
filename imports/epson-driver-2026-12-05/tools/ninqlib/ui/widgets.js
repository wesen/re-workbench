'use strict'
/* General-purpose widgets for the bench. What they show is up to the script: each takes one shape of data (shapes.js),
 * and they share three things instead of building them in:
 *
 *   selection   a click is a point (the item), a drag a range { from, to, field }, shift/ctrl-click a set { set, field };
 *               all of it is state (selection.<tile>), so builders, bindings and other tiles can read it
 *   links       { filter: 'plot' } keeps the items inside another tile's selection, { highlight: 'plot' } dims the rest
 *   views       a widget's own settings (a pivot's grouping, a matrix's order, a pixel grid's width) live in views.<tile>:
 *               saved into the script and undone like any other action
 *
 * Big values come in part (server.py wire()): rows by page, tree children on demand, intervals by window.
 * app.js calls NinqWidgets({ R, S, fire, … }) once: the widgets are added to R, and it gets back what the dock uses.
 */
window.NinqWidgets = function (ctx) {
const { R, S, fire, dispatch, sel, same, esc, api, enc, toast, view, Store, TONES, paint8, hashSlot, refresh, fmt, NAME_COLS, isName, nameTag } = ctx
const SH = window.NinqShapes
const kindOf = t => S.local?.look?.views?.[t.id] || t.kind
const viewOf = t => (S.local?.views || {})[t.id] || {}
const setView = (t, patch) => dispatch([{ type: 'views/set', id: t.id, ...patch }])
const clearSel = t => { if (sel(t.id) !== undefined) dispatch([{ type: 'selection/set', id: t.id, value: null }]) }
const valueOf = t => t.bound !== undefined ? Store.get(view(), t.bound) : t.value
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const short = (x, n = 120) => { const s = typeof x === 'string' ? x : JSON.stringify(x); return s === undefined ? '' : s.length > n ? s.slice(0, n - 1) + '…' : s }
const SVGNS = 'http://www.w3.org/2000/svg'

// --- links: another tile's selection as a filter or a highlight -------------------------------------------------
const linkOf = (o, k) => !o[k] ? null : typeof o[k] === 'string' ? { tile: o[k] } : o[k]
function linked(t, list, o) {
  let rows = list, dim = null, note = ''
  const f = linkOf(o, 'filter')
  if (f) {
    const c = SH.condOf(S.local.selection?.[f.tile], f.field)
    if (c) { rows = rows.filter(r => SH.test(r, c)); note = `${rows.length} of ${list.length}, by ${f.tile}` }
  }
  const h = linkOf(o, 'highlight')
  if (h) {
    const c = SH.condOf(S.local.selection?.[h.tile], h.field)
    if (c) dim = r => !SH.test(r, c)
  }
  return { rows, dim, note }
}
// the conditions a paged tile sends to the server for its links
function linkConds(o) {
  const f = linkOf(o, 'filter')
  const c = f && SH.condOf(S.local.selection?.[f.tile], f.field)
  return c ? [c] : []
}
// the selections a tile's drawing depends on (for app.js refresh keys)
function linkKey(t) {
  const o = t.opts || {}
  return JSON.stringify(['filter', 'highlight', 'follow'].map(k => { const l = linkOf(o, k); return l ? S.local.selection?.[l.tile] ?? null : null }))
}

// --- selection helpers -----------------------------------------------------------------------------------------
// a click: the item; shift/ctrl/cmd-click: toggle its key in a set
function choose(t, e, item, key, field) {
  if (e && (e.shiftKey || e.ctrlKey || e.metaKey) && key !== undefined && key !== null) {
    const cur = sel(t.id)
    const set = cur && Array.isArray(cur.set) && cur.field === field ? [...cur.set] : []
    const i = set.findIndex(x => String(x) === String(key))
    if (i >= 0) set.splice(i, 1); else set.push(key)
    const value = set.length ? { set, field } : null
    fire(t, 'brush', value || {}, value)
    return
  }
  fire(t, 'click', item, item)
}
const inSet = (s, key, field) => s && Array.isArray(s.set) && (field === undefined || s.field === field) && s.set.some(x => String(x) === String(key))
const isRange = s => s && s.from !== undefined && s.to !== undefined && !Array.isArray(s.set)
function keyOf(r, i, o) {
  if (o.key && r && r[o.key] !== undefined) return [r[o.key], o.key]
  for (const k of ['id', 'name', 'key', 'path', 'address', 'label']) if (r && typeof r === 'object' && r[k] !== undefined && typeof r[k] !== 'object') return [r[k], k]
  return [i, null]
}

// --- scales, ticks and labels ---------------------------------------------------------------------------------
function linear(d0, d1, r0, r1) {
  if (d1 === d0) { d0 -= 0.5; d1 += 0.5 }
  const k = (r1 - r0) / (d1 - d0)
  const f = x => r0 + (x - d0) * k
  f.inv = p => d0 + (p - r0) / k
  f.domain = [d0, d1]
  return f
}
function logScale(d0, d1, r0, r1) {
  d0 = Math.max(d0, 1e-9); d1 = Math.max(d1, d0 * 10)
  const a = Math.log10(d0), b = Math.log10(d1), k = (r1 - r0) / (b - a)
  const f = x => r0 + (Math.log10(Math.max(x, d0)) - a) * k
  f.inv = p => 10 ** (a + (p - r0) / k)
  f.domain = [d0, d1]; f.log = true
  return f
}
function ticks(lo, hi, n = 6, kind = 'number') {
  const span = hi - lo
  if (!(span > 0)) return [lo]
  let step
  if (kind === 'hex') { step = 2 ** Math.ceil(Math.log2(span / n)) }
  else if (kind === 'time') {
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 3e4, 6e4, 12e4, 3e5, 6e5, 9e5, 18e5, 36e5, 72e5, 216e5, 432e5, 864e5, 1728e5, 6048e5, 2592e6, 31536e6]
    step = steps.find(x => span / x <= n) || 31536e6
  } else {
    const s0 = span / n, mag = 10 ** Math.floor(Math.log10(s0)), err = s0 / mag
    step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag
  }
  const out = []
  for (let x = Math.ceil(lo / step) * step; x <= hi + step * 1e-9 && out.length < 50; x += step) out.push(+x.toPrecision(12))
  return out
}
function logTicks(lo, hi) {
  const out = []
  for (let e = Math.floor(Math.log10(Math.max(lo, 1e-9))); e <= Math.ceil(Math.log10(hi)); e++) out.push(10 ** e)
  return out.filter(x => x >= lo * 0.999 && x <= hi * 1.001)
}
function fmtNum(x) {
  if (x === null || x === undefined || Number.isNaN(x)) return ''
  if (typeof x !== 'number') return String(x)
  const a = Math.abs(x)
  if (a !== 0 && (a >= 1e9 || a < 1e-3)) return x.toExponential(2)
  if (Number.isInteger(x)) return a >= 1e4 ? x.toLocaleString('en-US') : String(x)
  return String(+x.toPrecision(4))
}
function fmtTime(ms, span) {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return fmtNum(ms)
  const iso = d.toISOString()
  return span > 2 * 864e5 ? iso.slice(0, 10) : span > 36e5 ? iso.slice(5, 16).replace('T', ' ') : span > 6e4 ? iso.slice(11, 19) : iso.slice(11, 23)
}
const axisKind = (o, hex, date) => o.axis && o.axis !== 'auto' ? o.axis : hex ? 'hex' : date ? 'time' : 'number'
const fmtAxis = (kind, span) => x => kind === 'hex' ? '0x' + Math.round(x).toString(16) : kind === 'time' ? fmtTime(x, span) : fmtNum(x)

// --- a tooltip that follows the pointer ----------------------------------------------------------------------------
let TIP = null
function tip(e, html) {
  if (!TIP) { TIP = document.createElement('div'); TIP.className = 'wtip'; document.body.appendChild(TIP) }
  if (!html) { TIP.hidden = true; return }
  TIP.innerHTML = html
  TIP.hidden = false
  const w = TIP.offsetWidth, h = TIP.offsetHeight
  TIP.style.left = Math.min(innerWidth - w - 8, e.clientX + 14) + 'px'
  TIP.style.top = Math.min(innerHeight - h - 8, e.clientY + 14) + 'px'
}
const untip = () => { if (TIP) TIP.hidden = true }

// --- brushing: drag across an SVG area to pick a range; a click without a drag is a click -----------------------
function svgPoint(svg, e) {
  const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY
  return p.matrixTransform(svg.getScreenCTM().inverse())
}
function brushable(svg, area, { axis = 'x', done, click, skip }) {
  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (skip && skip(e))) return
    const a = svgPoint(svg, e)
    if (a.x < area.x || a.x > area.x + area.w || a.y < area.y || a.y > area.y + area.h) return
    const r = document.createElementNS(SVGNS, 'rect')
    r.setAttribute('class', 'brushing')
    let b = a, moved = false
    const place = () => {
      const x0 = Math.max(area.x, Math.min(a.x, b.x)), x1 = Math.min(area.x + area.w, Math.max(a.x, b.x))
      const y0 = axis === 'xy' ? Math.max(area.y, Math.min(a.y, b.y)) : area.y, y1 = axis === 'xy' ? Math.min(area.y + area.h, Math.max(a.y, b.y)) : area.y + area.h
      r.setAttribute('x', x0); r.setAttribute('y', y0); r.setAttribute('width', Math.max(0, x1 - x0)); r.setAttribute('height', Math.max(0, y1 - y0))
      return [x0, x1, y0, y1]
    }
    const move = ev => {
      b = svgPoint(svg, ev)
      if (!moved && Math.hypot(b.x - a.x, b.y - a.y) < 4) return
      if (!moved) { moved = true; svg.appendChild(r) }
      place()
    }
    const up = ev => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up)
      if (!moved) { click && click(ev, a); return }
      const [x0, x1, y0, y1] = place()
      r.remove()
      done(x0, x1, y0, y1, ev)
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  })
}

// --- tiles sent in part: ask the server for the rest -------------------------------------------------------------
const PAGES = new Map()                 // tile id → { key, total, items: [], pending: Set }
async function tileQuery(t, q) { return api('POST', `ws/${enc()}/tiles/${encodeURIComponent(t.id)}/query`, q) }
const paged = t => !!t.page && t.bound === undefined
function redrawTile(id) {
  const rec = S.bodies.get(id)
  if (rec) { rec.key = null; refresh() }
}

// a sparkline for a cell that holds a list of numbers
function spark(values, w = 84, h = 18) {
  const ys = values.filter(x => typeof x === 'number' && Number.isFinite(x))
  if (ys.length < 2) return esc(values.join(', '))
  const lo = Math.min(...ys), hi = Math.max(...ys), sx = linear(0, ys.length - 1, 1, w - 1), sy = linear(lo, hi, h - 2, 2)
  return `<svg class="spark" width="${w}" height="${h}" role="img" aria-label="${esc(`${ys.length} values, ${fmtNum(lo)} to ${fmtNum(hi)}`)}"><title>${esc(ys.slice(0, 40).map(fmtNum).join(' '))}${ys.length > 40 ? ' …' : ''}</title><polyline points="${ys.map((y, i) => `${sx(i).toFixed(1)},${sy(y).toFixed(1)}`).join(' ')}"/><circle r="1.8" cx="${sx(ys.length - 1)}" cy="${sy(ys[ys.length - 1])}"/></svg>`
}
const isSpark = x => Array.isArray(x) && x.length >= 8 && x.length <= 2000 && x.every(n => typeof n === 'number')      // shorter lists are tuples: shown as text

// --- "show it as": the widgets that accept a tile's value ----------------------------------------------------------
function viewsMenu(id, anchor) {
  const t = S.bench.tiles[id]; if (!t) return
  let pop = document.getElementById('views-pop')
  if (!pop) { pop = document.createElement('div'); pop.id = 'views-pop'; pop.className = 'pop views'; pop.setAttribute('role', 'menu'); document.body.appendChild(pop) }
  const v = valueOf(t)
  const ok = SH.widgetsFor(t.kind === 'gallery' && Array.isArray(v) && v.every(x => x && x.kind) ? null : v).filter(k => R[k] && k !== t.kind)
  const cur = kindOf(t)
  pop.innerHTML = `<div class="lab">Show ${esc(t.title)} as</div><button type="button" role="menuitemradio" aria-checked="${cur === t.kind}" data-k="">${cur === t.kind ? '●' : '○'} ${esc(t.kind)} <span class="muted">the script's</span></button>${
    ok.map(k => `<button type="button" role="menuitemradio" aria-checked="${cur === k}" data-k="${esc(k)}">${cur === k ? '●' : '○'} ${esc(k)}</button>`).join('')}<div class="sep"></div><div class="lab">Kept in look.views; the script still says ui.${esc(t.kind)}().</div>`
  const r = anchor.getBoundingClientRect()
  pop.style.left = Math.min(innerWidth - 240, r.left) + 'px'; pop.style.top = r.bottom + 4 + 'px'
  pop.hidden = false
  pop.onclick = e => { const b = e.target.closest('button[data-k]'); if (!b) return; pop.hidden = true; dispatch([{ type: 'look/view', id, kind: b.dataset.k || null }]) }
  setTimeout(() => addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target)) { pop.hidden = true; removeEventListener('pointerdown', off) } }), 0)
  pop.querySelector('button')?.focus()
}

// ================================================================================================================
// intervals: ranges (packed, with a minimap) and timeline (lanes over time, events as ticks)
// ================================================================================================================
const ZOOM = new Map()                    // tile id → [lo, hi] shown (the page's own: zooming isn't an action)
const WINDOWS = new Map()                 // tile id → { lo, hi, rows } for tiles sent in part
function intervalView(t, el, v, o, mode) {
  const W = Math.max(360, el.clientWidth - 6)
  let list = SH.rows(v)
  let windowNote = ''
  if (paged(t) && t.overview) {
    // sent in part: ask for the intervals in the window shown (the whole extent at first)
    const z = ZOOM.get(t.id) || [t.overview.lo, t.overview.hi], win = WINDOWS.get(t.id)
    if (win && win.lo === z[0] && win.hi === z[1] && win.hash === t.hash) { list = win.rows; windowNote = win.total > win.rows.length ? `${win.rows.length} of the ${win.total} in view (the longest); zoom in for the rest` : `${win.total} in view` }
    else {
      windowNote = 'asking the server for the intervals in view…'
      clearTimeout(win?.timer)
      const timer = setTimeout(() => tileQuery(t, { window: { from: z[0], to: z[1], limit: 3000 } }).then(out => { WINDOWS.set(t.id, { lo: z[0], hi: z[1], rows: out.items, total: out.total, hash: t.hash }); redrawTile(t.id) }).catch(e => toast(e.message)), 120)
      WINDOWS.set(t.id, { ...(win || {}), timer, lo: null })
      if (win && win.rows) list = win.rows
    }
  }
  const { rows, dim, note } = linked(t, list, o)
  const iv = SH.intervals(rows, o)
  const all = [...iv.spans, ...iv.points]
  if (!all.length && !t.overview) { el.innerHTML = '<div class="empty">No intervals: rows need a start (start, from, at, offset, address…) and an end or a size.</div>'; return }
  const kind = axisKind(o, iv.hex || t.overview?.hex || (mode === 'ranges' && (iv.positional || t.overview?.positional)), iv.date)
  let lo = Infinity, hi = -Infinity
  for (const s of all) { lo = Math.min(lo, s.start); hi = Math.max(hi, s.end ?? s.start) }
  if (t.overview) { lo = Math.min(lo, t.overview.lo); hi = Math.max(hi, t.overview.hi) }
  if (Array.isArray(o.extent)) { lo = SH.num(o.extent[0]); hi = SH.num(o.extent[1]) }
  if (hi <= lo) hi = lo + 1
  const z = ZOOM.get(t.id) || [lo, hi]
  const LABEL = mode === 'timeline' ? Math.min(160, Math.max(70, W * 0.16)) : 0
  const X0 = LABEL + 8, X1 = W - 8
  const sx = linear(z[0], z[1], X0, X1)
  const fmt = fmtAxis(kind, z[1] - z[0])
  const s = sel(t.id)
  const marks = (Array.isArray(o.mark) ? o.mark : [o.mark]).filter(m => m !== null && m !== undefined)
  // lanes: by lane (or one), each packed into rows so nothing overlaps
  const lanes = new Map()
  for (const it of iv.spans) { if (!lanes.has(it.lane)) lanes.set(it.lane, { spans: [], points: [] }); lanes.get(it.lane).spans.push(it) }
  for (const it of iv.points) { if (!lanes.has(it.lane)) lanes.set(it.lane, { spans: [], points: [] }); lanes.get(it.lane).points.push(it) }
  const laneNames = o.lanes || [...lanes.keys()]
  const RH = 18, MINI = 26, AX = 22
  let y = MINI + AX + 6
  const out = []
  laneNames.forEach((ln, li) => {
    const L = lanes.get(ln); if (!L) return
    const tone = TONES[li % TONES.length]
    const visible = L.spans.filter(sp => sp.end > z[0] && sp.start < z[1]).sort((a, b) => a.start - b.start || b.end - a.end)
    const ends = []
    const packed = visible.map(sp => {
      let r = ends.findIndex(e => e <= sp.start)
      if (r < 0) { r = ends.length; ends.push(sp.end) } else ends[r] = sp.end
      return [sp, r]
    })
    const rowsN = Math.max(1, Math.min(ends.length, o.rows || 40))
    const top = y + (mode === 'ranges' && laneNames.length > 1 ? 14 : 0)
    if (mode === 'ranges' && laneNames.length > 1) out.push(`<text class="lane" x="${X0}" y="${y + 10}">${esc(ln || '(no lane)')}</text>`)
    if (mode === 'timeline') out.push(`<rect class="laneband${li % 2 ? ' odd' : ''}" x="0" y="${top - 2}" width="${W}" height="${rowsN * RH + 4}"/><text class="lane" x="8" y="${top + 12}"><title>${esc(ln)}</title>${esc(short(ln || '(no lane)', Math.floor(LABEL / 7)))}</text>`)
    for (const [sp, r] of packed) {
      if (r >= rowsN) continue
      const x0 = Math.max(X0 - 2, sx(sp.start)), x1 = Math.min(X1 + 2, sx(sp.end)), w = Math.max(1.5, x1 - x0)
      const [key, kf] = keyOf(sp.raw, sp.i, o)
      const on = (s && !isRange(s) && same(s, sp.raw)) || inSet(s, key, kf)
      const color = o.color ? paint8(hashSlot(String(sp.raw[o.color]))) : tone
      const cur = marks.some(m => (SH.isNum(m) && SH.num(m) >= sp.start && SH.num(m) < sp.end) || m === sp.label)
      const tipText = `${sp.label || ''}\n${fmtAxis(kind, sp.end - sp.start)(sp.start)} – ${fmtAxis(kind, sp.end - sp.start)(sp.end)} (${kind === 'hex' ? '0x' + (sp.end - sp.start).toString(16) : fmtNum(sp.end - sp.start)})${sp.lane ? '\n' + sp.lane : ''}`
      out.push(`<g class="span${on ? ' sel' : ''}${cur ? ' cur' : ''}${dim && dim(sp.raw) ? ' dim' : ''}" data-i="${sp.i}"><rect x="${x0}" y="${top + r * RH}" width="${w}" height="${RH - 3}" rx="2" style="fill:${color}55;stroke:${color}"/>${w > 28 && sp.label ? `<text x="${x0 + 4}" y="${top + r * RH + 11}">${esc(short(sp.label, Math.floor((w - 6) / 6.4)))}</text>` : ''}<title>${esc(tipText)}</title></g>`)
    }
    for (const p of L.points) {
      if (p.start < z[0] || p.start > z[1]) continue
      const [key, kf] = keyOf(p.raw, p.i, o)
      const on = (s && !isRange(s) && same(s, p.raw)) || inSet(s, key, kf)
      const x = sx(p.start)
      out.push(`<g class="tick${on ? ' sel' : ''}${dim && dim(p.raw) ? ' dim' : ''}" data-i="${p.i}"><path d="M${x},${top} l4,6 l-4,6 l-4,-6 z" style="fill:${tone}"/><line x1="${x}" x2="${x}" y1="${top + 12}" y2="${top + rowsN * RH}" style="stroke:${tone}"/><title>${esc(`${p.label}\n${fmt(p.start)}`)}</title></g>`)
    }
    if (ends.length > rowsN) out.push(`<text class="more" x="${X1}" y="${top + rowsN * RH + 9}" text-anchor="end">${ends.length - rowsN} more rows overlap here; zoom in</text>`)
    y = top + rowsN * RH + (ends.length > rowsN ? 14 : 6)
  })
  const H = Math.max(y + 8, 90)
  // the minimap: the whole extent, the view as a window over it
  const mx = linear(lo, hi, X0, X1)
  let density
  if (t.overview && t.overview.counts?.length) {
    const ov = t.overview, n = ov.counts.length, top = Math.max(1, ...ov.counts), bx = linear(ov.lo, ov.hi, X0, X1)
    density = ov.counts.map((c, i) => c ? `<rect x="${bx(ov.lo + (ov.hi - ov.lo) * i / n)}" y="${MINI - 3 - c / top * (MINI - 6)}" width="${Math.max(1, (X1 - X0) / n)}" height="${c / top * (MINI - 6)}"/>` : '').join('')
  } else density = all.slice(0, 4000).map(sp => `<rect x="${mx(sp.start)}" y="6" width="${Math.max(1, mx(sp.end ?? sp.start) - mx(sp.start))}" height="${MINI - 10}"/>`).join('')
  const axisTicks = ticks(z[0], z[1], Math.max(3, Math.floor((X1 - X0) / 110)), kind)
  const band = isRange(s) && (s.field === undefined || s.field === iv.spans[0]?.field || s.field === iv.points[0]?.field) ? (() => { const a = Math.max(X0, sx(SH.num(s.from))), b = Math.min(X1, sx(SH.num(s.to))); return b > a ? `<rect class="band" x="${a}" y="${MINI + AX}" width="${b - a}" height="${H - MINI - AX}"/>` : '' })() : ''
  const markLines = marks.filter(m => SH.isNum(m) && SH.num(m) >= z[0] && SH.num(m) <= z[1]).map(m => `<line class="markline" x1="${sx(SH.num(m))}" x2="${sx(SH.num(m))}" y1="${MINI + AX}" y2="${H}"/>`).join('')
  const zoomed = z[0] > lo || z[1] < hi
  el.innerHTML = `<div class="wg ivw">${note || windowNote ? `<div class="wnote">${esc([note, windowNote].filter(Boolean).join(' · '))}</div>` : ''}<svg class="iv" width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}: ${all.length} intervals">
    <g class="mini"><rect class="miniback" x="${X0}" y="2" width="${X1 - X0}" height="${MINI - 4}"/>${density}<rect class="viewport" x="${mx(z[0])}" y="1" width="${Math.max(3, mx(z[1]) - mx(z[0]))}" height="${MINI - 2}"/></g>
    <g class="axis">${axisTicks.map(x => `<line x1="${sx(x)}" x2="${sx(x)}" y1="${MINI + AX - 5}" y2="${H}" class="grid"/><text x="${sx(x)}" y="${MINI + 13}" text-anchor="middle">${esc(fmt(x))}</text>`).join('')}</g>
    ${band}${out.join('')}${markLines}
  </svg><div class="whint">${zoomed ? 'Double-click to see it all. ' : ''}Wheel to zoom, drag the minimap to pan, drag across to select a range, shift-click to add to a set.</div></div>`
  const svg = el.querySelector('svg')
  const area = { x: X0, y: MINI + AX, w: X1 - X0, h: H - MINI - AX }
  const field = iv.spans[0]?.field || iv.points[0]?.field
  const fieldsOf = iv.spans[0] ? SH.intervalFields(iv.spans[0].raw, o) : null
  brushable(svg, area, {
    skip: e => !!e.target.closest('.span, .tick, .mini'),
    done: (x0, x1) => {
      const a = sx.inv(x0), b = sx.inv(x1)
      const value = { from: kind === 'hex' ? Math.floor(a) : a, to: kind === 'hex' ? Math.ceil(b) : b, size: kind === 'hex' ? Math.ceil(b) - Math.floor(a) : b - a, field }
      if (fieldsOf?.end) value.endField = fieldsOf.end; else if (fieldsOf?.size) value.sizeField = fieldsOf.size        // rows like these are kept when they overlap it
      fire(t, 'brush', value, value)
    },
    click: () => clearSel(t),
  })
  svg.addEventListener('click', e => {
    const g = e.target.closest('.span, .tick'); if (!g) return
    const r = rows[+g.dataset.i]
    const [key, kf] = keyOf(r, +g.dataset.i, o)
    const item = { ...r }
    const f = SH.intervals([r], o).spans[0]
    if (f && kind === 'hex' && item.from === undefined) { item.from = f.start; item.size = f.end - f.start }
    choose(t, e, item, key, kf)
  })
  svg.addEventListener('wheel', e => {
    const p = svgPoint(svg, e)
    if (p.y < MINI) return
    e.preventDefault()
    const at = sx.inv(Math.max(X0, Math.min(X1, p.x))), k = e.deltaY > 0 ? 1.25 : 0.8
    let a = at - (at - z[0]) * k, b = at + (z[1] - at) * k
    if (b - a >= hi - lo) { a = lo; b = hi }
    if (a < lo) { b += lo - a; a = lo } if (b > hi) { a -= b - hi; b = hi }
    ZOOM.set(t.id, [Math.max(lo, a), Math.min(hi, b)]); redrawTile(t.id)
  }, { passive: false })
  svg.addEventListener('dblclick', e => { if (!e.target.closest('.span, .tick')) { ZOOM.delete(t.id); redrawTile(t.id) } })
  svg.querySelector('.mini').addEventListener('pointerdown', e => {
    e.stopPropagation()
    const width = z[1] - z[0], p0 = svgPoint(svg, e)
    const centerAt = px => { let a = mx.inv(px) - width / 2; a = Math.max(lo, Math.min(hi - width, a)); ZOOM.set(t.id, [a, a + width]) }
    const inside = e.target.classList.contains('viewport')
    if (!inside) { centerAt(p0.x); redrawTile(t.id) }
    const start = ZOOM.get(t.id) || z
    const move = ev => { const p = svgPoint(svg, ev); const d = mx.inv(p.x) - mx.inv(p0.x); let a = start[0] + d; a = Math.max(lo, Math.min(hi - width, a)); ZOOM.set(t.id, [a, a + width]); redrawTile(t.id) }
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  })
}
R.ranges = (t, el, v, o) => intervalView(t, el, v, o, 'ranges')
R.timeline = (t, el, v, o) => intervalView(t, el, v, o, 'timeline')

// ================================================================================================================
// plot: line, scatter, area, bar, step and histogram, with brushing
// ================================================================================================================
function bins(values, n) {
  const ys = values.filter(Number.isFinite)
  if (!ys.length) return []
  let lo = Math.min(...ys), hi = Math.max(...ys)
  if (hi === lo) { lo -= 0.5; hi += 0.5 }
  n = n || Math.min(60, Math.max(5, Math.ceil(Math.log2(ys.length) + 1)))
  const step = ticks(lo, hi, n)[1] - ticks(lo, hi, n)[0] || (hi - lo) / n
  const start = Math.floor(lo / step) * step
  const out = []
  for (let x = start; x <= hi; x += step) out.push({ x0: x, x1: x + step, n: 0 })
  for (const y of ys) { const i = Math.min(out.length - 1, Math.floor((y - start) / step)); if (out[i]) out[i].n++ }
  return out
}
R.plot = (t, el, v, o) => {
  const isRows = Array.isArray(v) && v.some(isObj)
  const W = Math.max(300, el.clientWidth - 22), H = o.mini ? Math.max(120, el.clientHeight - 10) : Math.max(160, Math.min(el.clientHeight - 64, 900))
  const { rows, dim, note } = isRows ? linked(t, v, o) : { rows: v, dim: null, note: '' }
  const vw = viewOf(t)
  const mark = vw.mark || o.mark || 'auto'
  const M = { l: 56, r: 14, t: 12, b: 28 }
  const s = sel(t.id)
  let series, xKind = 'number', xField = o.x || (isRows && rows[0] && 'x' in rows[0] ? 'x' : null), histField = null
  if (mark === 'histogram') {
    histField = o.x || o.y || (isRows ? SH.columns(rows, 64).find(k => rows.some(r => typeof r[k] === 'number')) : null)
    const values = isRows ? rows.map(r => SH.num(r[histField])) : SH.series(rows, o)[0]?.points.map(p => p[1]) || []
    series = [{ name: histField || 'value', bins: bins(values, o.bins) }]
    xField = histField
  } else {
    series = SH.series(rows, o)
    if (isRows && xField && rows.some(r => typeof r[xField] === 'string' && /^0x/i.test(r[xField]))) xKind = 'hex'
    else if (isRows && xField && SH.POSITION_COLS.has(xField) && rows.length && rows.every(r => Number.isInteger(r[xField]) && r[xField] >= 0)) xKind = 'hex'
    if (isRows && xField && rows.some(r => typeof r[xField] === 'string' && /^\d{4}-\d\d-\d\d/.test(r[xField]))) xKind = 'time'
  }
  const pts = series.flatMap(sr => sr.points || [])
  if (!pts.length && !series.some(sr => sr.bins?.length)) { el.innerHTML = '<div class="empty">Nothing to plot: give numbers, rows with x and y, or say which columns ({ x, y }).</div>'; return }
  const sorted = series.every(sr => !sr.points || sr.points.every((p, i) => !i || p[0] >= sr.points[i - 1][0]))
  const kind = mark === 'auto' ? (sorted ? 'line' : 'scatter') : mark
  let xlo, xhi, ylo, yhi
  if (kind === 'histogram') {
    const b = series[0].bins
    xlo = b[0].x0; xhi = b[b.length - 1].x1; ylo = 0; yhi = Math.max(1, ...b.map(x => x.n))
  } else {
    const xs = pts.map(p => p[0]).filter(Number.isFinite), ys = pts.map(p => p[1]).filter(Number.isFinite)
    xlo = Math.min(...xs); xhi = Math.max(...xs); ylo = Math.min(...ys); yhi = Math.max(...ys)
    if (['area', 'bar'].includes(kind) || o.zero) ylo = Math.min(0, ylo)
    const pad = (yhi - ylo) * 0.05 || 1; yhi += pad; if (ylo !== 0) ylo -= pad
  }
  if (o.xmin !== undefined) xlo = o.xmin; if (o.xmax !== undefined) xhi = o.xmax; if (o.ymin !== undefined) ylo = o.ymin; if (o.ymax !== undefined) yhi = o.ymax
  const sx = (o.xscale === 'log' ? logScale : linear)(xlo, xhi, M.l, W - M.r), sy = (o.yscale === 'log' ? logScale : linear)(ylo, yhi, H - M.b, M.t)
  const fx = fmtAxis(xKind, xhi - xlo)
  const xt = o.xscale === 'log' ? logTicks(xlo, xhi) : ticks(xlo, xhi, Math.max(3, Math.floor((W - M.l - M.r) / 90)), xKind)
  const yt = o.yscale === 'log' ? logTicks(ylo, yhi) : ticks(ylo, yhi, Math.max(3, Math.floor((H - M.t - M.b) / 40)))
  const axes = `<g class="axis">${xt.map(x => `<line class="grid" x1="${sx(x)}" x2="${sx(x)}" y1="${M.t}" y2="${H - M.b}"/><text x="${sx(x)}" y="${H - M.b + 16}" text-anchor="middle">${esc(fx(x))}</text>`).join('')}${yt.map(y => `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${sy(y)}" y2="${sy(y)}"/><text x="${M.l - 6}" y="${sy(y) + 4}" text-anchor="end">${esc(fmtNum(y))}</text>`).join('')}<line class="base" x1="${M.l}" x2="${W - M.r}" y1="${H - M.b}" y2="${H - M.b}"/></g>`
  const body = []
  const many = series.length > 1
  series.forEach((sr, si) => {
    const c = o.colors?.[sr.name] || TONES[si % TONES.length]
    if (kind === 'histogram') {
      for (const b of sr.bins) {
        const on = isRange(s) && SH.num(s.from) <= b.x0 && SH.num(s.to) >= b.x1
        body.push(`<rect class="hbar${on ? ' sel' : ''}" x="${sx(b.x0) + 0.5}" y="${sy(b.n)}" width="${Math.max(1, sx(b.x1) - sx(b.x0) - 1)}" height="${H - M.b - sy(b.n)}" style="fill:${c}88;stroke:${c}"><title>${esc(`${fmtNum(b.x0)} – ${fmtNum(b.x1)}: ${b.n}`)}</title></rect>`)
      }
      return
    }
    let P = sr.points.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    if ((kind === 'line' || kind === 'area' || kind === 'step') && P.length > (W - M.l) * 3) {
      // more points than pixels: keep the lowest and highest in each column
      const cols = new Map()
      for (const p of P) { const k = Math.round(sx(p[0])); const c2 = cols.get(k); if (!c2) cols.set(k, [p, p]); else { if (p[1] < c2[0][1]) c2[0] = p; if (p[1] > c2[1][1]) c2[1] = p } }
      P = [...cols.values()].flatMap(([a, b]) => a === b ? [a] : a[0] <= b[0] ? [a, b] : [b, a])
    }
    if (kind === 'line' || kind === 'area' || kind === 'step') {
      const d = P.map((p, i) => kind === 'step' && i ? `H${sx(p[0]).toFixed(1)}V${sy(p[1]).toFixed(1)}` : `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('')
      if (kind === 'area' && P.length) body.push(`<path class="area" d="${d}L${sx(P[P.length - 1][0])},${sy(Math.max(ylo, 0))}L${sx(P[0][0])},${sy(Math.max(ylo, 0))}Z" style="fill:${c}33"/>`)
      body.push(`<path class="line" d="${d}" style="stroke:${c}"/>`)
      if (P.length <= 60) for (const p of P) body.push(`<circle class="pt${dim && isObj(p[2]) && dim(p[2]) ? ' dim' : ''}${s && same(s, p[2]) ? ' sel' : ''}" r="2.6" cx="${sx(p[0])}" cy="${sy(p[1])}" style="fill:${c}"/>`)
    } else if (kind === 'bar') {
      const bw = Math.max(1, Math.min(40, (W - M.l - M.r) / Math.max(1, P.length) * 0.8 / series.length))
      for (const p of P) body.push(`<rect class="vbar${s && same(s, p[2]) ? ' sel' : ''}${dim && isObj(p[2]) && dim(p[2]) ? ' dim' : ''}" x="${sx(p[0]) - bw * series.length / 2 + si * bw}" y="${Math.min(sy(p[1]), sy(0))}" width="${bw}" height="${Math.abs(sy(0) - sy(p[1]))}" style="fill:${c}aa"/>`)
    } else {
      for (const p of P.slice(0, 20000)) body.push(`<circle class="pt${dim && isObj(p[2]) && dim(p[2]) ? ' dim' : ''}${(s && same(s, p[2])) ? ' sel' : ''}" r="${P.length > 3000 ? 1.6 : 2.6}" cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" style="fill:${c}"/>`)
    }
  })
  let band = ''
  if (isRange(s) && (s.field === xField || !s.field)) {
    const a = Math.max(M.l, sx(SH.num(s.from))), b = Math.min(W - M.r, sx(SH.num(s.to)))
    const y0 = Array.isArray(s.y) ? sy(Math.max(...s.y)) : M.t, y1 = Array.isArray(s.y) ? sy(Math.min(...s.y)) : H - M.b
    if (b > a) band = `<rect class="band" x="${a}" y="${y0}" width="${b - a}" height="${Math.max(1, y1 - y0)}"/>`
  }
  const legend = many ? `<div class="wlegend">${series.map((sr, i) => `<span><i style="background:${o.colors?.[sr.name] || TONES[i % TONES.length]}"></i>${esc(sr.name)}</span>`).join('')}</div>` : ''
  const marksBar = `<div class="wbar"><span class="muted">mark</span>${['line', 'scatter', 'area', 'bar', 'step', 'histogram'].map(m => `<button type="button" class="chip${kind === m ? ' on' : ''}" data-mark="${m}">${m}</button>`).join('')}${note ? `<span class="muted">· ${esc(note)}</span>` : ''}</div>`
  el.innerHTML = `<div class="wg">${marksBar}${legend}<svg class="plot" width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}: ${kind} of ${series.map(x => x.name).join(', ')}">${axes}${band}${body.join('')}<line class="cross" x1="0" x2="0" y1="${M.t}" y2="${H - M.b}" visibility="hidden"/></svg></div>`
  el.querySelector('.wbar').addEventListener('click', e => { const b = e.target.closest('[data-mark]'); if (b) setView(t, { mark: b.dataset.mark === (o.mark || 'auto') ? null : b.dataset.mark }) })
  const svg = el.querySelector('svg'), cross = svg.querySelector('.cross')
  const area = { x: M.l, y: M.t, w: W - M.l - M.r, h: H - M.t - M.b }
  const nearest = p => {
    let best = null, bd = 64
    for (const sr of series) for (const q of sr.points || []) { const d = Math.hypot(sx(q[0]) - p.x, sy(q[1]) - p.y); if (d < bd) { bd = d; best = { q, sr } } }
    return best
  }
  brushable(svg, area, {
    axis: kind === 'scatter' ? 'xy' : 'x',
    done: (x0, x1, y0, y1) => {
      const value = { from: sx.inv(x0), to: sx.inv(x1), field: xField }
      if (xKind === 'hex') { value.from = Math.floor(value.from); value.to = Math.ceil(value.to) }
      if (kind === 'scatter') { value.y = [sy.inv(y1), sy.inv(y0)]; value.yField = typeof o.y === 'string' ? o.y : series.length === 1 && isRows ? series[0].name : null }
      fire(t, 'brush', value, value)
    },
    click: (e, p) => {
      if (kind === 'histogram') {
        const b = series[0].bins.find(b2 => p.x >= sx(b2.x0) && p.x < sx(b2.x1))
        if (b) { const value = { from: b.x0, to: b.x1, field: xField, count: b.n }; fire(t, 'brush', value, value); return }
      }
      const hit = nearest(p)
      if (hit && isObj(hit.q[2])) { const [key, kf] = keyOf(hit.q[2], hit.q[3], o); choose(t, e, hit.q[2], key, kf) }
      else if (hit) fire(t, 'click', { x: hit.q[0], y: hit.q[1], series: hit.sr.name, index: hit.q[3] }, { x: hit.q[0], y: hit.q[1], series: hit.sr.name, index: hit.q[3] })
      else clearSel(t)
    },
  })
  svg.addEventListener('pointermove', e => {
    const p = svgPoint(svg, e)
    if (p.x < M.l || p.x > W - M.r || kind === 'histogram') { cross.setAttribute('visibility', 'hidden'); untip(); return }
    cross.setAttribute('x1', p.x); cross.setAttribute('x2', p.x); cross.setAttribute('visibility', 'visible')
    const hit = nearest(p)
    tip(e, hit ? `<b>${esc(hit.sr.name)}</b><br>${esc(xField || 'x')} ${esc(fx(hit.q[0]))}<br>${esc(fmtNum(hit.q[1]))}${isObj(hit.q[2]) ? `<br><span class="muted">${esc(short(hit.q[2], 160))}</span>` : ''}` : `${esc(xField || 'x')} ${esc(fx(sx.inv(p.x)))}`)
  })
  svg.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); untip() })
}

// ================================================================================================================
// inspector: a property sheet over an object; edits are actions
// ================================================================================================================
R.inspector = (t, el, v, o) => {
  if (!isObj(v) && !Array.isArray(v)) { el.innerHTML = `<div class="empty">The inspector shows an object; this is ${esc(short(v))}.</div>`; return }
  const handler = !!t.opts?.on?.change
  const editable = o.edit !== false && (handler || (t.bound !== undefined && !String(t.bound).startsWith('derived.') && !String(t.bound).startsWith('tiles.')))
  const docs = o.docs || {}, choices = o.choices || {}
  const s = sel(t.id)
  const editor = (val, path) => {
    const id = `in-${t.id}-${path}`.replace(/[^\w-]/g, '_')
    const attrs = `id="${esc(id)}" data-p="${esc(path)}" aria-label="${esc(path)}"${editable ? '' : ' disabled'}`
    if (choices[path]) return `<select ${attrs}>${choices[path].map(c => `<option${String(c) === String(val) ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>`
    if (typeof val === 'boolean') return `<input type="checkbox" ${attrs}${val ? ' checked' : ''}>`
    if (typeof val === 'number') return `<input type="number" step="any" ${attrs} value="${esc(val)}">`
    if (typeof val === 'string' && /^#[0-9a-f]{6}$/i.test(val)) return `<span class="row"><input type="color" ${attrs} value="${esc(val)}"><code>${esc(val)}</code></span>`
    if (val === null) return `<input type="text" ${attrs} value="" placeholder="null" data-json="1">`
    if (typeof val === 'string' && val.length > 60) return `<textarea ${attrs} rows="${Math.min(6, Math.ceil(val.length / 60))}">${esc(val)}</textarea>`
    return `<input type="text" ${attrs} value="${esc(val)}">`
  }
  const sheet = (x, base, depth) => {
    const entries = Array.isArray(x) ? x.map((y, i) => [String(i), y]) : Object.entries(x)
    return entries.slice(0, 400).map(([k, y]) => {
      const path = base ? `${base}.${k}` : k
      const doc = docs[path] || docs[k]
      const on = s && s.path === path ? ' sel' : ''
      if (y !== null && typeof y === 'object') {
        const n = Array.isArray(y) ? `[${y.length}]` : `{${Object.keys(y).length}}`
        if (Array.isArray(y) && isSpark(y)) return `<div class="prop${on}" data-path="${esc(path)}"><span class="pk" title="${esc(doc || path)}">${esc(k)}</span><span class="pv">${spark(y, 140, 22)}</span></div>`
        return `<details class="pgroup" ${depth < (o.open ?? 1) ? 'open' : ''}><summary class="prop${on}" data-path="${esc(path)}"><span class="pk" title="${esc(doc || path)}">${esc(k)}</span><span class="muted">${n}</span>${doc ? `<span class="pdoc">${esc(doc)}</span>` : ''}</summary><div class="pkids">${sheet(y, path, depth + 1)}</div></details>`
      }
      return `<div class="prop${on}" data-path="${esc(path)}"><label class="pk" for="${esc(`in-${t.id}-${path}`.replace(/[^\w-]/g, '_'))}" title="${esc(doc || path)}">${esc(k)}</label><span class="pv">${editor(y, path)}</span>${doc ? `<span class="pdoc">${esc(doc)}</span>` : ''}</div>`
    }).join('') + (entries.length > 400 ? `<div class="muted">… ${entries.length - 400} more</div>` : '')
  }
  el.innerHTML = `<div class="wg insp">${editable ? '' : `<div class="wnote">${t.bound !== undefined ? 'Read-only: a derived value.' : 'Read-only: bind it to a slice (ui.bind(\'name\')) or give it { on: { change } } to edit.'}</div>`}${sheet(v, '', 0)}</div>`
  const get = path => path.split('.').reduce((x, k) => x == null ? x : x[k], v)
  const commit = inp => {
    const path = inp.dataset.p, old = get(path)
    let value
    if (inp.type === 'checkbox') value = inp.checked
    else if (inp.type === 'number') { value = inp.value === '' ? null : Number(inp.value); if (Number.isNaN(value)) { toast(`${path}: not a number`); return } }
    else if (inp.dataset.json) { try { value = inp.value === '' ? null : JSON.parse(inp.value) } catch { value = inp.value } }
    else value = inp.value
    if (JSON.stringify(value) === JSON.stringify(old)) return
    const key = path.split('.').pop()
    if (handler) fire(t, 'change', { path, key, value, old })
    else dispatch([{ type: 'edit/set', path: `${t.bound}${t.bound ? '.' : ''}${path}`, value }])
  }
  if (editable) for (const inp of el.querySelectorAll('[data-p]')) inp.addEventListener('change', () => commit(inp))
  el.querySelector('.insp').addEventListener('click', e => {
    const p = e.target.closest('.prop'); if (!p || e.target.closest('input, select, textarea')) return
    if (e.target.closest('summary') && e.offsetX < 14) return
    fire(t, 'click', { path: p.dataset.path, value: get(p.dataset.path) }, { path: p.dataset.path })
  })
}

// ================================================================================================================
// structdiff: two values aligned by path, only what changed
// ================================================================================================================
function delta(a, b, path, out, o, depth = 0) {
  if (JSON.stringify(a) === JSON.stringify(b)) { if (o.unchanged && (a === null || typeof a !== 'object')) out.push({ path, op: 'same', a, b }); else if (o.unchanged) out.push({ path, op: 'same', a, b, folded: true }); return }
  if (depth > 30) { out.push({ path, op: 'change', a, b }); return }
  if (isObj(a) && isObj(b)) {
    const keys = [...Object.keys(a), ...Object.keys(b).filter(k => !(k in a))]
    for (const k of keys) delta(a[k], b[k], path ? `${path}.${k}` : k, out, o, depth + 1)
    return
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const key = o.key || (a.concat(b).every(x => isObj(x) && (x.id !== undefined || x.name !== undefined)) ? (a.concat(b).every(x => x.id !== undefined) ? 'id' : 'name') : null)
    if (key) {
      const ma = new Map(a.map(x => [String(x[key]), x])), mb = new Map(b.map(x => [String(x[key]), x]))
      for (const k of new Set([...ma.keys(), ...mb.keys()])) delta(ma.get(k), mb.get(k), `${path}[${key}=${k}]`, out, o, depth + 1)
      return
    }
    for (let i = 0; i < Math.max(a.length, b.length); i++) delta(a[i], b[i], `${path}[${i}]`, out, o, depth + 1)
    return
  }
  out.push({ path: path || '(the value)', op: a === undefined ? 'add' : b === undefined ? 'del' : 'change', a, b })
}
R.structdiff = (t, el, v, o) => {
  let a, b, names = ['before', 'after']
  if (Array.isArray(v) && v.length === 2) [a, b] = v
  else if (isObj(v) && o.a && o.b) { a = v[o.a]; b = v[o.b]; names = [o.a, o.b] }
  else if (isObj(v) && 'before' in v) { a = v.before; b = v.after }
  else if (isObj(v) && 'a' in v) { a = v.a; b = v.b; names = ['a', 'b'] }
  else { el.innerHTML = '<div class="empty">A structural diff takes { before, after }, { a, b } or [a, b].</div>'; return }
  const vw = viewOf(t)
  const out = []
  delta(a, b, '', out, { key: o.key, unchanged: vw.unchanged ?? o.unchanged })
  const n = k => out.filter(x => x.op === k).length
  const s = sel(t.id)
  const cell = x => x === undefined ? '<span class="muted">—</span>' : `<code>${esc(short(x, 160))}</code>`
  el.innerHTML = `<div class="wg sdiff"><div class="wbar"><span class="pill warn">${n('change')} changed</span><span class="pill ok">${n('add')} added</span><span class="pill bad">${n('del')} removed</span><span class="grow"></span><label><input type="checkbox" data-unchanged ${vw.unchanged ?? o.unchanged ? 'checked' : ''}> show what is the same</label></div>${
    out.length ? `<table class="t"><thead><tr><th>path</th><th>${esc(names[0])}</th><th>${esc(names[1])}</th></tr></thead><tbody>${out.map((d, i) => `<tr class="d-${d.op}${s && s.path === d.path ? ' sel' : ''}" data-i="${i}"><td class="mono">${esc(d.path)}</td><td>${d.folded ? '<span class="muted">same</span>' : cell(d.a)}</td><td>${d.folded ? '' : cell(d.b)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No differences.</div>'}</div>`
  el.querySelector('[data-unchanged]').addEventListener('change', e => setView(t, { unchanged: e.target.checked || null }))
  el.querySelector('tbody')?.addEventListener('click', e => { const tr = e.target.closest('tr'); if (!tr) return; const d = out[+tr.dataset.i]; const value = { path: d.path, op: d.op, before: d.a ?? null, after: d.b ?? null }; fire(t, 'click', value, { path: d.path, op: d.op }) })
}

// ================================================================================================================
// hierarchies: tree (any tree, or ninq/fmt's), icicle, treemap, sunburst
// ================================================================================================================
const FOCUS = new Map()                  // tile id → path focused (zoomed into)
const isFmtTree = v => isObj(v) && 'path' in v && 'name' in v && ('kind' in v || 'start' in v)
async function loadMore(t, node) {
  try {
    const got = await tileQuery(t, { path: node.__at, from: node.children.length, count: 300 })
    node.children.push(...got.items)
    if (node.children.length >= node.__more) { delete node.__more; delete node.__at }
    t.hash = String(t.hash).split('+')[0] + '+' + node.children.length
    redrawTile(t.id)
  } catch (e) { toast(e.message) }
}
function rawAt(v, trail) { let n = v; for (const i of trail) n = n.children[i]; return n }
const fmtTreeR = R.tree
R.tree = (t, el, v, o) => {
  if (isFmtTree(v)) {
    fmtTreeR(t, el, v, o)
    // the parts of a big tree the page didn't get yet
    const pending = []
    const walk = (n, trail) => { if (n.__more) pending.push([n, trail]); (n.children || []).forEach((c, i) => isObj(c) && walk(c, [...trail, i])) }
    walk(v, [])
    for (const [n] of pending) {
      const row = el.querySelector(`.row[data-path="${CSS.escape(n.path || '')}"]`)?.closest('details')
      if (row) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn small more'; b.textContent = `… ${n.__more - n.children.length} more`; b.onclick = () => loadMore(t, n); row.appendChild(b) }
    }
    return
  }
  const s = sel(t.id)
  const node = (x, k, path, depth, trail) => {
    const open = depth < (o.open ?? 2) ? ' open' : ''
    const on = s && s.path === path ? ' sel' : ''
    const label = (kid, extra) => `<span class="row${on}" data-path="${esc(path)}" data-trail="${trail.join(',')}"><span class="nm">${esc(kid)}</span>${extra}</span>`
    if (x !== null && typeof x === 'object') {
      const kids = Array.isArray(x.children) ? x.children : null
      const name = kids ? (x.name ?? x.label ?? x.id ?? k) : k
      const entries = kids ? kids.map((c, i) => [isObj(c) ? String(c.name ?? c.label ?? c.id ?? i) : String(i), c, i]) : Array.isArray(x) ? x.map((c, i) => [`[${i}]`, c, i]) : Object.entries(x).map(([kk, c], i) => [kk, c, i])
      const meta = kids ? Object.entries(x).filter(([kk]) => !['children', 'name', 'label', 'id', '__more', '__at', 'path'].includes(kk)).slice(0, 4).map(([kk, y]) => `<span class="muted">${esc(kk)}=${esc(short(y, 40))}</span>`).join(' ') : `<span class="muted">${Array.isArray(x) ? `[${x.length}]` : `{${entries.length}}`}</span>`
      const more = x.__more ? `<button type="button" class="btn small more" data-more="${trail.join(',')}">… ${x.__more - entries.length} more</button>` : ''
      return `<details${open}><summary>${label(name, ' ' + meta)}</summary>${entries.slice(0, 2000).map(([kk, c, i]) => node(c, kk, path ? `${path}.${kk}` : kk, depth + 1, kids ? [...trail, i] : trail)).join('')}${entries.length > 2000 ? `<div class="muted">… ${entries.length - 2000} more</div>` : ''}${more}</details>`
    }
    return `<div class="leaf">${label(k, ` <span class="val">${esc(short(x, 200))}</span>`)}</div>`
  }
  el.innerHTML = `<div class="ftree gtree">${node(v, 'root', '', 0, [])}</div>`
  el.querySelector('.gtree').addEventListener('click', e => {
    const m = e.target.closest('[data-more]')
    if (m) { loadMore(t, rawAt(v, m.dataset.more ? m.dataset.more.split(',').map(Number) : [])); return }
    const r = e.target.closest('.row'); if (!r) return
    if (e.target.closest('summary') && e.offsetX < 14) return
    fire(t, 'click', { path: r.dataset.path }, { path: r.dataset.path })
  })
}
function hierarchy(t, v, o) {
  const root = SH.tree(v, o)
  const f = FOCUS.get(t.id)
  let focus = root
  if (f) { const find = n => n.path === f ? n : (n.children || []).reduce((a, c) => a || find(c), null); focus = find(root) || root }
  return { root, focus }
}
const nodeSel = n => { const r = n.raw; const out = { path: n.path, name: n.name, size: n.size }; if (isObj(r) && r.start !== undefined && r.end !== undefined) { out.from = r.start; out.size = r.end - r.start } return out }
function crumbs(t, root, focus) {
  if (focus === root) return ''
  const trail = []
  const find = (n, acc) => { if (n === focus) { trail.push(...acc, n); return true } return (n.children || []).some(c => find(c, [...acc, n])) }
  find(root, [])
  return `<div class="wbar crumbs">${trail.map((n, i) => i < trail.length - 1 ? `<button type="button" class="chip" data-focus="${esc(n.path)}">${esc(n.name)}</button> ›` : `<b>${esc(n.name)}</b>`).join(' ')}<span class="muted">· double-click to zoom in</span></div>`
}
function hierarchyEvents(t, el, nodes, { focusable = true } = {}) {
  const svg = el.querySelector('svg')
  svg.addEventListener('click', e => { const g = e.target.closest('[data-n]'); if (!g) { clearSel(t); return } const n = nodes[+g.dataset.n]; fire(t, 'click', nodeSel(n), nodeSel(n)) })
  if (focusable) svg.addEventListener('dblclick', e => { const g = e.target.closest('[data-n]'); const n = g && nodes[+g.dataset.n]; if (n?.children) { FOCUS.set(t.id, n.path); redrawTile(t.id) } else if (!g) { FOCUS.delete(t.id); redrawTile(t.id) } })
  el.querySelector('.crumbs')?.addEventListener('click', e => { const b = e.target.closest('[data-focus]'); if (!b) return; if (b.dataset.focus) FOCUS.set(t.id, b.dataset.focus); else FOCUS.delete(t.id); redrawTile(t.id) })
  svg.addEventListener('pointermove', e => { const g = e.target.closest('[data-n]'); const n = g && nodes[+g.dataset.n]; tip(e, n ? `<b>${esc(n.name)}</b><br>${esc(n.path || 'root')}<br>size ${esc(fmtNum(n.size))}${n.value !== undefined && typeof n.value !== 'object' ? `<br>${esc(short(n.value, 80))}` : ''}${n.children ? `<br><span class="muted">${n.children.length} children</span>` : ''}` : '') })
  svg.addEventListener('pointerleave', untip)
}
const hueOf = (n, top) => TONES[Math.max(0, top.indexOf(n)) % TONES.length]
R.icicle = (t, el, v, o) => {
  const W = Math.max(320, el.clientWidth - 6)
  const { root, focus } = hierarchy(t, v, o)
  const RH = 24, depthMax = o.depth || Math.max(3, Math.floor((Math.max(el.clientHeight, 200) - 40) / RH))
  const s = sel(t.id), nodes = [], cells = []
  const top = focus.children || []
  const walk = (n, x0, x1, d, color) => {
    if (d > depthMax || x1 - x0 < 0.5) return
    const i = nodes.push(n) - 1
    const w = x1 - x0, on = s && s.path === n.path
    cells.push(`<g data-n="${i}" class="cell${on ? ' sel' : ''}"><rect x="${x0 + 0.5}" y="${d * RH}" width="${Math.max(0.5, w - 1)}" height="${RH - 2}" style="fill:${color}${d === 0 ? '33' : d === 1 ? '88' : '55'};stroke:${color}"/>${w > 34 ? `<text x="${x0 + 5}" y="${d * RH + 16}">${esc(short(n.name, Math.floor((w - 8) / 6.4)))}</text>` : ''}</g>`)
    let x = x0
    const total = (n.children || []).reduce((a, c) => a + c.size, 0) || 1
    for (const c of n.children || []) { const cw = w * c.size / Math.max(total, n.size); walk(c, x, x + cw, d + 1, d === 0 ? hueOf(c, top) : color); x += cw }
  }
  walk(focus, 0, W, 0, '#8f98a8')
  const H = (Math.min(depthMax, 40) + 1) * RH
  el.innerHTML = `<div class="wg">${crumbs(t, root, focus)}<svg class="hier" width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}: icicle">${cells.join('')}</svg></div>`
  hierarchyEvents(t, el, nodes)
}
function squarify(items, x, y, w, h) {
  const out = [], total = items.reduce((a, c) => a + c.size, 0)
  if (!total || w <= 0 || h <= 0) return out
  let list = items.filter(c => c.size > 0).map(c => ({ c, a: c.size / total * w * h }))
  while (list.length) {
    const side = Math.min(w, h)
    let row = [], best = Infinity
    for (const it of list) {
      const r = [...row, it], s = r.reduce((a, b) => a + b.a, 0), mx = Math.max(...r.map(b => b.a)), mn = Math.min(...r.map(b => b.a))
      const worst = Math.max(side * side * mx / (s * s), s * s / (side * side * mn))
      if (worst > best) break
      best = worst; row = r
    }
    const s = row.reduce((a, b) => a + b.a, 0), thick = s / side
    let off = 0
    for (const b of row) { const len = b.a / thick; out.push(w >= h ? { c: b.c, x, y: y + off, w: thick, h: len } : { c: b.c, x: x + off, y, w: len, h: thick }); off += len }
    if (w >= h) { x += thick; w -= thick } else { y += thick; h -= thick }
    list = list.slice(row.length)
  }
  return out
}
R.treemap = (t, el, v, o) => {
  const W = Math.max(320, el.clientWidth - 6), H = Math.max(220, el.clientHeight - 40)
  const { root, focus } = hierarchy(t, v, o)
  const s = sel(t.id), nodes = [], cells = []
  const top = focus.children || []
  const depthMax = o.depth || 3
  const draw = (n, x, y, w, h, d, color) => {
    if (w < 2 || h < 2) return
    const i = nodes.push(n) - 1
    const on = s && s.path === n.path
    const head = n.children && d < depthMax && h > 30 && w > 30 ? 16 : 0
    if (d > 0) cells.push(`<g data-n="${i}" class="cell${on ? ' sel' : ''}"><rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${h - 1}" style="fill:${color}${n.children ? '22' : '66'};stroke:${color}"/>${w > 36 && h > 14 ? `<text x="${x + 4}" y="${y + 12}">${esc(short(n.name, Math.floor((w - 6) / 6.4)))}</text>` : ''}</g>`)
    if (!n.children || d >= depthMax) return
    for (const r of squarify([...n.children].sort((a, b) => b.size - a.size), x + (d ? 2 : 0), y + (d ? head : 0), w - (d ? 4 : 0), h - (d ? head + 2 : 0)))
      draw(r.c, r.x, r.y, r.w, r.h, d + 1, d === 0 ? hueOf(r.c, top) : color)
  }
  draw(focus, 0, 0, W, H, 0, '#8f98a8')
  el.innerHTML = `<div class="wg">${crumbs(t, root, focus)}<svg class="hier" width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}: treemap">${cells.join('')}</svg></div>`
  hierarchyEvents(t, el, nodes)
}
R.sunburst = (t, el, v, o) => {
  const S2 = Math.max(260, Math.min(el.clientWidth - 6, el.clientHeight - 40, 900))
  const { root, focus } = hierarchy(t, v, o)
  const depthMax = o.depth || 5, R0 = S2 / 2, ring = R0 / (depthMax + 1.2), c = R0
  const s = sel(t.id), nodes = [], cells = []
  const top = focus.children || []
  const arc = (a0, a1, r0, r1) => {
    if (a1 - a0 >= Math.PI * 2 - 1e-6) a1 = a0 + Math.PI * 2 - 1e-4
    const p = (a, r) => `${(c + r * Math.sin(a)).toFixed(2)},${(c - r * Math.cos(a)).toFixed(2)}`
    const big = a1 - a0 > Math.PI ? 1 : 0
    return `M${p(a0, r1)}A${r1},${r1} 0 ${big} 1 ${p(a1, r1)}L${p(a1, r0)}A${r0},${r0} 0 ${big} 0 ${p(a0, r0)}Z`
  }
  const walk = (n, a0, a1, d, color) => {
    if (d > depthMax || a1 - a0 < 0.004) return
    const i = nodes.push(n) - 1
    const on = s && s.path === n.path
    if (d === 0) cells.push(`<g data-n="${i}" class="cell center${on ? ' sel' : ''}"><circle cx="${c}" cy="${c}" r="${ring * 1.15}" /><text x="${c}" y="${c + 4}" text-anchor="middle">${esc(short(n.name, 16))}</text></g>`)
    else cells.push(`<g data-n="${i}" class="cell${on ? ' sel' : ''}"><path d="${arc(a0, a1, ring * (d + 0.2), ring * (d + 1.15))}" style="fill:${color}${d === 1 ? '99' : '66'};stroke:var(--bg)"/></g>`)
    let a = a0
    const total = (n.children || []).reduce((x, ch) => x + ch.size, 0) || 1
    for (const ch of n.children || []) { const da = (a1 - a0) * ch.size / Math.max(total, n.size); walk(ch, a, a + da, d + 1, d === 0 ? hueOf(ch, top) : color); a += da }
  }
  walk(focus, 0, Math.PI * 2, 0, '#8f98a8')
  el.innerHTML = `<div class="wg">${crumbs(t, root, focus)}<svg class="hier sun" width="${S2}" height="${S2}" role="img" aria-label="${esc(t.title)}: sunburst">${cells.join('')}</svg></div>`
  hierarchyEvents(t, el, nodes)
  el.querySelector('.center')?.addEventListener('dblclick', e => { e.stopPropagation(); const up = focus.path.includes('.') ? focus.path.split('.').slice(0, -1).join('.') : null; if (focus !== root && up) FOCUS.set(t.id, up); else FOCUS.delete(t.id); redrawTile(t.id) })
}

// ================================================================================================================
// sequence: messages between lanes, top to bottom
// ================================================================================================================
R.sequence = (t, el, v, o) => {
  const { rows, dim, note } = linked(t, SH.rows(v), o)
  const msgs = SH.messages(rows, o).slice(0, 3000)
  if (!msgs.length) { el.innerHTML = '<div class="empty">A sequence diagram takes rows with from, to and at (or time).</div>'; return }
  const lanes = o.lanes ? [...o.lanes] : []
  for (const m of msgs) for (const p of [m.from, m.to]) if (!lanes.includes(p)) lanes.push(p)
  const GUT = 86, LW = Math.max(130, Math.min(240, (el.clientWidth - GUT - 20) / Math.max(1, lanes.length)))
  const W = GUT + LW * lanes.length + 20, TOP = 36, RH = 24
  const H = TOP + msgs.length * RH + 16
  const lx = p => GUT + LW * lanes.indexOf(p) + LW / 2
  const s = sel(t.id)
  const atField = o.at || SH.F.time.find(k => rows[0] && k in rows[0]) || null
  const span = msgs.length > 1 ? msgs[msgs.length - 1].at - msgs[0].at : 0
  const timeKind = rows[0] && atField && typeof rows[0][atField] === 'string' && /^\d{4}-/.test(rows[0][atField]) ? 'time' : 'number'
  const fa = fmtAxis(timeKind, span)
  const body = msgs.map((m, k) => {
    const y = TOP + k * RH + 16
    const [key, kf] = keyOf(m.raw, m.i, o)
    const on = (s && !isRange(s) && same(s, m.raw)) || inSet(s, key, kf) || (isRange(s) && s.field === atField && m.at >= SH.num(s.from) && m.at <= SH.num(s.to))
    const color = o.color ? paint8(hashSlot(String(m.raw[o.color]))) : '#c5cbd6'
    const x1 = lx(m.from), x2 = lx(m.to)
    const path = m.from === m.to ? `M${x1},${y - 6} h26 v12 h-24` : `M${x1},${y} H${x2 + (x2 > x1 ? -4 : 4)}`
    const lab = short(m.label, Math.max(6, Math.floor((Math.abs(x2 - x1) || 120) / 6.6)))
    return `<g class="msg${on ? ' sel' : ''}${dim && dim(m.raw) ? ' dim' : ''}" data-k="${k}"><rect class="hit" x="0" y="${y - 12}" width="${W}" height="${RH}"/><text class="at" x="${GUT - 8}" y="${y + 4}" text-anchor="end">${esc(atField ? fa(m.at) : m.at)}</text><path d="${path}" style="stroke:${color}" marker-end="url(#sq-${esc(t.id)})"/><text x="${m.from === m.to ? x1 + 30 : (x1 + x2) / 2}" y="${y - 4}" text-anchor="${m.from === m.to ? 'start' : 'middle'}">${esc(lab)}</text><title>${esc(`${m.from} → ${m.to}${m.label ? ': ' + m.label : ''}\n${short(m.raw, 300)}`)}</title></g>`
  }).join('')
  el.innerHTML = `<div class="wg">${note ? `<div class="wnote">${esc(note)}</div>` : ''}<svg class="seq" width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}: ${msgs.length} messages between ${lanes.length}">
    <defs><marker id="sq-${esc(t.id)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#c5cbd6"/></marker></defs>
    ${lanes.map(p => `<line class="life" x1="${lx(p)}" x2="${lx(p)}" y1="${TOP}" y2="${H}"/><g class="who"><rect x="${lx(p) - LW / 2 + 8}" y="4" width="${LW - 16}" height="24" rx="5"/><text x="${lx(p)}" y="20" text-anchor="middle">${esc(short(p, Math.floor((LW - 24) / 6.6)))}</text><title>${esc(p)}</title></g>`).join('')}
    ${body}</svg></div>`
  const svg = el.querySelector('svg')
  brushable(svg, { x: 0, y: TOP, w: GUT, h: H - TOP }, {
    axis: 'y',
    done: (x0, x1, y0, y1) => {
      const k0 = Math.max(0, Math.floor((y0 - TOP) / RH)), k1 = Math.min(msgs.length - 1, Math.floor((y1 - TOP) / RH))
      if (!atField) { const value = { set: msgs.slice(k0, k1 + 1).map(m => keyOf(m.raw, m.i, o)[0]), field: keyOf(msgs[k0].raw, msgs[k0].i, o)[1] }; fire(t, 'brush', value, value); return }
      const value = { from: msgs[k0].at, to: msgs[k1].at, field: atField }; fire(t, 'brush', value, value)
    },
  })
  svg.addEventListener('click', e => { const g = e.target.closest('.msg'); if (!g) return; const m = msgs[+g.dataset.k]; const [key, kf] = keyOf(m.raw, m.i, o); choose(t, e, m.raw, key, kf) })
}

// ================================================================================================================
// matrix: rows × columns × value, ordered by name, sum, or clustering
// ================================================================================================================
function seriate(vectors) {
  // greedy nearest neighbour on cosine distance, starting from the heaviest
  const n = vectors.length
  if (n < 3 || n > 600) return vectors.map((x, i) => i)
  const norm = vectors.map(v => Math.sqrt(v.reduce((a, x) => a + (x || 0) ** 2, 0)) || 1)
  const dist = (i, j) => 1 - vectors[i].reduce((a, x, k) => a + (x || 0) * (vectors[j][k] || 0), 0) / (norm[i] * norm[j])
  const sums = vectors.map(v => v.reduce((a, x) => a + (x || 0), 0))
  let cur = sums.indexOf(Math.max(...sums))
  const out = [cur], left = new Set(vectors.map((x, i) => i)); left.delete(cur)
  while (left.size) { let best = null, bd = Infinity; for (const j of left) { const d = dist(cur, j); if (d < bd) { bd = d; best = j } } out.push(best); left.delete(best); cur = best }
  return out
}
R.matrix = (t, el, v, o) => {
  const m = SH.matrix(v, o)
  if (!m.rows.length || !m.cols.length) { el.innerHTML = '<div class="empty">A matrix takes { rows, cols, values }, rows of { row, col, value }, edges, or rows with numeric columns.</div>'; return }
  const vw = viewOf(t), order = vw.order || o.order || 'none', scale = vw.scale || o.scale || 'linear'
  let ri = m.rows.map((x, i) => i), ci = m.cols.map((x, i) => i)
  const rsum = m.values.map(r => r.reduce((a, x) => a + (x || 0), 0)), csum = m.cols.map((x, j) => m.values.reduce((a, r) => a + (r[j] || 0), 0))
  if (order === 'name') { ri.sort((a, b) => SH.cmp(m.rows[a], m.rows[b])); ci.sort((a, b) => SH.cmp(m.cols[a], m.cols[b])) }
  if (order === 'sum') { ri.sort((a, b) => rsum[b] - rsum[a]); ci.sort((a, b) => csum[b] - csum[a]) }
  if (order === 'cluster') { ri = seriate(m.values); ci = seriate(m.cols.map((x, j) => m.values.map(r => r[j]))) }
  ri = ri.slice(0, 400); ci = ci.slice(0, 400)
  const nums = m.values.flat().filter(x => typeof x === 'number' && Number.isFinite(x))
  const lo = Math.min(0, ...nums), hi = Math.max(1, ...nums)
  const f = x => scale === 'log' ? Math.log1p(Math.max(0, x - lo)) / Math.log1p(hi - lo) : (x - lo) / (hi - lo || 1)
  const avail = Math.max(200, el.clientWidth - 140)
  const C = Math.max(8, Math.min(30, Math.floor(avail / ci.length)))
  const LBL = Math.min(160, Math.max(40, ...ri.map(i => m.rows[i].length * 6.6 + 10)))
  const TOPH = Math.min(140, Math.max(30, ...ci.map(j => m.cols[j].length * 6.2 + 10)))
  const W = LBL + C * ci.length + 10, H = TOPH + C * ri.length + 10
  const s = sel(t.id)
  const cells = []
  ri.forEach((i, y) => ci.forEach((j, x) => {
    const val = m.values[i][j]
    if (val === null || val === undefined || Number.isNaN(val)) return
    const on = s && s.row === m.rows[i] && s.col === m.cols[j]
    cells.push(`<rect class="mc${on ? ' sel' : ''}" data-i="${i}" data-j="${j}" x="${LBL + x * C}" y="${TOPH + y * C}" width="${C - 1}" height="${C - 1}" style="fill:rgba(61,186,194,${(0.08 + 0.92 * f(val)).toFixed(3)})"><title>${esc(`${m.rows[i]} × ${m.cols[j]}: ${fmtNum(val)}`)}</title></rect>${C >= 20 && fmtNum(val).length * 6.2 <= C - 2 ? `<text x="${LBL + x * C + C / 2}" y="${TOPH + y * C + C / 2 + 4}" text-anchor="middle">${esc(fmtNum(val))}</text>` : ''}`)
  }))
  const rowLab = ri.map((i, y) => `<text class="rl${s && s.row === m.rows[i] && s.col === undefined ? ' on' : ''}" data-row="${esc(m.rows[i])}" x="${LBL - 6}" y="${TOPH + y * C + C / 2 + 4}" text-anchor="end">${esc(short(m.rows[i], 24))}<title>${esc(`${m.rows[i]}: ${fmtNum(rsum[i])}`)}</title></text>`).join('')
  const colLab = ci.map((j, x) => `<text class="cl${s && s.col === m.cols[j] && s.row === undefined ? ' on' : ''}" data-col="${esc(m.cols[j])}" transform="translate(${LBL + x * C + C / 2 + 4},${TOPH - 6}) rotate(-60)">${esc(short(m.cols[j], 22))}<title>${esc(`${m.cols[j]}: ${fmtNum(csum[j])}`)}</title></text>`).join('')
  el.innerHTML = `<div class="wg"><div class="wbar"><span class="muted">order</span>${['none', 'name', 'sum', 'cluster'].map(k => `<button type="button" class="chip${order === k ? ' on' : ''}" data-order="${k}">${k}</button>`).join('')}<span class="muted">scale</span>${['linear', 'log'].map(k => `<button type="button" class="chip${scale === k ? ' on' : ''}" data-scale="${k}">${k}</button>`).join('')}<span class="muted">${m.rows.length} × ${m.cols.length}${m.rows.length > 400 || m.cols.length > 400 ? ' (the first 400 of each)' : ''}</span></div><svg class="mat" width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}: matrix">${colLab}${rowLab}${cells.join('')}</svg></div>`
  el.querySelector('.wbar').addEventListener('click', e => {
    const b = e.target.closest('[data-order], [data-scale]'); if (!b) return
    if (b.dataset.order) setView(t, { order: b.dataset.order === (o.order || 'none') ? null : b.dataset.order })
    else setView(t, { scale: b.dataset.scale === (o.scale || 'linear') ? null : b.dataset.scale })
  })
  el.querySelector('svg').addEventListener('click', e => {
    const c = e.target.closest('.mc'), r = e.target.closest('[data-row]'), k = e.target.closest('[data-col]')
    if (c) { const i = +c.dataset.i, j = +c.dataset.j; const value = { row: m.rows[i], col: m.cols[j], value: m.values[i][j] }; fire(t, 'click', value, value) }
    else if (r) fire(t, 'click', { row: r.dataset.row }, { row: r.dataset.row })
    else if (k) fire(t, 'click', { col: k.dataset.col }, { col: k.dataset.col })
  })
}

// ================================================================================================================
// sankey: weighted flows between stages
// ================================================================================================================
R.sankey = (t, el, v, o) => {
  const { rows, dim, note } = linked(t, Array.isArray(v) ? v : SH.rows(isObj(v) && v.edges ? v.edges : v), o)
  const es = SH.edges(rows, o).filter(e => e.value > 0 && e.from !== e.to)
  if (!es.length) { el.innerHTML = '<div class="empty">A sankey takes rows of { from, to, value }.</div>'; return }
  const ids = [...new Set(es.flatMap(e => [e.from, e.to]))]
  const out = new Map(ids.map(i => [i, []])), inn = new Map(ids.map(i => [i, []]))
  for (const e of es) { out.get(e.from).push(e); inn.get(e.to).push(e) }
  // layers: longest path from the sources, edges that close a cycle left out
  const state = new Map(), back = new Set(), order = []
  const visit = id => { state.set(id, 1); for (const e of out.get(id)) { if (state.get(e.to) === 1) back.add(e); else if (!state.has(e.to)) visit(e.to) } state.set(id, 2); order.push(id) }
  for (const id of ids) if (!inn.get(id).length && !state.has(id)) visit(id)
  for (const id of ids) if (!state.has(id)) visit(id)
  const layer = new Map()
  for (const id of order.reverse()) { const ps = inn.get(id).filter(e => !back.has(e)); layer.set(id, ps.length ? Math.max(...ps.map(e => (layer.get(e.from) ?? 0) + 1)) : 0) }
  const fwd = es.filter(e => !back.has(e))
  const nL = Math.max(...layer.values()) + 1
  const val = id => Math.max(out.get(id).filter(e => !back.has(e)).reduce((a, e) => a + e.value, 0), inn.get(id).filter(e => !back.has(e)).reduce((a, e) => a + e.value, 0))
  const cols = Array.from({ length: nL }, () => [])
  for (const id of ids) cols[layer.get(id)].push(id)
  const W = Math.max(420, el.clientWidth - 6), H = Math.max(240, Math.min(el.clientHeight - 30, 1200))
  const NW = 12, PAD = 10
  const lastIds = cols[nL - 1] || []
  const LABEL = Math.min(260, Math.max(60, ...lastIds.map(id => (String(id).length + fmtNum(val(id)).length + 1) * 6.3 + 14)))
  const xs = i => nL === 1 ? 20 : 10 + i * (W - LABEL - NW - 20) / (nL - 1)
  const k = Math.min(...cols.map(c => (H - 20 - PAD * (c.length - 1)) / Math.max(1e-9, c.reduce((a, id) => a + val(id), 0))))
  const pos = new Map()
  for (let pass = 0; pass < 3; pass++) {
    cols.forEach((c, i) => {
      if (pass && i) c.sort((a, b) => { const bc = id => { const ps = inn.get(id).filter(e => pos.has(e.from)); const w = ps.reduce((x, e) => x + e.value, 0); return w ? ps.reduce((x, e) => x + pos.get(e.from).y * e.value, 0) / w : 1e9 }; return bc(a) - bc(b) })
      let y = 10
      for (const id of c) { const h = Math.max(2, val(id) * k); pos.set(id, { x: xs(i), y, h }); y += h + PAD }
    })
  }
  const outOff = new Map(ids.map(i => [i, 0])), inOff = new Map(ids.map(i => [i, 0]))
  const s = sel(t.id)
  const links = [...fwd].sort((a, b) => pos.get(a.from).y - pos.get(b.from).y || pos.get(a.to).y - pos.get(b.to).y).map(e => {
    const a = pos.get(e.from), b = pos.get(e.to), w = Math.max(1, e.value * k)
    const y0 = a.y + outOff.get(e.from) + w / 2, y1 = b.y + inOff.get(e.to) + w / 2
    outOff.set(e.from, outOff.get(e.from) + w); inOff.set(e.to, inOff.get(e.to) + w)
    const x0 = a.x + NW, x1 = b.x, m = (x0 + x1) / 2
    const c = TONES[ids.indexOf(e.from) % TONES.length]
    const on = s && (same(s, e.raw) || s.name === e.from || s.name === e.to)
    return `<path class="link${on ? ' sel' : ''}${dim && dim(e.raw) ? ' dim' : ''}" data-e="${es.indexOf(e)}" d="M${x0},${y0} C${m},${y0} ${m},${y1} ${x1},${y1}" style="stroke:${c};stroke-width:${w}"><title>${esc(`${e.from} → ${e.to}: ${fmtNum(e.value)}`)}</title></path>`
  }).join('')
  const nodes = ids.map(id => {
    const p = pos.get(id), on = s && s.name === id
    return `<g class="snode${on ? ' sel' : ''}" data-id="${esc(id)}"><rect x="${p.x}" y="${p.y}" width="${NW}" height="${p.h}" style="fill:${TONES[ids.indexOf(id) % TONES.length]}"/><text x="${p.x + NW + 6}" y="${p.y + Math.min(p.h / 2 + 4, 14)}">${esc(short(id, 32))} <tspan class="muted">${esc(fmtNum(val(id)))}</tspan></text><title>${esc(`${id}: ${fmtNum(val(id))}`)}</title></g>`
  }).join('')
  el.innerHTML = `<div class="wg">${note || back.size ? `<div class="wnote">${esc([note, back.size ? `${back.size} flow${back.size === 1 ? '' : 's'} back to an earlier stage not drawn` : ''].filter(Boolean).join(' · '))}</div>` : ''}<svg class="sankey" width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}: flows between ${ids.length}">${links}${nodes}</svg></div>`
  el.querySelector('svg').addEventListener('click', e => {
    const l = e.target.closest('[data-e]'), n = e.target.closest('[data-id]')
    if (l) { const ed = es[+l.dataset.e]; fire(t, 'click', ed.raw, ed.raw) }
    else if (n) { const id = n.dataset.id; const value = { name: id, value: val(id), in: inn.get(id).length, out: out.get(id).length }; fire(t, 'click', value, value) }
    else clearSel(t)
  })
}

// ================================================================================================================
// pixels: any array as an image
// ================================================================================================================
const RAMPS = {
  gray: [[0, 0, 0], [255, 255, 255]],
  heat: [[0, 0, 0], [120, 20, 30], [230, 80, 40], [250, 200, 60], [255, 255, 255]],
  viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
  diverging: [[49, 99, 200], [245, 245, 245], [210, 60, 60]],
}
function ramp(stops, f) {
  f = Math.max(0, Math.min(1, f)); const x = f * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), u = x - i
  const a = stops[i], b = stops[i + 1]
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]
}
const hexRGB = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
R.pixels = (t, el, v, o) => {
  const vw = viewOf(t)
  const palette = vw.palette || o.palette || 'gray'
  const per = palette === 'rgb' ? 3 : palette === 'rgba' ? 4 : palette === 'rgb565' ? 2 : 1
  const base = SH.pixels(v, { width: undefined })
  const width = Math.max(1, vw.width || o.width || (palette === 'bits' ? Math.min(base.width * 8, 64) : Math.floor(base.width / per) || 1))
  const offset = Math.max(0, vw.offset ?? o.offset ?? 0)
  const data = offset ? base.data.slice(offset) : base.data
  const stride = vw.stride || o.stride || (palette === 'bits' ? Math.ceil(width / 8) : width * per)
  const height = Math.min(4096, Math.ceil(data.length / stride))
  const nums = data.filter(Number.isFinite)
  let lo = o.min ?? Math.min(...nums.slice(0, 200000)), hi = o.max ?? Math.max(...nums.slice(0, 200000))
  if (palette === 'diverging') { const m = Math.max(Math.abs(lo), Math.abs(hi)); lo = -m; hi = m }
  if (hi === lo) hi = lo + 1
  const fit = Math.max(1, Math.floor(Math.min((el.clientWidth - 20) / width, 24)))
  const zoom = vw.zoom || o.zoom || fit
  const s = sel(t.id)
  el.innerHTML = `<div class="wg pix"><div class="wbar">
    <label>width <input type="number" min="1" max="8192" value="${width}" data-k="width" aria-label="Width in pixels"></label><button type="button" class="chip" data-w="0.5">÷2</button><button type="button" class="chip" data-w="-1">−1</button><button type="button" class="chip" data-w="1">+1</button><button type="button" class="chip" data-w="2">×2</button>
    <label>offset <input type="number" min="0" value="${offset}" data-k="offset" aria-label="Offset"></label>
    <label>palette <select data-k="palette" aria-label="Palette">${['gray', 'heat', 'viridis', 'diverging', 'categories', 'bits', 'rgb', 'rgba', 'rgb565'].map(p => `<option${p === palette ? ' selected' : ''}>${p}</option>`).join('')}</select></label>
    <label>zoom <input type="number" min="1" max="32" value="${zoom}" data-k="zoom" aria-label="Zoom"></label>
    <span class="muted">${width} × ${height}${Math.ceil(data.length / stride) > height ? ' (cut at 4096 rows)' : ''}</span><span class="grow"></span><span class="readout muted"></span></div>
    <div class="pixwrap"><canvas width="${width}" height="${height}" style="width:${width * zoom}px;height:${height * zoom}px" role="img" aria-label="${esc(t.title)}: ${width} by ${height} pixels"></canvas><div class="pixsel" hidden></div></div></div>`
  const cv = el.querySelector('canvas'), ctx = cv.getContext('2d'), img = ctx.createImageData(width, height), d = img.data
  const cats = new Map()
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o4 = (y * width + x) * 4
    let rgb, a = 255
    if (palette === 'bits') { const byte = data[y * stride + (x >> 3)]; const bit = byte === undefined ? 0 : (byte >> (7 - (x & 7))) & 1; rgb = bit ? [221, 226, 234] : [23, 26, 32]; if (byte === undefined) a = 0 }
    else {
      const i = y * stride + x * per
      if (i >= data.length) { d[o4 + 3] = 0; continue }
      if (palette === 'rgb' || palette === 'rgba') { rgb = [data[i], data[i + 1] ?? 0, data[i + 2] ?? 0]; if (palette === 'rgba') a = data[i + 3] ?? 255 }
      else if (palette === 'rgb565') { const w = (data[i] ?? 0) | ((data[i + 1] ?? 0) << 8); rgb = [(w >> 11) * 255 / 31, ((w >> 5) & 63) * 255 / 63, (w & 31) * 255 / 31] }
      else if (palette === 'categories') { const k = data[i]; if (!cats.has(k)) cats.set(k, hexRGB(TONES[cats.size % TONES.length])); rgb = cats.get(k) }
      else rgb = Number.isFinite(data[i]) ? ramp(RAMPS[palette] || RAMPS.gray, (data[i] - lo) / (hi - lo)) : [60, 20, 30]
    }
    d[o4] = rgb[0]; d[o4 + 1] = rgb[1]; d[o4 + 2] = rgb[2]; d[o4 + 3] = a
  }
  ctx.putImageData(img, 0, 0)
  const box = el.querySelector('.pixsel')
  if (s && Array.isArray(s.x) && Array.isArray(s.y)) Object.assign(box.style, { left: s.x[0] * zoom + 'px', top: s.y[0] * zoom + 'px', width: (s.x[1] - s.x[0] + 1) * zoom + 'px', height: (s.y[1] - s.y[0] + 1) * zoom + 'px' }), box.hidden = false
  else if (s && s.x !== undefined && s.y !== undefined) Object.assign(box.style, { left: s.x * zoom + 'px', top: s.y * zoom + 'px', width: zoom + 'px', height: zoom + 'px' }), box.hidden = false
  const bar = el.querySelector('.wbar')
  bar.addEventListener('change', e => { const k = e.target.dataset.k; if (!k) return; const x = k === 'palette' ? e.target.value : Math.max(k === 'offset' ? 0 : 1, Number(e.target.value) || 0); setView(t, { [k]: x, ...(k === 'palette' ? { width: null, stride: null } : {}) }) })
  bar.addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (!b) return; const m = +b.dataset.w; setView(t, { width: Math.max(1, Math.round(m === 0.5 || m === 2 ? width * m : width + m)), stride: null }) })
  const cell = e => { const r = cv.getBoundingClientRect(); return [Math.max(0, Math.min(width - 1, Math.floor((e.clientX - r.left) / zoom))), Math.max(0, Math.min(height - 1, Math.floor((e.clientY - r.top) / zoom)))] }
  const at = (x, y) => palette === 'bits' ? y * stride + (x >> 3) : y * stride + x * per
  const ro = el.querySelector('.readout')
  cv.addEventListener('pointermove', e => { const [x, y] = cell(e), i = at(x, y); ro.textContent = `x ${x} y ${y} · [${offset + i}] = ${data.slice(i, i + (palette === 'bits' ? 1 : per)).map(fmtNum).join(' ')}` })
  cv.addEventListener('pointerdown', e => {
    if (e.button !== 0) return
    const a = cell(e)
    let b = a, moved = false
    const move = ev => { b = cell(ev); if (b[0] !== a[0] || b[1] !== a[1]) moved = true; if (moved) { Object.assign(box.style, { left: Math.min(a[0], b[0]) * zoom + 'px', top: Math.min(a[1], b[1]) * zoom + 'px', width: (Math.abs(b[0] - a[0]) + 1) * zoom + 'px', height: (Math.abs(b[1] - a[1]) + 1) * zoom + 'px' }); box.hidden = false } }
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up)
      if (!moved) { const i = at(a[0], a[1]); const value = { x: a[0], y: a[1], index: offset + i, value: data[i] ?? null, from: offset + i, size: palette === 'bits' ? 1 : per }; fire(t, 'click', value, value); return }
      const x = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], y = [Math.min(a[1], b[1]), Math.max(a[1], b[1])]
      const from = offset + at(x[0], y[0]), to = offset + at(x[1], y[1]) + (palette === 'bits' ? 1 : per)
      const value = { x, y, from, size: to - from }
      fire(t, 'brush', value, value)
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  })
}

// ================================================================================================================
// log: append-only, filterable, follows new entries
// ================================================================================================================
const PINNED = new Map()               // tile id → false once the reader scrolls up (follow stops until the bottom)
const TYPED = new Map()                // tile id → the filter text as it is typed (kept in views on Enter)
const LEVELS = { error: 'bad', err: 'bad', fatal: 'bad', critical: 'bad', warn: 'warn', warning: 'warn', info: 'ok', debug: '', trace: '' }
R.log = (t, el, v, o) => {
  const all = (Array.isArray(v) ? v : []).map(x => typeof x === 'string' ? { text: x } : isObj(x) ? x : { text: JSON.stringify(x) })
  const r0 = all[0] || {}
  const tk = o.time || SH.F.time.find(k => k in r0), lk = o.level || SH.F.level.find(k => k in r0), mk = o.text || SH.F.message.find(k => k in r0)
  const vw = viewOf(t)
  const q = TYPED.has(t.id) ? TYPED.get(t.id) : vw.q || ''
  const levelsHere = lk ? [...new Set(all.map(r => String(r[lk] ?? '')))].slice(0, 8) : []
  const shownLevels = vw.levels || levelsHere
  const { rows: linkedRows, dim, note } = linked(t, all, o)
  const rows = linkedRows.filter(r => SH.test(r, { text: q }) && (!lk || shownLevels.includes(String(r[lk] ?? ''))))
  const follow = vw.follow ?? o.follow ?? true
  const max = o.max || 5000
  const shown = rows.slice(-max)
  const tspan = shown.length > 1 && tk ? SH.num(shown[shown.length - 1][tk]) - SH.num(shown[0][tk]) : 0
  const ft = x => { const n = SH.num(x); return typeof x === 'string' && !/^\d{4}-/.test(x) ? x : Number.isFinite(n) && n > 1e11 ? fmtTime(n, Math.min(tspan, 36e5)) : String(x ?? '') }
  const s = sel(t.id)
  const extra = r => Object.entries(r).filter(([k]) => k !== tk && k !== lk && k !== mk).slice(0, 6).map(([k, x]) => `<span class="kv">${esc(k)}=${esc(short(x, 60))}</span>`).join(' ')
  const older = paged(t) && t.page.from > 0
  el.innerHTML = `<div class="wg logw"><div class="wbar sticky"><input type="search" placeholder="filter" value="${esc(q)}" aria-label="Filter the log" data-q>${levelsHere.length > 1 ? levelsHere.map(l => `<label class="lv"><input type="checkbox" data-lv="${esc(l)}" ${shownLevels.includes(l) ? 'checked' : ''}> ${esc(l || '(none)')}</label>`).join('') : ''}<label><input type="checkbox" data-follow ${follow ? 'checked' : ''}> follow</label><span class="muted">${rows.length === all.length ? `${all.length}` : `${rows.length} of ${all.length}`} line${all.length === 1 ? '' : 's'}${note ? ' · ' + esc(note) : ''}${paged(t) ? ` · ${t.page.total} in all` : ''}</span></div>
    ${older ? `<button type="button" class="btn small more" data-older>… ${t.page.from} earlier lines</button>` : ''}${rows.length > max ? `<div class="muted">… ${rows.length - max} earlier lines (filter to see them)</div>` : ''}
    <div class="loglines">${shown.map((r, i) => { const on = s && same(s, r); const lvl = lk ? String(r[lk] ?? '') : ''; return `<div class="lg${on ? ' sel' : ''}${dim && dim(r) ? ' dim' : ''}" data-i="${rows.length - shown.length + i}">${tk ? `<span class="tm">${esc(ft(r[tk]))}</span>` : ''}${lk ? `<span class="pill ${LEVELS[lvl.toLowerCase()] ?? ''}">${esc(lvl)}</span>` : ''}<span class="tx">${esc(String(mk ? r[mk] ?? '' : ''))}</span> ${extra(r)}</div>` }).join('')}</div></div>`
  const qi = el.querySelector('[data-q]')
  qi.addEventListener('input', () => { TYPED.set(t.id, qi.value); const keep = qi.selectionStart; redrawTile(t.id); const n = el.querySelector('[data-q]'); n.focus(); n.setSelectionRange(keep, keep) })
  qi.addEventListener('change', () => { TYPED.delete(t.id); setView(t, { q: qi.value || null }) })
  el.querySelector('.wbar').addEventListener('change', e => {
    if (e.target.dataset.follow !== undefined) { PINNED.delete(t.id); setView(t, { follow: e.target.checked === (o.follow ?? true) ? null : e.target.checked }) }
    if (e.target.dataset.lv !== undefined) { const lv = [...el.querySelectorAll('[data-lv]')].filter(x => x.checked).map(x => x.dataset.lv); setView(t, { levels: lv.length === levelsHere.length ? null : lv }) }
  })
  el.querySelector('[data-older]')?.addEventListener('click', async () => {
    const from = Math.max(0, t.page.from - 500)
    try { const got = await tileQuery(t, { from, count: t.page.from - from }); t.value = [...got.items, ...t.value]; t.page = { ...t.page, from, sent: t.value.length }; t.hash = String(t.hash).split('+')[0] + '+' + from; redrawTile(t.id) } catch (e) { toast(e.message) }
  })
  el.querySelector('.loglines').addEventListener('click', e => { const ln = e.target.closest('.lg'); if (ln) { const r = rows[+ln.dataset.i]; fire(t, 'click', r, r) } })
  if (follow && PINNED.get(t.id) !== false) requestAnimationFrame(() => { el.scrollTop = el.scrollHeight })
  if (!el.dataset.logScroll) { el.dataset.logScroll = '1'; el.addEventListener('scroll', () => { if (kindOf(S.bench.tiles[el.dataset.tile] || {}) === 'log') PINNED.set(el.dataset.tile, el.scrollTop + el.clientHeight >= el.scrollHeight - 12) }) }
}

// ================================================================================================================
// pivot: group, aggregate and cross-tabulate rows; the grouping is state
// ================================================================================================================
const PIVOTS = new Map()                     // tile id → { key, result } for tiles sent in part (the server groups them)
R.pivot = (t, el, v, o) => {
  const all = SH.rows(v)
  const vw = viewOf(t)
  const spec = { rows: vw.rows ?? o.rows ?? [], cols: vw.cols ?? o.cols ?? [], value: vw.value !== undefined ? vw.value : o.value ?? null, agg: vw.agg || o.agg || (o.value ? 'sum' : 'count') }
  const fields = SH.columns(all, 40)
  const numeric = fields.filter(k => all.slice(0, 200).some(r => SH.isNum(r[k])))
  let p, note = ''
  if (paged(t)) {
    const key = JSON.stringify([spec, linkConds(o)])
    const got = PIVOTS.get(t.id)
    if (got && got.key === key) p = got.result
    else { tileQuery(t, { pivot: spec, where: linkConds(o) }).then(r => { PIVOTS.set(t.id, { key, result: r }); redrawTile(t.id) }).catch(e => toast(e.message)); el.innerHTML = '<div class="empty working"><span class="spin" aria-hidden="true"></span>Grouping on the server…</div>'; return }
    note = `${t.page.total} rows, grouped on the server`
  } else {
    const l = linked(t, all, o); note = l.note
    p = SH.pivot(l.rows, spec)
  }
  const chips = (list, axis) => list.map(f => `<span class="chip on">${esc(f)}<button type="button" data-drop="${axis}" data-f="${esc(f)}" aria-label="Remove ${esc(f)}">×</button></span>`).join('')
  const adder = axis => `<select data-add="${axis}" aria-label="Add a field to ${axis}"><option value="">+ field</option>${fields.filter(f => !spec.rows.includes(f) && !spec.cols.includes(f)).map(f => `<option>${esc(f)}</option>`).join('')}</select>`
  const flat = p.cells.flat().filter(x => typeof x === 'number')
  const hi = Math.max(1e-9, ...flat.map(Math.abs))
  const cellStyle = x => typeof x === 'number' ? ` style="background:rgba(61,186,194,${(0.06 + 0.5 * Math.abs(x) / hi).toFixed(3)})"` : ''
  const s = sel(t.id)
  const fmtV = x => x === null || x === undefined ? '' : fmtNum(spec.agg === 'avg' ? +x.toFixed(3) : x)
  const head = `<tr>${spec.rows.map(r => `<th>${esc(r)}</th>`).join('') || '<th></th>'}${p.colKeys.map(k => `<th class="num">${esc(k.join(' / ') || spec.agg)}</th>`).join('')}${spec.cols.length ? '<th class="num">total</th>' : ''}</tr>`
  const isSel = (rk, ck) => s && s.match && Object.entries(s.match).every(([f, x]) => { const i = spec.rows.indexOf(f), j = spec.cols.indexOf(f); return i >= 0 ? String(rk[i]) === String(x) : j >= 0 ? String(ck[j]) === String(x) : true }) && Object.keys(s.match).length === spec.rows.length + spec.cols.length
  const body = p.rowKeys.slice(0, 2000).map((rk, i) => `<tr>${(rk.length ? rk : ['all']).map(k => `<th>${esc(k)}</th>`).join('')}${p.cells[i].map((x, j) => `<td class="num${isSel(rk, p.colKeys[j]) ? ' sel' : ''}" data-i="${i}" data-j="${j}"${cellStyle(x)}>${fmtV(x)}</td>`).join('')}${spec.cols.length ? `<td class="num tot" data-i="${i}" data-j="-1">${fmtV(p.rowTotals[i])}</td>` : ''}</tr>`).join('')
  const foot = spec.rows.length ? `<tr class="tot">${spec.rows.map((r, i) => `<th>${i ? '' : 'total'}</th>`).join('')}${p.colTotals.map((x, j) => `<td class="num" data-i="-1" data-j="${j}">${fmtV(x)}</td>`).join('')}${spec.cols.length ? `<td class="num">${fmtV(p.total)}</td>` : ''}</tr>` : ''
  el.innerHTML = `<div class="wg pivot"><div class="wbar"><span class="muted">rows</span>${chips(spec.rows, 'rows')}${adder('rows')}<span class="muted">columns</span>${chips(spec.cols, 'cols')}${adder('cols')}<span class="muted">value</span><select data-k="value" aria-label="Value">${['', ...numeric].map(f => `<option value="${esc(f)}"${(spec.value || '') === f ? ' selected' : ''}>${esc(f || '(rows)')}</option>`).join('')}</select><select data-k="agg" aria-label="Aggregate">${SH.AGG.map(a => `<option${a === spec.agg ? ' selected' : ''}>${a}</option>`).join('')}</select>${note ? `<span class="muted">${esc(note)}</span>` : ''}</div>
    <table class="t pv"><thead>${head}</thead><tbody>${body}${foot}</tbody></table>${p.rowKeys.length > 2000 ? `<div class="muted">… ${p.rowKeys.length - 2000} more groups</div>` : ''}</div>`
  const bar = el.querySelector('.wbar')
  bar.addEventListener('change', e => {
    const a = e.target.dataset.add, k = e.target.dataset.k
    if (a && e.target.value) setView(t, { [a]: [...spec[a], e.target.value] })
    if (k === 'value') setView(t, { value: e.target.value || null, agg: e.target.value ? (spec.agg === 'count' ? 'sum' : spec.agg) : 'count' })
    if (k === 'agg') setView(t, { agg: e.target.value })
  })
  bar.addEventListener('click', e => { const b = e.target.closest('[data-drop]'); if (b) setView(t, { [b.dataset.drop]: spec[b.dataset.drop].filter(f => f !== b.dataset.f) }) })
  el.querySelector('tbody').addEventListener('click', e => {
    const td = e.target.closest('td[data-i]'); if (!td) return
    const i = +td.dataset.i, j = +td.dataset.j, match = {}
    if (i >= 0) spec.rows.forEach((f, n) => { match[f] = p.rowKeys[i][n] })
    if (j >= 0) spec.cols.forEach((f, n) => { match[f] = p.colKeys[j][n] })
    const value = { match, value: i >= 0 && j >= 0 ? p.cells[i][j] : i >= 0 ? p.rowTotals[i] : p.colTotals[j] }
    fire(t, 'click', value, { match })
  })
}

// ================================================================================================================
// board: cards in columns; dragging a card is an action
// ================================================================================================================
R.board = (t, el, v, o) => {
  const all = SH.rows(v)
  const { rows, dim, note } = linked(t, all, o)
  const r0 = all[0] || {}
  const col = o.column || ['status', 'state', 'column', 'stage', 'lane'].find(k => k in r0) || Object.keys(r0).find(k => typeof r0[k] === 'string' && new Set(all.map(r => r[k])).size <= 8) || 'status'
  const titleK = o.label || ['title', 'name', 'label', 'text', 'summary'].find(k => k in r0 && k !== col)          // o.title is the tile's
  const idK = o.id || ('id' in r0 ? 'id' : null)
  const columns = o.columns || [...new Set(all.map(r => String(r[col] ?? '')))]
  const s = sel(t.id)
  const card = r => {
    const i = all.indexOf(r)
    const [key, kf] = keyOf(r, i, { key: idK })
    const on = (s && same(s, r)) || inSet(s, key, kf)
    const more = Object.entries(r).filter(([k]) => k !== col && k !== titleK && k !== idK).slice(0, o.fields || 3)
    return `<div class="card${on ? ' sel' : ''}${dim && dim(r) ? ' dim' : ''}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(String(titleK ? r[titleK] : key))}"><div class="ct">${esc(short(titleK ? r[titleK] : key, 80))}</div>${more.map(([k, x]) => `<div class="cf"><span class="muted">${esc(k)}</span> ${isSpark(x) ? spark(x, 60, 14) : esc(short(x, 40))}</div>`).join('')}</div>`
  }
  el.innerHTML = `<div class="wg board">${note ? `<div class="wnote">${esc(note)}</div>` : ''}<div class="cols">${columns.map(c => { const cards = rows.filter(r => String(r[col] ?? '') === c); return `<section class="bcol" data-col="${esc(c)}"><h4>${esc(c || '(none)')} <span class="muted">${cards.length}</span></h4>${cards.map(card).join('')}</section>` }).join('')}</div></div>`
  const handler = !!t.opts?.on?.move
  const movable = handler || (t.bound !== undefined && !String(t.bound).startsWith('derived.'))
  const wrap = el.querySelector('.cols')
  wrap.addEventListener('pointerdown', e => {
    const c = e.target.closest('.card'); if (!c || e.button !== 0) return
    const r = all[+c.dataset.i], start = [e.clientX, e.clientY]
    let ghost = null, over = null
    const move = ev => {
      if (!ghost && Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 6) return
      if (!movable) return
      if (!ghost) { ghost = c.cloneNode(true); ghost.classList.add('ghostcard'); document.body.appendChild(ghost); c.classList.add('dragging') }
      ghost.style.left = ev.clientX + 8 + 'px'; ghost.style.top = ev.clientY + 6 + 'px'
      const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.bcol')
      if (over && over !== target) over.classList.remove('over')
      over = target && wrap.contains(target) ? target : null
      over?.classList.add('over')
    }
    const up = ev => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up)
      if (!ghost) { const i = +c.dataset.i; const [key, kf] = keyOf(r, i, { key: idK }); choose(t, ev, r, key, kf); return }
      ghost.remove(); c.classList.remove('dragging'); over?.classList.remove('over')
      const to = over?.dataset.col
      if (to === undefined || to === String(r[col] ?? '')) return
      const i = +c.dataset.i
      const index = [...over.querySelectorAll('.card')].filter(x => x.getBoundingClientRect().top < ev.clientY).length
      if (handler) fire(t, 'move', { id: idK ? r[idK] : i, to, from: String(r[col] ?? ''), index, item: r, column: col })
      else dispatch([{ type: 'edit/set', path: `${t.bound}${t.bound ? '.' : ''}${i}.${col}`, value: to }])
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  })
  wrap.addEventListener('keydown', e => { if (e.key !== 'Enter' && e.key !== ' ') return; const c = e.target.closest('.card'); if (!c) return; e.preventDefault(); const r = all[+c.dataset.i]; fire(t, 'click', r, r) })
}

// ================================================================================================================
// gallery: small previews of anything (tiles, or rows drawn with one widget), with a detail view
// ================================================================================================================
const OPENED = new Map()                     // tile id → the index shown big
R.gallery = (t, el, v, o) => {
  const list = Array.isArray(v) ? v : []
  const tiles = list.length && list.every(x => isObj(x) && typeof x.kind === 'string' && 'value' in x)
  const { rows } = tiles ? { rows: list } : linked(t, list, o)
  const titleK = o.label || ['title', 'name', 'label', 'id'].find(k => rows[0] && k in rows[0])
  const item = (x, i) => {
    if (tiles) return { kind: x.kind, value: x.value, title: x.title || `#${i + 1}`, opts: x.opts || {}, error: x.error }
    const value = o.value ? x[o.value] : x
    return { kind: o.item || SH.auto(value), value, title: titleK ? String(x[titleK]) : `#${i + 1}`, opts: o.itemOpts || {} }
  }
  const sub = (x, i) => ({ ...x, id: `${t.id}__${i}`, bound: undefined, status: 'done', opts: x.opts })
  const open = OPENED.get(t.id)
  if (open !== undefined && rows[open]) {
    const x = item(rows[open], open)
    el.innerHTML = `<div class="wg gal1"><div class="wbar"><button type="button" class="btn small" data-back>← all ${rows.length}</button><b>${esc(x.title)}</b><span class="muted">${esc(x.kind)}</span><span class="grow"></span><button type="button" class="btn small" data-step="-1" aria-label="Previous">‹</button><button type="button" class="btn small" data-step="1" aria-label="Next">›</button></div><div class="galbig"></div></div>`
    const big = el.querySelector('.galbig')
    if (x.error) big.innerHTML = `<div class="err">${esc(x.error)}</div>`
    else try { (R[x.kind] || R.json)(sub(x, open), big, x.value, x.opts) } catch (e) { big.innerHTML = `<div class="err">${esc(e.message)}</div>` }
    el.querySelector('.wbar').addEventListener('click', e => {
      if (e.target.closest('[data-back]')) { OPENED.delete(t.id); redrawTile(t.id) }
      const st = e.target.closest('[data-step]'); if (st) { const n = (open + +st.dataset.step + rows.length) % rows.length; OPENED.set(t.id, n); fire(t, 'click', { index: n, title: item(rows[n], n).title }, { index: n, title: item(rows[n], n).title }) }
    })
    return
  }
  const s = sel(t.id)
  el.innerHTML = `<div class="wg gal" style="--gw:${o.size || 240}px">${rows.slice(0, 200).map((x, i) => { const it = item(x, i); return `<figure class="gcard${s && s.index === i ? ' sel' : ''}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(it.title)}"><div class="gmini"></div><figcaption>${esc(short(it.title, 60))} <span class="muted">${esc(it.kind)}</span></figcaption></figure>` }).join('')}${rows.length > 200 ? `<div class="muted">… ${rows.length - 200} more</div>` : ''}</div>`
  const minis = el.querySelectorAll('.gmini')
  rows.slice(0, 200).forEach((x, i) => {
    const it = item(x, i)
    if (it.error) { minis[i].innerHTML = `<div class="err">${esc(it.error)}</div>`; return }
    try { (R[it.kind] || R.json)(sub(it, i), minis[i], it.value, { ...it.opts, mini: true }) } catch (e) { minis[i].innerHTML = `<div class="err">${esc(e.message)}</div>` }
  })
  const pick = c => { const i = +c.dataset.i; OPENED.set(t.id, i); const value = { index: i, title: item(rows[i], i).title }; fire(t, 'click', value, value); redrawTile(t.id) }
  el.querySelector('.gal').addEventListener('click', e => { const c = e.target.closest('.gcard'); if (c) pick(c) })
  el.querySelector('.gal').addEventListener('keydown', e => { const c = e.target.closest('.gcard'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(c) } })
}

// ================================================================================================================
// a table the server sent in part: the rows come by page as you scroll; sorting and links are done on the server
// ================================================================================================================
const RH = 25
function pagedTable(t, el, o) {
  const top0 = el.scrollTop
  const st = S.sort[t.id]
  const where = linkConds(o)
  const key = JSON.stringify([st || null, where, t.hash])
  let P = PAGES.get(t.id)
  if (!P || P.key !== key) {
    P = { key, total: t.page.total, items: [], pending: new Set() }
    if (!st && !where.length) t.value.forEach((r, i) => { P.items[i] = r })
    else P.total = null
    PAGES.set(t.id, P)
  }
  const cols = o.columns || SH.columns(t.value, 12)
  const s = sel(t.id)
  el.innerHTML = `<table class="t virt"><thead><tr>${cols.map(c => `<th data-c="${esc(c)}" class="${st?.col === c ? 'sorted' : ''}">${esc(c)}${st?.col === c ? (st.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead><tbody></tbody></table>`
  const tbody = el.querySelector('tbody')
  const CHUNK = 250
  const load = n => {
    if (P.pending.has(n)) return
    P.pending.add(n)
    tileQuery(t, { where, sort: st || null, from: n * CHUNK, count: CHUNK }).then(got => {
      if (PAGES.get(t.id) !== P) return
      P.total = got.total
      got.items.forEach((r, i) => { P.items[n * CHUNK + i] = r })
      fill(el.scrollTop)
    }).catch(e => toast(e.message))
  }
  const fill = top => {
    if (P.total === null) { load(0); tbody.innerHTML = `<tr><td colspan="${cols.length}" class="muted">Working it out…</td></tr>`; return }
    const head = el.querySelector('thead')?.offsetHeight || 28
    const first = Math.max(0, Math.floor((top - head) / RH) - 10), last = Math.min(P.total, first + Math.ceil(el.clientHeight / RH) + 30)
    for (let n = Math.floor(first / CHUNK); n * CHUNK < last; n++) if (P.items[n * CHUNK] === undefined || P.items[Math.min(P.total - 1, n * CHUNK + CHUNK - 1)] === undefined) load(n)
    const rows = []
    for (let i = first; i < last; i++) {
      const r = P.items[i]
      if (!r) { rows.push(`<tr class="wait"><td colspan="${cols.length}" class="muted">…</td></tr>`); continue }
      const [k, kf] = keyOf(r, i, o)
      rows.push(`<tr data-i="${i}" class="${same(s, r) || inSet(s, k, kf) ? 'sel' : ''}">${cols.map(c => `<td class="${typeof r[c] === 'number' ? 'num' : /^0x/.test(r[c]) ? 'mono' : ''}">${isSpark(r[c]) ? spark(r[c]) : NAME_COLS.has(c) && isName(r[c]) ? nameTag(r[c]) : fmt(r[c])}</td>`).join('')}</tr>`)
    }
    tbody.innerHTML = `<tr class="spacer" style="height:${first * RH}px"></tr>${rows.join('')}<tr class="spacer" style="height:${Math.max(0, P.total - last) * RH}px"></tr>`
  }
  fill(top0)
  if (!el.dataset.virt) { el.dataset.virt = '1'; el.addEventListener('scroll', () => { const tt = S.bench.tiles[el.dataset.tile]; if (tt && paged(tt) && kindOf(tt) === 'table') el.__fill?.(el.scrollTop) }) }
  el.__fill = fill
  el.querySelector('thead').addEventListener('click', e => {
    const th = e.target.closest('th'); if (!th) return
    const c = th.dataset.c, cur = S.sort[t.id]
    S.sort[t.id] = cur?.col === c ? (cur.dir > 0 ? { col: c, dir: -1 } : null) : { col: c, dir: 1 }
    refresh()
  })
  tbody.addEventListener('click', e => { const tr = e.target.closest('tr[data-i]'); if (!tr) return; const r = P.items[+tr.dataset.i]; const [k, kf] = keyOf(r, +tr.dataset.i, o); choose(t, e, r, k, kf) })
}

return { kindOf, linkKey, viewsMenu, paged, pagedTable, linked, keyOf, inSet, choose, isSpark, spark }
}
