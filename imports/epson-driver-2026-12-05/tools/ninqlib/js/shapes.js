'use strict'
/* The shapes of tile values, the same in the page and on the server (bench.py runs this file too).
 *
 * A widget accepts one or more families of data; a value can be shown with any widget that accepts its family,
 * and `auto` picks the first. Every family has one small contract:
 *
 *   rows       [{ … }, …]                                     table, log, pivot, board, gallery, bars
 *   tree       { name, size?, value?, children: [ … ] }       tree, icicle, treemap, sunburst
 *   intervals  [{ start, end | size, label?, lane? }, …]      ranges, timeline
 *   messages   [{ from, to, at, label? }, …]                  sequence
 *   edges      [{ from, to, value? }, …] or { nodes, edges }  graph, sankey, matrix
 *   matrix     { rows, cols, values } or [{ row, col, value }] matrix, heat
 *   series     [n, …], [{ x, y, series? }, …], { series: { name: [[x, y], …] } }      plot
 *   pixels     [[n, …], …] or { width, data | hex }           pixels
 *   pair       { before, after } or { a, b }                  structdiff
 *   object     { … }                                          inspector, json
 *
 * Selections (selection.<tile>): a point is the item clicked; a range is { from, to, field }; a set is { set: [keys], field };
 * a match is { match: { field: value, … } }. condOf() turns any of them into a filter on rows of another tile.
 */
;(function (global) {
  const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x)
  const own = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k)
  const first = (o, names) => names.find(k => own(o, k))

  // a number from a number, '0x1f', '12.5', or an ISO date (milliseconds)
  function num(x) {
    if (typeof x === 'number') return x
    if (typeof x === 'bigint') return Number(x)
    if (typeof x === 'boolean') return x ? 1 : 0
    if (typeof x !== 'string' || !x.trim()) return NaN
    if (/^-?0x[0-9a-f]+$/i.test(x)) return x.startsWith('-') ? -parseInt(x.slice(1), 16) : parseInt(x, 16)
    if (/^-?\d+(\.\d+)?(e-?\d+)?$/i.test(x)) return Number(x)
    if (/^\d{4}-\d\d-\d\d([T ][\d:.]+(Z|[+-]\d\d:?\d\d)?)?$/.test(x)) return Date.parse(x)
    return NaN
  }
  const isNum = x => !Number.isNaN(num(x))
  const isHex = x => typeof x === 'string' && /^-?0x[0-9a-f]+$/i.test(x)
  const isDate = x => typeof x === 'string' && /^\d{4}-\d\d-\d\d/.test(x)

  const F = {
    start: ['start', 'begin', 'from', 'at', 'offset', 'address', 'addr', 'lo', 't0', 'time', 'ts'],
    end: ['end', 'stop', 'to', 'hi', 't1'],
    size: ['size', 'length', 'len', 'duration', 'dur'],
    label: ['label', 'name', 'title', 'text', 'id', 'key'],
    lane: ['lane', 'group', 'track', 'thread', 'section', 'kind', 'type', 'who'],
    weight: ['value', 'weight', 'count', 'bytes', 'size', 'n'],
    time: ['time', 'ts', 'at', 't', 'when', 'seq'],
    level: ['level', 'severity', 'lvl'],
    message: ['message', 'msg', 'text', 'line'],
    children: ['children', 'kids', 'items'],
  }

  // --- families -----------------------------------------------------------------------------------------------
  function rowsOf(v) { return Array.isArray(v) && v.length > 0 && v.slice(0, 50).every(isObj) }
  function intervalFields(r, opts = {}) {
    const start = opts.start || first(r, F.start.filter(k => isNum(r[k])))
    if (!start || !isNum(r[start])) return null
    const end = opts.end || first(r, F.end.filter(k => k !== start && isNum(r[k])))
    // a start in time takes a duration, not a size in bytes (time + len is not an interval)
    const timeish = isDate(r[start]) || ['time', 'ts', 't0', 'at', 'when'].includes(start)
    const size = opts.size || (!end ? first(r, (timeish ? ['duration', 'dur'] : F.size).filter(k => isNum(r[k]))) : null)
    if (!end && !size && !opts.points) return null
    return { start, end: end || null, size: size || null }
  }
  function familiesOf(v) {
    const out = []
    if (v === null || v === undefined) return ['empty']
    if (typeof v === 'string') return ['text']
    if (typeof v !== 'object') return ['scalar']
    if (Array.isArray(v)) {
      if (!v.length) return ['rows']
      const s = v.slice(0, 50)
      if (s.every(Array.isArray)) {
        if (s.every(r => r.every(x => typeof x === 'number'))) return s.length >= 8 && s[0].length >= 8 ? ['pixels', 'matrix'] : ['matrix', 'pixels']
        return ['paths']
      }
      if (s.every(x => typeof x === 'number')) return ['series', 'pixels']
      if (!s.every(isObj)) return ['rows']
      const r = s[0]
      if (own(r, 'address') && own(r, 'text')) return ['listing', 'rows']
      if (own(r, 'from') && own(r, 'to') && first(r, ['at', 'time', 'ts', 't', 'seq']) && !isNum(r.from)) out.push('messages')
      if (own(r, 'row') && own(r, 'col')) out.push('matrix')
      if (own(r, 'from') && own(r, 'to') && !isNum(r.from)) out.push('edges')
      if (s.every(x => isNum(x.y)) && !own(r, 'from')) out.push('series')
      if (s.every(x => intervalFields(x))) out.push('intervals')
      if (first(r, F.level) || (first(r, F.time) && first(r, F.message))) out.push('log')
      out.push('rows')
      return out
    }
    if (own(v, 'answer') && own(v, 'basis')) return ['verdict']
    if (own(v, 'nodes') && own(v, 'edges')) return ['edges']
    if (own(v, 'hex') && !own(v, 'width')) return ['bytes']
    if (own(v, 'diff')) return ['textdiff']
    if (own(v, 'steps') && (own(v, 'claim') || own(v, 'text'))) return ['notebook']
    if (own(v, 'types') && Array.isArray(v.types)) return ['docs']
    if (own(v, 'rows') && own(v, 'cols') && own(v, 'values')) return ['matrix']
    if (own(v, 'width') && (own(v, 'data') || own(v, 'pixels') || own(v, 'hex'))) return ['pixels']
    if (own(v, 'series') && isObj(v.series)) return ['series']
    const keys = Object.keys(v)
    const pairKeys = own(v, 'before') && own(v, 'after') ? ['before', 'after'] : own(v, 'a') && own(v, 'b') ? ['a', 'b'] : null
    if (pairKeys && keys.length <= 4 && pairKeys.every(k => v[k] !== null && typeof v[k] === 'object')) return ['pair', 'object']
    if (Array.isArray(v[first(v, F.children)]) && (first(v, ['name', 'label', 'id', 'path']))) return ['tree', 'object']
    return ['object', 'tree']
  }

  // the widgets that accept a family, the first is what `auto` picks
  const WIDGETS = {
    rows: ['table', 'log', 'pivot', 'board', 'gallery', 'bars', 'json'],
    listing: ['listing', 'table'],
    tree: ['tree', 'icicle', 'treemap', 'sunburst', 'json'],
    intervals: ['ranges', 'timeline', 'table'],
    messages: ['sequence', 'table'],
    edges: ['graph', 'sankey', 'matrix', 'table'],
    matrix: ['matrix', 'heat', 'pixels', 'table'],
    series: ['plot', 'table'],
    pixels: ['pixels', 'matrix'],
    pair: ['structdiff', 'json'],
    object: ['json', 'inspector', 'tree'],
    log: ['log', 'table'],
    paths: ['graph'],
    text: ['markdown', 'code', 'badge'],
    verdict: ['badge'],
    bytes: ['hex'],
    textdiff: ['diff'],
    notebook: ['notebook'],
    docs: ['docs', 'json'],
    scalar: ['badge', 'json'],
    empty: ['json'],
  }
  // the kind auto picks: what bench.py did before families, then the family's first widget
  function auto(v) {
    if (typeof v === 'string') return v.includes('\n') || v.length > 80 ? 'markdown' : 'badge'
    const fam = familiesOf(v)
    if (fam[0] === 'log' || (fam.includes('log') && !fam.includes('intervals') && !fam.includes('series'))) return 'log'
    if (fam[0] === 'edges' && Array.isArray(v)) return 'table'          // rows with from/to stay a table unless asked
    if (fam[0] === 'object') return 'json'
    return (WIDGETS[fam[0]] || ['json'])[0]
  }
  function widgetsFor(v) {
    const out = []
    for (const f of familiesOf(v)) for (const w of WIDGETS[f] || []) if (!out.includes(w)) out.push(w)
    return out
  }

  // --- normalizers ----------------------------------------------------------------------------------------------
  function rows(v) {
    let r = Array.isArray(v) ? v : isObj(v) ? Object.entries(v).map(([key, value]) => ({ key, value })) : v === undefined || v === null ? [] : [{ value: v }]
    return r.map(x => isObj(x) ? x : { value: x })
  }
  function columns(list, most = 12) { return [...new Set(list.slice(0, 80).flatMap(r => isObj(r) ? Object.keys(r) : []))].slice(0, most) }

  // columns that hold positions (offsets, addresses): numbers in them are shown in hex
  const POSITION_COLS = new Set(['at', 'offset', 'address', 'addr', 'start', 'end', 'from', 'to', 'entry', 'base', 'pc', 'pos'])
  const showsHex = (col, x, opts = {}) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && ((opts.show && opts.show[col] === 'hex') || (POSITION_COLS.has(col) && !(opts.show && opts.show[col] === 'dec')))
  // [{ start, end, label, lane, raw, i, hex }]: hex says the axis is addresses
  function intervals(v, opts = {}) {
    const list = rows(v)
    const out = [], points = []
    let hex = false, date = false
    list.forEach((r, i) => {
      const f = intervalFields(r, { ...opts, points: true })
      if (!f) return
      const s = num(r[f.start])
      if (isHex(r[f.start])) hex = true
      if (isDate(r[f.start])) date = true
      const e = f.end ? num(r[f.end]) : f.size ? s + num(r[f.size]) : NaN
      const label = opts.label ? r[opts.label] : r[first(r, F.label.filter(k => k !== f.start && k !== f.end))]
      const lane = opts.lane ? r[opts.lane] : r[first(r, F.lane.filter(k => typeof r[k] === 'string' && k !== f.start && k !== f.end))]
      const item = { start: s, end: Number.isNaN(e) ? null : e, label: label === undefined ? '' : String(label), lane: lane === undefined || lane === null ? '' : String(lane), raw: r, i, field: f.start }
      if (item.end === null) points.push(item); else out.push(item)
    })
    // byte positions: whole numbers, 0 or more, in a column named like a position (at, offset, address, start…)
    const all = [...out, ...points]
    const positional = all.length > 0 && all.every(x => POSITION_COLS.has(x.field) && Number.isInteger(x.start) && x.start >= 0)
    return { spans: out, points, hex, date, positional }
  }

  function edges(v, opts = {}) {
    if (isObj(v) && Array.isArray(v.edges)) v = v.edges
    return rows(v).filter(r => own(r, opts.from || 'from') && own(r, opts.to || 'to')).map((r, i) => {
      const wk = opts.value || first(r, F.weight.filter(k => isNum(r[k])))
      return { from: String(r[opts.from || 'from']), to: String(r[opts.to || 'to']), value: wk ? num(r[wk]) : 1, label: r.label ?? r.kind ?? '', raw: r, i }
    })
  }

  function messages(v, opts = {}) {
    const list = edges(v, opts)
    return list.map(e => {
      const tk = opts.at || first(e.raw, F.time)
      return { ...e, at: tk ? num(e.raw[tk]) : e.i, label: String(e.raw[opts.label || 'label'] ?? e.raw.text ?? e.raw.msg ?? e.raw.kind ?? '') }
    }).sort((a, b) => (a.at - b.at) || (a.i - b.i))
  }

  // { rows: [names], cols: [names], values: [[n]] }
  function matrix(v, opts = {}) {
    if (isObj(v) && Array.isArray(v.rows) && Array.isArray(v.cols) && Array.isArray(v.values)) return { rows: v.rows.map(String), cols: v.cols.map(String), values: v.values.map(r => r.map(x => (x === null || x === undefined ? null : num(x)))) }
    if (Array.isArray(v) && v.length && v.every(Array.isArray)) return { rows: v.map((r, i) => String(i)), cols: (v[0] || []).map((c, j) => String(j)), values: v.map(r => r.map(x => num(x))) }
    const list = rows(v)
    let rk = opts.rows || 'row', ck = opts.cols || 'col', vk = opts.value
    if (list.length && !own(list[0], rk) && own(list[0], 'from') && own(list[0], 'to')) { rk = 'from'; ck = 'to' }
    if (list.length && own(list[0], rk) && own(list[0], ck)) {
      vk = vk || first(list[0], F.weight.filter(k => isNum(list[0][k])))
      const R = [...new Set(list.map(r => String(r[rk])))], C = [...new Set(list.map(r => String(r[ck])))]
      const ri = new Map(R.map((x, i) => [x, i])), ci = new Map(C.map((x, i) => [x, i]))
      const values = R.map(() => C.map(() => null))
      for (const r of list) { const i = ri.get(String(r[rk])), j = ci.get(String(r[ck])); values[i][j] = (values[i][j] || 0) + (vk ? num(r[vk]) || 0 : 1) }
      return { rows: R, cols: C, values }
    }
    // wide rows: a label column and numeric columns
    const label = opts.label || (list[0] && Object.keys(list[0]).find(k => typeof list[0][k] === 'string')) || null
    const cols = opts.columns || columns(list, 64).filter(k => k !== label && list.some(r => isNum(r[k])))
    return { rows: list.map((r, i) => String(label ? r[label] : i)), cols, values: list.map(r => cols.map(c => (r[c] === undefined || r[c] === null ? null : num(r[c])))) }
  }

  // [{ name, points: [[x, y, raw, i]] }]
  function series(v, opts = {}) {
    if (isObj(v) && isObj(v.series)) {
      return Object.entries(v.series).map(([name, pts]) => ({ name, points: (pts || []).map((p, i) => Array.isArray(p) ? [num(p[0]), num(p[1]), p, i] : isObj(p) ? [num(p.x ?? i), num(p.y), p, i] : [i, num(p), p, i]) }))
    }
    if (Array.isArray(v) && v.every(x => typeof x === 'number')) return [{ name: opts.y || 'value', points: v.map((y, i) => [i, y, y, i]) }]
    const list = rows(v)
    const xk = opts.x || (list.length && own(list[0], 'x') ? 'x' : null)
    let ys = opts.y ? (Array.isArray(opts.y) ? opts.y : [opts.y]) : list.length && own(list[0], 'y') ? ['y'] : columns(list, 64).filter(k => k !== xk && list.some(r => typeof r[k] === 'number'))
    if (opts.series) {
      const by = new Map()
      list.forEach((r, i) => {
        const k = String(r[opts.series])
        if (!by.has(k)) by.set(k, [])
        by.get(k).push([xk ? num(r[xk]) : i, num(r[ys[0]]), r, i])
      })
      return [...by.entries()].map(([name, points]) => ({ name, points }))
    }
    return ys.map(y => ({ name: y, points: list.map((r, i) => [xk ? num(r[xk]) : i, num(r[y]), r, i]) }))
  }

  // { width, height, data: [n], channels }
  function pixels(v, opts = {}) {
    let data, width = opts.width
    if (Array.isArray(v) && v.length && v.every(Array.isArray)) { width = width || v[0].length; data = v.flat().map(num) }
    else if (isObj(v) && (v.hex !== undefined || v.data !== undefined || v.pixels !== undefined)) {
      width = width || v.width
      if (typeof v.hex === 'string') { data = []; for (let i = 0; i + 1 < v.hex.length; i += 2) data.push(parseInt(v.hex.slice(i, i + 2), 16)) }
      else data = (v.data || v.pixels).map(num)
    }
    else if (typeof v === 'string' && /^[0-9a-f]*$/i.test(v)) { data = []; for (let i = 0; i + 1 < v.length; i += 2) data.push(parseInt(v.slice(i, i + 2), 16)) }
    else if (Array.isArray(v)) data = v.map(num)
    else data = []
    const offset = opts.offset || 0
    if (offset) data = data.slice(offset)
    width = Math.max(1, Math.floor(width || Math.ceil(Math.sqrt(data.length)) || 1))
    return { width, data }
  }

  // tree: { name, size, value, children, raw, path }; plain objects become trees of their keys
  function tree(v, opts = {}, name = 'root', path = '') {
    if (Array.isArray(v)) {
      const children = v.slice(0, 5000).map((x, i) => tree(x, opts, isObj(x) && (x.name ?? x.label ?? x.id) !== undefined ? String(x.name ?? x.label ?? x.id) : `[${i}]`, path ? `${path}[${i}]` : `[${i}]`))
      return { name, children, size: children.reduce((a, c) => a + c.size, 0), path, raw: v }
    }
    if (!isObj(v)) return { name, value: v, size: typeof v === 'number' && opts.sizeFromValue ? Math.max(0, v) : 1, path, raw: v }
    const ck = opts.children || first(v, F.children)
    if (ck && Array.isArray(v[ck])) {
      const nm = v.name ?? v.label ?? v.id ?? name
      const p = v.path ?? path
      const children = v[ck].map((c, i) => tree(c, opts, isObj(c) ? String(c.name ?? c.label ?? c.id ?? `[${i}]`) : `[${i}]`, isObj(c) && c.path ? c.path : `${p}${p ? '.' : ''}${isObj(c) && (c.name ?? c.label ?? c.id) !== undefined ? c.name ?? c.label ?? c.id : `[${i}]`}`))
      const sk = opts.size || (isNum(v.size) ? 'size' : null)
      const own_ = sk ? num(v[sk]) : own(v, 'start') && own(v, 'end') ? num(v.end) - num(v.start) : NaN
      const sum = children.reduce((a, c) => a + c.size, 0)
      return { name: String(nm), size: Number.isNaN(own_) ? Math.max(sum, 1) : Math.max(own_, sum), value: v.value, children, path: p, raw: v, more: v.__more || 0 }
    }
    if (own(v, 'name') || own(v, 'label')) {
      // a leaf's size: the field named by opts.size, its size, its extent (start to end), its value when a number, or 1
      const s = opts.size ? num(v[opts.size]) : isNum(v.size) ? num(v.size) : own(v, 'start') && own(v, 'end') ? num(v.end) - num(v.start) : isNum(v.value) ? num(v.value) : 1
      return { name: String(v.name ?? v.label), size: Number.isNaN(s) ? 1 : Math.max(0, s), value: v.value, path: v.path ?? path, raw: v }
    }
    const children = Object.entries(v).slice(0, 5000).map(([k, x]) => tree(x, opts, k, path ? `${path}.${k}` : k))
    return { name, children, size: children.reduce((a, c) => a + c.size, 0) || 1, path, raw: v }
  }

  // --- linking: a selection of one tile as a filter on the rows of another -------------------------------------
  function condOf(sel, field) {
    if (sel === null || sel === undefined) return null
    if (isObj(sel) && isObj(sel.match)) return { match: sel.match }
    if (isObj(sel) && Array.isArray(sel.set)) return { field: field || sel.field, in: sel.set }
    if (isObj(sel) && own(sel, 'from') && own(sel, 'to') && (field || sel.field)) {
      // a brush over intervals carries their end (or size) field: rows of the same shape are kept when they overlap it
      const same = !field || field === sel.field
      return { field: field || sel.field, from: num(sel.from), to: num(sel.to), y: sel.y, yField: sel.yField, ...(same && sel.endField ? { endField: sel.endField } : {}), ...(same && sel.sizeField ? { sizeField: sel.sizeField } : {}) }
    }
    if (isObj(sel) && field && own(sel, field)) return { field, eq: sel[field] }
    if (isObj(sel) && own(sel, 'row') && own(sel, 'col') && field) return { field, eq: sel.row }
    if (!isObj(sel) && field) return { field, eq: sel }
    if (isObj(sel) && !field) { const k = first(sel, ['id', 'name', 'key', 'path', 'address', 'label']); if (k) return { field: k, eq: sel[k] } }
    return null
  }
  function test(r, c) {
    if (!c) return true
    if (c.match) return Object.entries(c.match).every(([k, x]) => String(r[k]) === String(x))
    if (c.text !== undefined) { const q = String(c.text).toLowerCase(); return !q || JSON.stringify(r).toLowerCase().includes(q) }
    const v = r[c.field]
    if (c.in) return c.in.some(x => String(x) === String(v))
    if (c.from !== undefined) {
      const n = num(v), lo = Math.min(c.from, c.to), hi = Math.max(c.from, c.to)
      if (Number.isNaN(n)) return false
      const e = c.endField && own(r, c.endField) ? num(r[c.endField]) : c.sizeField && own(r, c.sizeField) ? n + num(r[c.sizeField]) : NaN
      if (!Number.isNaN(e)) return n < hi && Math.max(e, n) > lo || (n >= lo && n <= hi)
      if (n < lo || n > hi) return false
      if (c.y && c.yField) { const m = num(r[c.yField]); if (Number.isNaN(m) || m < Math.min(...c.y) || m > Math.max(...c.y)) return false }
      return true
    }
    if (c.eq !== undefined) return isNum(c.eq) && isNum(v) ? num(c.eq) === num(v) : String(c.eq) === String(v)
    if (c.levels) return c.levels.includes(String(r[c.field] ?? ''))
    return true
  }
  const cmp = (x, y) => {
    const a = num(x), b = num(y)
    if (!Number.isNaN(a) && !Number.isNaN(b)) return a - b
    return String(x ?? '').localeCompare(String(y ?? ''))
  }
  // query(rows, { where: [cond], sort: { col, dir }, from, count }) → { items, total, index }
  function query(list, q = {}) {
    let idx = list.map((r, i) => i)
    for (const c of q.where || []) if (c) idx = idx.filter(i => test(list[i], c))
    if (q.sort && q.sort.col) idx.sort((a, b) => cmp(list[a][q.sort.col], list[b][q.sort.col]) * (q.sort.dir < 0 ? -1 : 1) || a - b)
    const total = idx.length
    const from = q.from || 0, count = q.count === undefined ? total : q.count
    const page = idx.slice(from, from + count)
    return { items: page.map(i => list[i]), index: page, total, from }
  }

  // pivot(rows, { rows: [field], cols: [field], value, agg }) → { rowKeys, colKeys, cells, rowTotals, colTotals, total }
  const AGG = ['count', 'sum', 'avg', 'min', 'max', 'distinct']
  function pivot(list, spec = {}) {
    const rk = spec.rows || [], ck = spec.cols || [], agg = AGG.includes(spec.agg) ? spec.agg : spec.value ? 'sum' : 'count', vk = spec.value
    const key = (r, ks) => ks.map(k => r[k] === undefined || r[k] === null ? '∅' : String(r[k]))
    const acc = () => ({ n: 0, s: 0, lo: Infinity, hi: -Infinity, d: new Set() })
    const add = (a, r) => { a.n++; const x = vk ? num(r[vk]) : 1; if (!Number.isNaN(x)) { a.s += x; a.lo = Math.min(a.lo, x); a.hi = Math.max(a.hi, x) } if (vk) a.d.add(String(r[vk])) }
    const out = a => !a ? null : agg === 'count' ? a.n : agg === 'sum' ? a.s : agg === 'avg' ? (a.n ? a.s / a.n : null) : agg === 'min' ? (a.n ? a.lo : null) : agg === 'max' ? (a.n ? a.hi : null) : a.d.size
    const cells = new Map(), rows_ = new Map(), cols_ = new Map(), all = acc()
    for (const r of list) {
      const a = key(r, rk), b = key(r, ck), ka = JSON.stringify(a), kb = JSON.stringify(b)
      if (!rows_.has(ka)) rows_.set(ka, { key: a, acc: acc() })
      if (!cols_.has(kb)) cols_.set(kb, { key: b, acc: acc() })
      const kc = ka + '\u0000' + kb
      if (!cells.has(kc)) cells.set(kc, acc())
      add(cells.get(kc), r); add(rows_.get(ka).acc, r); add(cols_.get(kb).acc, r); add(all, r)
    }
    const sortKeys = m => [...m.values()].sort((x, y) => { for (let i = 0; i < x.key.length; i++) { const c = cmp(x.key[i], y.key[i]); if (c) return c } return 0 })
    const R = sortKeys(rows_), C = sortKeys(cols_)
    return {
      rows: rk, cols: ck, value: vk || null, agg,
      rowKeys: R.map(x => x.key), colKeys: C.map(x => x.key),
      cells: R.map(x => C.map(y => out(cells.get(JSON.stringify(x.key) + '\u0000' + JSON.stringify(y.key))))),
      rowTotals: R.map(x => out(x.acc)), colTotals: C.map(y => out(y.acc)), total: out(all),
    }
  }

  // an overview of intervals for a minimap: buckets of the extent, each with how many intervals touch it
  function overview(v, opts = {}, buckets = 400) {
    const { spans, points, hex, positional } = intervals(v, opts)
    const all = [...spans, ...points.map(p => ({ ...p, end: p.start }))]
    if (!all.length) return { lo: 0, hi: 1, counts: [], hex, positional }
    let lo = Infinity, hi = -Infinity
    for (const s of all) { lo = Math.min(lo, s.start); hi = Math.max(hi, s.end) }
    if (hi <= lo) hi = lo + 1
    const counts = new Array(buckets).fill(0), w = (hi - lo) / buckets
    for (const s of all) {
      const a = Math.max(0, Math.floor((s.start - lo) / w)), b = Math.min(buckets - 1, Math.floor((Math.max(s.end - 1e-9, s.start) - lo) / w))
      for (let i = a; i <= b; i++) counts[i]++
    }
    return { lo, hi, counts, hex, positional, total: all.length }
  }
  // the intervals that touch [from, to), at most limit of them (the longest first when there are more)
  function windowOf(v, opts = {}, from = -Infinity, to = Infinity, limit = 4000) {
    const list = rows(v)
    const { spans, points } = intervals(list, opts)
    let hit = [...spans.filter(s => s.end > from && s.start < to), ...points.filter(p => p.start >= from && p.start < to)]
    const total = hit.length
    if (hit.length > limit) hit = hit.sort((a, b) => (b.end ?? b.start) - b.start - ((a.end ?? a.start) - a.start)).slice(0, limit).sort((a, b) => a.i - b.i)
    return { items: hit.map(s => list[s.i]), total }
  }

  // what the server answers for a tile sent in part: a page of rows (filtered, sorted), a window of intervals, a pivot
  function serve(v, q = {}) {
    if (q.window) return windowOf(v, q.opts || {}, q.window.from ?? -Infinity, q.window.to ?? Infinity, q.window.limit || 4000)
    if (q.overview) return overview(v, q.opts || {})
    const list = Array.isArray(v) ? v : rows(v)
    if (q.pivot) return pivot(query(list, { where: q.where }).items, q.pivot)
    const out = query(list, q)
    return { items: out.items, total: out.total, from: out.from }
  }

  // a value at a path such as 'children.3.children' (for the pages of a tree)
  function at(v, path) {
    if (!path) return v
    for (const k of String(path).split('.')) { if (v === null || v === undefined) return undefined; v = v[k] }
    return v
  }

  const shapes = { num, isNum, isHex, showsHex, POSITION_COLS, intervalFields, families: familiesOf, auto, widgetsFor, WIDGETS, AGG, rows, columns, intervals, edges, messages, matrix, series, pixels, tree, condOf, test, query, pivot, overview, window: windowOf, serve, at, cmp, F }
  global.NinqShapes = shapes

  // for Python: one call with JSON in and out; big values are kept by key so pages of them don't cross again
  const kept = new Map()
  global.__ninq_shapes = {
    call: (name, args) => JSON.stringify(shapes[name](...JSON.parse(args)) ?? null),
    keep: (key, json) => { kept.set(key, JSON.parse(json)); while (kept.size > 16) kept.delete(kept.keys().next().value); return true },
    has: key => kept.has(key),
    on: (key, name, args) => { const a = JSON.parse(args); a[0] = at(kept.get(key), a[0]); return JSON.stringify(shapes[name](...a) ?? null) },
  }
})(globalThis)
