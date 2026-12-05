'use strict'
/* ninq's UI words: widgets, benches, the bench's store, and the workspace a bench lives in.
 *
 *   node.as(ui.listing())            a widget: a view of a node (the node doesn't change)
 *   ui.table().of(rows)              the same, for plain values
 *   ui.bench(title, { a, b })        the tiles of a bench, by id
 *   ui.bench(title, s => ({ … }))    … built from the bench's state s: what the function reads, the bench watches
 *     .state({ … })                  written by the bench whenever the state changes
 *
 * The store (the same reducers run in the browser and on the server; see store.js):
 *   ui.nav.goto({ fn, address })     actions on the bench's cursor: goto, back, forward
 *   ui.slice(name, { initial, reducers, keys, persist })   a slice of state of your own; returns its action creators
 *   ui.bind('nav.address')           in a widget's options: a value read when the widget is drawn (no re-run)
 *   ui.table().of(ui.bind('marks'))  a tile whose data is a part of the state, drawn by the page
 *   ui.listing({ sync: true })       follow the cursor and move it: marks, scrolls, and clicks go to nav
 *   ui.cursor('left', { fn })        a cursor of its own, starting at fn; ui.listing({ sync: 'left' }) follows it
 *   ui.listing({ color: 'amber' })   a tile's color; ui.bench(title, tiles, { look: { palette, tint, by, names } })
 *   ui.listing({ on: { click: e => ui.nav.goto({ address: e.address }) } })   events → actions (recorded once)
 *   ui.keys({ 'Alt+ArrowLeft': s => ui.nav.back() })        keys → actions
 *   ui.effect('nav/goto', (action, s) => action)           on the server, before the reducers: may use queries
 *   ui.selected('a', fallback)       what is selected in tile a  (= s.selection.a)
 *
 * In a bench's eval() (the agent's tool, and the console) there is also:
 *   dispatch(action), workspace.*, workspaces.*, apply(change)
 */
;(function (global) {
  const N = global.__ninq_internals
  delete global.__ninq_internals
  const { ask, planOf, kinds, BinqError, isLazy, make, raw } = N
  const tools = global.__ninq_tools

  const KINDS = ['listing', 'table', 'graph', 'path', 'hex', 'struct', 'diff', 'ribbon', 'heat', 'bars', 'markdown', 'json', 'notebook',
    'tray', 'badge', 'code', 'tree', 'docs', 'auto',
    // general purpose: what they show is up to you; each takes one shape of data (see shapes.js)
    'icicle', 'treemap', 'sunburst', 'ranges', 'timeline', 'sequence', 'plot', 'matrix', 'sankey', 'inspector', 'structdiff',
    'pixels', 'log', 'pivot', 'board', 'gallery']
  // click: a point; brush: a range or a set (drag, shift/ctrl-click); change: an edit (inspector); move: a card to another column (board)
  const EVENTS = ['click', 'dblclick', 'call', 'brush', 'change', 'move']
  const BUILTIN = ['layout', 'closed', 'selection', 'params', 'nav', 'look', 'running', 'files', 'derived', 'tiles', 'views']
  // options with a fixed set of values: a wrong one is caught when the script runs, not when the page draws
  const CHOICES = {
    plot: { mark: ['line', 'scatter', 'area', 'histogram', 'bar', 'step'], xscale: ['linear', 'log'], yscale: ['linear', 'log'] },
    pixels: { palette: ['gray', 'heat', 'viridis', 'bits', 'rgb', 'rgba', 'rgb565', 'diverging', 'categories'] },
    pivot: { agg: ['count', 'sum', 'avg', 'min', 'max', 'distinct'] },
    matrix: { order: ['none', 'name', 'sum', 'cluster'] },
    ranges: { axis: ['auto', 'hex', 'number', 'time'] },
    timeline: { axis: ['auto', 'hex', 'number', 'time'] },
  }
  // options that name other tiles: filter and highlight link a tile to another's selection
  function checkLink(v, where) {
    if (v === undefined) return
    if (typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(v)) return
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.tile === 'string' && Object.keys(v).every(k => ['tile', 'field'].includes(k))) return
    throw new BinqError(`${where}: a link is the id of a tile, or { tile, field }.`, "For example: ui.table({ filter: 'plot' }) keeps the rows inside the plot's brush; { tile: 'plot', field: 'size' } says which column to compare.")
  }
  // colors are the slots of a palette (each palette draws them its own way), a #rrggbb, or 'none'
  const SLOTS = ['teal', 'blue', 'violet', 'pink', 'amber', 'green', 'orange', 'slate']
  const LOOK = { palette: ['bench', 'muted', 'okabe'], tint: ['edge', 'header', 'body'], by: ['auto', 'cursor', 'kind', 'function', 'none'] }
  const isColor = c => SLOTS.includes(c) || c === 'none' || (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))
  function checkColor(c, where) {
    if (!isColor(c)) throw new BinqError(`${where}: ${JSON.stringify(c)} is not a color.`, `Colors: ${SLOTS.join(', ')}, 'none', or '#rrggbb'.`)
  }
  function checkLook(look, where) {
    if (look === null || typeof look !== 'object' || Array.isArray(look)) throw new BinqError(`${where}: look is an object: { palette, tint, by, names, colors }.`)
    for (const [k, v] of Object.entries(look)) {
      if (LOOK[k]) { if (!LOOK[k].includes(v)) throw new BinqError(`${where}: look.${k} is one of ${LOOK[k].join(', ')}, not ${JSON.stringify(v)}.`) }
      else if (k === 'names') { if (typeof v !== 'boolean') throw new BinqError(`${where}: look.names is true or false (color function names the same in every tile).`) }
      else if (k === 'colors') { if (!v || typeof v !== 'object') throw new BinqError(`${where}: look.colors is { tileId: color }.`); for (const [id, c] of Object.entries(v)) checkColor(c, `${where}: look.colors.${id}`) }
      else throw new BinqError(`${where}: look has no '${k}'.`, 'It has palette, tint, by, names and colors.')
    }
  }
  const NAME = /^[A-Za-z_$][\w$]*$/

  // plain markers only: a node answers every property, so ask isLazy first
  const is = (x, mark) => x !== null && typeof x === 'object' && !isLazy(x) && x[mark] === true

  function dataOnly(x, where, depth = 0) {
    if (typeof x === 'function') throw new BinqError(`${where}: options are data, not functions.`,
      'Widgets draw in the browser. Describe what to draw (columns, tones, marks), or work it out in the query. Event handlers go in { on: { click: e => … } }.')
    if (depth > 8 || x === null || typeof x !== 'object') return
    if (isLazy(x)) throw new BinqError(`${where}: options are data, not nodes.`, 'Put the node in the query, or .run() it first.')
    for (const k of Object.keys(x)) dataOnly(x[k], where, depth + 1)
  }

  // --- docs: text, or { summary, details, see, units, example }, for any word of the bench ------------------------
  function docData(x, where) {
    if (x === undefined || x === null) return null
    if (typeof x === 'string') return { summary: x }
    if (typeof x === 'object' && !Array.isArray(x) && !isLazy(x)) {
      const extra = Object.keys(x).filter(k => !['summary', 'details', 'see', 'units', 'example', 'spec', 'values', 'note'].includes(k))
      if (extra.length) throw new BinqError(`${where}: a doc has summary, details, see, units, example, spec, values and note; not ${extra.join(', ')}.`)
      dataOnly(x, where)
      return { ...x }
    }
    throw new BinqError(`${where}: a doc is text, or { summary, details, see, units, example }.`)
  }
  const docTo = (what, name, x, where) => { const d = docData(x, where); if (d) ask({ do: 'ui_doc', what, name, doc: d }); return d }

  // --- action templates: a handler is called once, now, on stand-ins for the event and the state ---------------
  function standIn(mark, path) {
    return new Proxy({}, {
      get(t, k) {
        if (k === 'toJSON') return () => ({ [mark]: path })
        if (typeof k === 'symbol') return undefined
        return standIn(mark, path ? `${path}.${k}` : String(k))
      },
    })
  }
  function template(h, where, keys = false) {
    if (typeof h === 'string') {
      if (!/^[A-Za-z_$][\w$]*\/[A-Za-z_$][\w$]*$/.test(h)) throw new BinqError(`${where}: '${h}' is not an action type ('slice/reducer').`)
      return [{ type: h, __merge: { __ev: '' } }]
    }
    if (typeof h !== 'function') throw new BinqError(`${where}: a handler is a function that returns an action, or an action type such as 'nav/goto'.`)
    let out
    try {
      out = keys ? h(standIn('__state', '')) : h(standIn('__ev', ''), standIn('__state', ''))
      out = out === undefined || out === null ? [] : JSON.parse(JSON.stringify(out))
    } catch (e) {
      throw new BinqError(`${where}: the handler failed when it was recorded: ${e.message}`,
        'Handlers are recorded once: they may read the event (e.address, e.row.name…) and the state (s.nav.fn…), and return actions built from them. Do the rest in a reducer or an effect.')
    }
    const list = Array.isArray(out) ? out : [out]
    for (const a of list) {
      if (!a || typeof a !== 'object' || typeof a.type !== 'string')
        throw new BinqError(`${where}: the handler must return an action: an object with a type, such as ui.nav.goto({ address: e.address }).`)
    }
    return list
  }

  function spec(kind, opts = {}) {
    if (opts === null || typeof opts !== 'object' || Array.isArray(opts))
      throw new BinqError(`ui.${kind}() takes its options as an object.`, `For example: ui.${kind}({ title: 'Reads' })`)
    opts = { ...opts }
    if (opts.on !== undefined) {
      if (opts.on === null || typeof opts.on !== 'object' || Array.isArray(opts.on)) throw new BinqError(`ui.${kind}({ on }): on is an object of handlers by event.`, `Events: ${EVENTS.join(', ')}`)
      const on = {}
      for (const [ev, h] of Object.entries(opts.on)) {
        if (!EVENTS.includes(ev)) throw new BinqError(`ui.${kind}() has no '${ev}' event.`, `Events: ${EVENTS.join(', ')}`)
        on[ev] = template(h, `ui.${kind}({ on: { ${ev} } })`)
      }
      opts.on = on
    }
    if (opts.sync !== undefined && typeof opts.sync !== 'boolean' && !(typeof opts.sync === 'string' && NAME.test(opts.sync)))
      throw new BinqError(`ui.${kind}({ sync }): sync is true (the bench's cursor, nav) or the name of a cursor from ui.cursor('name').`)
    if (typeof opts.sync === 'string' && opts.sync !== 'nav' && !(SLICES[opts.sync] && SLICES[opts.sync].cursor))
      throw new BinqError(`ui.${kind}({ sync: '${opts.sync}' }): there is no cursor '${opts.sync}'.`, `Make it first: const ${opts.sync} = ui.cursor('${opts.sync}')`)
    if (opts.color !== undefined) checkColor(opts.color, `ui.${kind}({ color })`)
    for (const [k, vals] of Object.entries(CHOICES[kind] || {})) {
      if (opts[k] !== undefined && !vals.includes(opts[k])) throw new BinqError(`ui.${kind}({ ${k} }): ${JSON.stringify(opts[k])} is not one of ${vals.join(', ')}.`)
    }
    checkLink(opts.filter, `ui.${kind}({ filter })`)
    checkLink(opts.highlight, `ui.${kind}({ highlight })`)
    if (opts.doc !== undefined) opts.doc = docData(opts.doc, `ui.${kind}({ doc })`)
    dataOnly(opts, `ui.${kind}()`)
    const s = { __widget: true, kind, opts }
    s.of = x => tileOf(s, x)
    s.doc = d => spec(kind, { ...opts, doc: d })
    return Object.freeze(s)
  }

  // a node made from a function (fn.il(), fn.cfg(), fn.callees()…): the bench is told which function it shows
  function contextOf(x) {
    const r = isLazy(x) && raw(x)
    const of = r && r.args && r.args.of
    const f = of && isLazy(of) && raw(of)
    if (!f || f.kind !== 'Function') return undefined
    return planOf(make('Value', 'fn.context', { of }, of))
  }

  function tileOf(s, x) {
    if (is(x, '__widget') || is(x, '__tile')) throw new BinqError(`ui.${s.kind}().of() got a widget; give it the data to show.`)
    if (s.kind === 'tray') {
      const items = Array.isArray(x) ? x : [x]
      for (const i of items) if (!isLazy(i)) throw new BinqError('ui.tray() shows changes: rename, comment, emit, patch… (nodes, not plain values).')
      return { __tile: true, kind: 'tray', opts: s.opts, plans: items.map(i => planOf(i)) }
    }
    if (x === undefined) throw new BinqError(`ui.${s.kind}().of() needs something to show.`)
    if (s.kind === 'badge' && x && typeof x === 'object' && !isLazy(x) && x.basis === 'tested' && !(global.__ninq_is_verdict && global.__ninq_is_verdict(x)))
      throw new BinqError("ui.badge().of({ basis: 'tested' }): 'tested' comes from a check that ran.", "Write ui.badge().of(check('What is checked?', () => …)), or check.same(ours, theirs).")
    // ui.gallery().of([a.as(ui.plot()), b.as(ui.pixels())]): tiles in miniature, each worked out like a tile of its own
    if (s.kind === 'gallery' && Array.isArray(x) && x.length && x.every(i => is(i, '__tile') || (i !== null && typeof i === 'object' && !isLazy(i) && typeof i.__fmt_tile === 'function'))) {
      return { __tile: true, kind: 'gallery', opts: s.opts, tiles: x.map((i, n) => asTile(`${s.kind}[${n}]`, i)) }
    }
    if (x !== null && typeof x === 'object' && !isLazy(x) && typeof x.__fmt_tile === 'function') return fmtTile(x, s)
    // ui.table().of(ui.bind('marks')): the page draws it from the state, with no work on the server
    if (x !== null && typeof x === 'object' && !isLazy(x) && typeof x.__bind === 'string') return { __tile: true, kind: s.kind, opts: s.opts, bound: x.__bind }
    const t = { __tile: true, kind: s.kind, opts: s.opts, plan: planOf(x) }
    const context = contextOf(x)
    if (context) t.context = context
    return t
  }

  // ninq/fmt values (a grammar, something decoded, a query over it) make their own tiles
  function fmtTile(x, s) {
    if (x.__fmt_comp) {
      const t = x.__fmt_tile()
      const kind = s ? s.kind : 'docs'
      if (kind === 'graph') return { ...x.deps().as(s) }
      if (kind === 'json') return { __tile: true, kind: 'json', opts: { title: `${x.label()}: IR`, ...(s ? s.opts : {}) }, value: x.ir() }
      if (kind === 'markdown') return { __tile: true, kind: 'markdown', opts: { title: `${x.label()}: docs`, ...(s ? s.opts : {}) }, value: global.__fmt.FMT.toMarkdown(x) }
      return { ...t, opts: { ...t.opts, ...(s ? s.opts : {}) } }
    }
    return s ? x.as(s) : x.__fmt_tile()
  }
  function withDoc(t, opts) {
    if (opts && opts.doc && t && t.opts) t.opts = { ...t.opts, doc: opts.doc }
    return t
  }

  const ui = {}
  for (const k of KINDS) ui[k] = (opts = {}) => spec(k, opts)
  ui.note = (text, opts = {}) => spec('markdown', opts).of(String(text))
  ui.controls = (opts = {}) => { dataOnly(opts, 'ui.controls()'); return { __tile: true, kind: 'controls', opts } }
  // ui.buttons([{ label, do: action | (s => action), tone }, { feed: stops }]): buttons that dispatch actions;
  // a feed gets a start/stop button that shows whether its producer runs
  ui.buttons = (buttons = [], opts = {}) => {
    if (!Array.isArray(buttons)) throw new BinqError('ui.buttons([{ label, do }]): a list of buttons.', "For example: ui.buttons([{ label: 'Back', do: ui.nav.back() }])")
    const out = buttons.map((b, i) => {
      const where = `ui.buttons() button ${i + 1}`
      if (b === null || typeof b !== 'object') throw new BinqError(`${where}: a button is { label, do } or { feed }.`)
      if (b.feed !== undefined) {
        const name = typeof b.feed === 'string' ? b.feed : b.feed && b.feed.name
        if (!SLICES[name] || !SLICES[name].feed) throw new BinqError(`${where}: there is no feed '${name}'.`, 'Make it with ui.feed(name).')
        return { feed: name, label: b.label || name }
      }
      if (typeof b.label !== 'string') throw new BinqError(`${where}: a button has a label.`)
      const h = typeof b.do === 'function' ? s => b.do(s) : () => b.do
      return { label: b.label, actions: template(h, where, true), ...(b.tone ? { tone: String(b.tone) } : {}) }
    })
    dataOnly(opts, 'ui.buttons()')
    return { __tile: true, kind: 'buttons', opts: { ...opts, buttons: out } }
  }
  ui.user = 'person'

  // node.as(ui.listing()): x.as(w) is w.of(x)
  kinds.Lazy.methods.as = (self, s, opts) => {
    if (typeof s === 'string') {
      const k = raw(self) && raw(self).kind
      throw new BinqError(`.as('${s}') takes a widget, not a name: .as(ui.${KINDS.includes(s) ? s : 'table'}()).`, k === 'Data' ? `To read data as a C type, use .read('${s}').` : 'Widgets: ' + KINDS.join(', '))
    }
    if (!is(s, '__widget')) throw new BinqError('.as() takes a widget, such as ui.table() or ui.listing({ title: … }).')
    return s.of(self)
  }

  function asTile(id, t) {
    if (typeof t === 'function' && !isLazy(t)) { BUILDERS[id] = t; return { __tile: true, kind: 'builder', opts: {} } }
    if (t !== null && typeof t === 'object' && !isLazy(t) && typeof t.__fmt_tile === 'function') return fmtTile(t, null)
    if (is(t, '__tile')) return t
    if (is(t, '__widget')) {
      if (t.kind === 'controls') return { __tile: true, kind: 'controls', opts: t.opts }
      throw new BinqError(`Tile '${id}' is a widget with nothing to show.`, `Give it data: ${id}: something.as(ui.${t.kind}())`)
    }
    if (t === undefined) throw new BinqError(`Tile '${id}' is undefined.`, 'Is it declared above the bench?')
    return { __tile: true, kind: 'auto', opts: {}, plan: planOf(t) }        // the bench picks a widget from the value's shape
  }

  // --- the state, as the script reads it: every path read is remembered ---------------------------------------
  // The script's own reads go to READS (they decide when it runs again); a tile builder's go to that tile's set.
  const READS = new Set()
  const BUILDERS = {}                     // tile id → s => tile, built again alone when what it read changes
  const SELECTORS = {}                    // name → s => value (s.derived.name), pure, run in the page too
  let STATE = null
  const current = () => STATE || (STATE = ask({ do: 'ui_state' }) || {})
  function track(value, path, reads) {
    if (value === null || typeof value !== 'object') { if (path) reads.add(path); return value }
    if (path) reads.add(path)
    return new Proxy(value, {
      get(t, k) {
        if (typeof k === 'symbol') return t[k]
        const v = t[k]
        if (typeof v === 'function') return v               // array methods: their reads come through the indexes
        if (path) reads.delete(path)                        // a part was read, not the whole
        return track(v, path ? `${path}.${k}` : String(k), reads)
      },
      ownKeys(t) { if (path) reads.add(path); return Reflect.ownKeys(t) },
      has(t, k) { reads.add(path ? `${path}.${String(k)}` : String(k)); return k in t },
      set() { throw new BinqError('The bench state is read-only in a script.', 'Change it with an action: ui.nav.goto({ … }), or a reducer of your slice.') },
      deleteProperty() { throw new BinqError('The bench state is read-only in a script.') },
    })
  }
  // the root of the state: s.derived.<selector> and s.tiles.<id> (another tile's value) are worked out when read
  function root(reads) {
    const state = current(), cache = new Map()
    let top
    const derived = new Proxy({}, {
      get(t, k) {
        if (typeof k === 'symbol') return undefined
        const f = SELECTORS[k]
        if (!f) throw new BinqError(`There is no selector '${String(k)}'.`, `Selectors: ${Object.keys(SELECTORS).join(', ') || 'none yet'}. Make one with ui.select(name, s => …).`)
        reads.add(`derived.${k}`)
        if (!cache.has(k)) cache.set(k, f(top))
        return cache.get(k)
      },
    })
    const tiles = new Proxy({}, {
      get(t, k) {
        if (typeof k === 'symbol') return undefined
        return track(ask({ do: 'ui_tile_value', id: String(k) }), `tiles.${String(k)}`, reads)
      },
    })
    top = new Proxy(state, {
      get(t, k) {
        if (k === 'derived') return derived
        if (k === 'tiles') return tiles
        if (typeof k === 'symbol') return t[k]
        return track(t[k], String(k), reads)
      },
      ownKeys(t) { return Reflect.ownKeys(t) },
      set() { throw new BinqError('The bench state is read-only in a script.') },
    })
    return top
  }
  global.__ninq_ui_reads = () => JSON.stringify([...READS])
  global.__ninq_reset_state = () => { STATE = null }
  // the server builds one tile again: { tile, reads } or { error, reads }
  let CURRENT = null                      // while a builder runs: its reads (ui.state() and parameters go there)
  let BUILDING = null                     // …and which tile it builds (a check says where it ran)
  global.__ninq_build = id => {
    const reads = new Set()
    CURRENT = reads
    BUILDING = id
    try {
      const fn = BUILDERS[id]
      if (!fn) throw new BinqError(`No tile builder '${id}'.`)
      const t = asTile(id, fn(root(reads)))
      if (t.kind === 'builder') throw new BinqError(`Tile '${id}': a builder returns a tile (node.as(ui.table()) or a value), not another function.`)
      return JSON.stringify({ tile: t, reads: [...reads] })
    } catch (e) {
      return JSON.stringify({ error: String(e && e.message || e) + (e && e.hint ? `\n${e.hint}` : ''), reads: [...reads] })
    } finally {
      BUILDING = null
      CURRENT = null
    }
  }
  ui.state = () => root(CURRENT || READS)
  // a parameter's value now: the read is exactly params.<name>, where it happens (a tile builder, or the script)
  global.__ninq_param = name => {
    (CURRENT || READS).add(`params.${name}`)
    const s = current()
    return s && s.params ? s.params[name] : undefined
  }

  // ui.bench(title, { id: tile, … }) or ui.bench(title, s => ({ … })), then .state({ … })
  function bench(title, tiles = {}, options = {}) {
    if (typeof title !== 'string') throw new BinqError('ui.bench() needs a title first.', "For example: ui.bench('Crash triage', { frames, listing })")
    if (typeof tiles === 'function') {
      tiles = tiles(ui.state())
      if (tiles && typeof tiles.then === 'function') throw new BinqError('ui.bench(title, s => tiles): the function returns the tiles now, not a promise.')
    }
    if (tiles === null || typeof tiles !== 'object' || Array.isArray(tiles) || isLazy(tiles))
      throw new BinqError('ui.bench(title, tiles): tiles are an object of widgets by id, or a function of the state that returns one.',
        "For example: ui.bench('Reads', { reads: rows.as(ui.table()) })")
    const out = {}
    for (const [id, t] of Object.entries(tiles)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) throw new BinqError(`Tile ids are names: '${id}' isn't one.`)
      out[id] = asTile(id, t)
    }
    if (options.doc !== undefined) { docTo('bench', title, options.doc, 'ui.bench(title, tiles, { doc })'); options = { ...options, doc: docData(options.doc, 'ui.bench({ doc })') } }
    dataOnly(options, 'ui.bench()')
    if (options.look !== undefined) checkLook(options.look, 'ui.bench(title, tiles, { look })')
    const b = { title, tiles: out, state: {}, options }
    ask({ do: 'ui_bench', bench: b })
    const api = {
      __bench: b,
      state(s) {
        if (s === null || typeof s !== 'object' || Array.isArray(s)) throw new BinqError('.state() takes an object: { layout, selection, params, closed, nav, … }.')
        dataOnly(s, 'bench.state()')
        b.state = s
        ask({ do: 'ui_bench', bench: b })
        return api
      },
    }
    return api
  }
  ui.bench = bench
  ui.doc = (what, name, d) => {
    const kinds = ['bench', 'slice', 'action', 'selector', 'effect', 'producer', 'key', 'param', 'tile']
    if (!kinds.includes(what)) throw new BinqError(`ui.doc(what, name, doc): what is one of ${kinds.join(', ')}.`)
    docTo(what, String(name), d, `ui.doc('${what}', '${name}')`)
  }

  ui.selected = (id, fallback) => {
    READS.add(id === undefined || id === null ? 'selection' : `selection.${id}`)
    const v = ask({ do: 'ui_selected', id: id === undefined ? null : id })
    return v === null || v === undefined ? (fallback === undefined ? null : fallback) : v
  }
  ui.fixture = name => ask({ do: 'ui_fixture', name })

  // --- the store ------------------------------------------------------------------------------------------------
  ui.bind = path => {
    if (typeof path !== 'string' || !/^[A-Za-z_$][\w$]*(\.[\w$]+)*$/.test(path))
      throw new BinqError(`ui.bind(path): a path into the state, such as 'nav.address' or 'marks', not ${JSON.stringify(path)}.`)
    return { __bind: path }
  }
  const docBind = (b, what, name) => Object.assign(b, { doc: d => { docTo(what, name, d, `${name}.doc()`); return b } })

  ui.nav = Object.freeze({
    goto: (p = {}) => ({ ...p, type: 'nav/goto' }),
    back: () => ({ type: 'nav/back' }),
    forward: () => ({ type: 'nav/forward' }),
  })

  const SLICES = {}
  const checkPure = (fn, where) => {
    if (typeof fn !== 'function') throw new BinqError(`${where} is not a function.`)
    const c = JSON.parse(tools.pure(fn.toString()))
    if (c.error) throw new BinqError(`${where} does not parse on its own: ${c.error}`)
    if (c.problems.length) throw new BinqError(`${where} uses ${c.problems.join(', ')}.`,
      'It runs in the browser too, so it may use only its arguments and JavaScript itself: no variables of the script, no Date, no Math.random.')
    return c.shipped
  }
  const newSlice = (name, what) => {
    if (typeof name !== 'string' || !NAME.test(name)) throw new BinqError(`${what}(name): the name is a JavaScript name, not ${JSON.stringify(name)}.`)
    if (BUILTIN.includes(name) && name !== 'nav') throw new BinqError(`'${name}' is a part of the bench's own state.`, 'Choose another name.')
    if (SLICES[name]) throw new BinqError(`There is already a slice '${name}'.`)
  }

  // ui.select('block', s => …): a value worked out from the state (and other tiles' values), on both sides.
  // Tiles bind to it (ui.bind('derived.block')) and the page works it out alone; builders read s.derived.block.
  ui.select = (name, fn, opts = {}) => {
    if (typeof name !== 'string' || !NAME.test(name)) throw new BinqError(`ui.select(name, s => …): the name is a JavaScript name, not ${JSON.stringify(name)}.`)
    if (SELECTORS[name]) throw new BinqError(`There is already a selector '${name}'.`)
    const src = checkPure(fn, `ui.select('${name}', …)`)
    SELECTORS[name] = fn
    ask({ do: 'ui_select', name, src })
    if (opts.doc !== undefined) docTo('selector', name, opts.doc, `ui.select('${name}', fn, { doc })`)
    return docBind(ui.bind(`derived.${name}`), 'selector', name)
  }

  // ui.feed('stops'): a list the server appends to while something runs (a producer), kept in memory
  ui.feed = (name, opts = {}) => {
    newSlice(name, 'ui.feed')
    if (opts.doc !== undefined) docTo('slice', name, opts.doc, `ui.feed('${name}', { doc })`)
    const max = opts.max ?? 500
    if (!Number.isInteger(max) || max < 1) throw new BinqError(`ui.feed('${name}', { max }): max is a whole number of items to keep.`)
    SLICES[name] = { feed: true, initial: [], max, reducers: {}, persist: false }
    ask({ do: 'ui_slice', name, slice: SLICES[name], keys: {} })
    STATE = null
    const feed = {
      name,
      push: items => ({ type: `${name}/push`, items }),
      clear: () => ({ type: `${name}/clear` }),
      start: () => ({ type: 'feeds/start', name }),
      stop: () => ({ type: 'feeds/stop', name }),
    }
    feed.doc = d => { docTo('slice', name, d, `${name}.doc()`); return feed }
    return Object.freeze(feed)
  }
  // ui.producer(feed, (emit, s) => …): runs on the server when feeds/start is dispatched; emit(item) appends to the feed
  const PRODUCERS = {}
  ui.producer = (feed, fn, opts = {}) => {
    const name = typeof feed === 'string' ? feed : feed && feed.name
    if (opts.doc !== undefined) docTo('producer', name, opts.doc, `ui.producer('${name}', fn, { doc })`)
    if (!SLICES[name] || !SLICES[name].feed) throw new BinqError('ui.producer(feed, (emit, s) => …): make the feed first with ui.feed(name).')
    if (typeof fn !== 'function') throw new BinqError(`ui.producer('${name}', (emit, s) => …): the producer is a function.`)
    PRODUCERS[name] = fn
    ask({ do: 'ui_producer', name })
  }
  global.__ninq_produce = async (name) => {
    const f = PRODUCERS[name]
    if (!f) throw new BinqError(`No producer for the feed '${name}'.`)
    const emit = items => ask({ do: 'ui_emit', feed: name, items: JSON.parse(JSON.stringify(items === undefined ? null : items)) });
    await f(emit, ui.state())
    return 'done'
  }

  // ui.cursor('left', { fn, address }): a cursor of its own (like nav: goto, back, forward) for tiles with sync: 'left',
  // starting where it says. ui.cursor('nav', { fn: 'main' }) gives the bench's own cursor a start.
  ui.cursor = (name, start = {}) => {
    if (typeof name !== 'string' || !NAME.test(name)) throw new BinqError(`ui.cursor(name): the name is a JavaScript name, not ${JSON.stringify(name)}.`)
    if (name !== 'nav' && BUILTIN.includes(name)) throw new BinqError(`'${name}' is a slice of the bench itself.`, 'Choose another name.')
    if (SLICES[name]) throw new BinqError(`There is already a ${name === 'nav' ? 'start for nav' : `slice '${name}'`}.`)
    if (start === null || typeof start !== 'object' || Object.keys(start).some(k => !['fn', 'address', 'color', 'shared', 'doc'].includes(k)))
      throw new BinqError(`ui.cursor('${name}', { fn, address, color, shared, doc }): where the cursor starts, its color, whether benches share it, and what it is for.`)
    if (start.doc !== undefined) { docTo('slice', name, start.doc, `ui.cursor('${name}', { doc })`); start = { ...start }; delete start.doc }
    dataOnly(start, `ui.cursor('${name}')`)
    if (start.color !== undefined) checkColor(start.color, `ui.cursor('${name}', { color })`)
    SLICES[name] = { cursor: true, initial: { fn: start.fn ?? null, address: start.address ?? null, back: [], forward: [] }, reducers: {}, persist: true }
    if (start.color) SLICES[name].color = start.color
    if (start.shared) { if (name === 'nav') throw new BinqError("nav is the bench's own cursor; share a named one: ui.cursor('ls', { shared: true })."); SLICES[name].scope = 'project' }
    ask({ do: 'ui_slice', name, slice: SLICES[name], keys: {} })
    STATE = null
    if (name === 'nav') return ui.nav
    const cur = {
      name,
      goto: (p = {}) => ({ ...p, type: `${name}/goto` }),
      back: () => ({ type: `${name}/back` }),
      forward: () => ({ type: `${name}/forward` }),
    }
    cur.doc = d => { docTo('slice', name, d, `${name}.doc()`); return cur }
    return Object.freeze(cur)
  }

  ui.slice = (name, def = {}) => {
    if (typeof name !== 'string' || !NAME.test(name)) throw new BinqError(`ui.slice(name, …): the name is a JavaScript name, not ${JSON.stringify(name)}.`)
    if (BUILTIN.includes(name)) throw new BinqError(`'${name}' is a slice of the bench itself.`, 'Choose another name.')
    if (SLICES[name]) throw new BinqError(`There is already a slice '${name}'.`)
    if (def === null || typeof def !== 'object') throw new BinqError(`ui.slice('${name}', { initial, reducers, keys, persist })`)
    const extra = Object.keys(def).filter(k => !['initial', 'reducers', 'keys', 'persist', 'scope', 'doc', 'docs'].includes(k))
    if (extra.length) throw new BinqError(`ui.slice('${name}') has no ${extra.map(k => `'${k}'`).join(', ')}.`, 'A slice has initial, reducers, keys, persist, scope, doc and docs (one per reducer).')
    const { initial = null, reducers = {}, keys = {}, persist = true, scope = 'bench' } = def
    if (def.doc !== undefined) docTo('slice', name, def.doc, `ui.slice('${name}', { doc })`)
    for (const [k, d] of Object.entries(def.docs || {})) {
      if (!reducers[k]) throw new BinqError(`ui.slice('${name}').docs.${k}: there is no reducer ${k}.`)
      docTo('action', `${name}/${k}`, d, `ui.slice('${name}').docs.${k}`)
    }
    if (scope !== 'bench' && scope !== 'project') throw new BinqError(`ui.slice('${name}').scope is 'bench' (this script) or 'project' (shared by every bench).`)
    dataOnly(initial, `ui.slice('${name}').initial`)
    if (typeof persist !== 'boolean') throw new BinqError(`ui.slice('${name}').persist is true (written into the script) or false (kept in memory).`)
    const shipped = {}
    for (const [k, fn] of Object.entries(reducers)) {
      if (typeof fn !== 'function') throw new BinqError(`ui.slice('${name}').reducers.${k} is not a function.`, 'A reducer is (state, action) => new state.')
      shipped[k] = checkPure(fn, `ui.slice('${name}'): the reducer ${k}`)
    }
    const keyMap = {}
    for (const [combo, r] of Object.entries(keys)) {
      if (typeof r !== 'string' || !shipped[r]) throw new BinqError(`ui.slice('${name}').keys: '${combo}' names a reducer of this slice; ${JSON.stringify(r)} isn't one.`, 'For keys that need the state, use ui.keys({ … }).')
      keyMap[combo] = [{ type: `${name}/${r}` }]
    }
    SLICES[name] = { initial, reducers: shipped, persist, ...(scope === 'project' ? { scope } : {}) }
    ask({ do: 'ui_slice', name, slice: SLICES[name], keys: keyMap })
    STATE = null                                          // the state now has this slice's initial value
    const creators = { name }
    for (const k of Object.keys(shipped)) creators[k] = (payload = {}) => ({ ...payload, type: `${name}/${k}` })
    creators.doc = (d, perAction = {}) => {
      docTo('slice', name, d, `${name}.doc()`)
      for (const [k, x] of Object.entries(perAction)) docTo('action', `${name}/${k}`, x, `${name}.doc(…, { ${k} })`)
      return creators
    }
    return Object.freeze(creators)
  }

  ui.keys = map => {
    if (map === null || typeof map !== 'object' || Array.isArray(map)) throw new BinqError("ui.keys({ 'Alt+ArrowLeft': s => ui.nav.back() })")
    const out = {}
    for (const [combo, h] of Object.entries(map)) {
      const entry = h !== null && typeof h === 'object' && !Array.isArray(h) && 'do' in h ? h : { do: h }
      out[combo] = template(entry.do, `ui.keys({ '${combo}' })`, true)
      if (entry.doc !== undefined) docTo('key', combo, entry.doc, `ui.keys({ '${combo}': { doc } })`)
    }
    ask({ do: 'ui_keys', keys: out })
  }

  const EFFECTS = {}
  ui.effect = (types, fn, opts = {}) => {
    for (const type of Array.isArray(types) ? types : [types]) {
      if (opts.doc !== undefined) docTo('effect', type, opts.doc, `ui.effect('${type}', fn, { doc })`)
      if (typeof type !== 'string' || !type.includes('/')) throw new BinqError(`ui.effect(type, fn): type is an action type such as 'nav/goto' (or a list of them), not ${JSON.stringify(type)}.`)
      if (typeof fn !== 'function') throw new BinqError('ui.effect(type, (action, s) => action): the effect is a function.')
      EFFECTS[type] = fn
      ask({ do: 'ui_effect', type })
    }
  }
  // the server calls this before reducing an action that has an effect; nodes in the result are worked out
  global.__ninq_effect = async action => {
    const f = EFFECTS[action.type]
    if (!f) return [action]
    let out = await f(action, ui.state())
    const list = out === undefined || out === null ? [] : Array.isArray(out) ? out : [out]
    return list.map(a => {
      if (!a || typeof a !== 'object' || typeof a.type !== 'string') throw new BinqError(`The effect for ${action.type} returned something that is not an action.`)
      const o = {}
      for (const [k, v] of Object.entries(a)) o[k] = isLazy(v) ? v.run() : v
      return o
    })
  }

  global.__ninq_export_default = x => {
    if (x && !isLazy(x) && x.__bench) return x
    if (is(x, '__tile')) { ask({ do: 'ui_bench', bench: { title: 'Untitled', tiles: { main: x }, state: {}, options: {} } }); return x }
    if (x !== undefined && x !== null) ask({ do: 'ui_bench', bench: { title: 'Untitled', tiles: { main: asTile('main', x) }, state: {}, options: {} } })
    return x
  }

  // --- the workspace, for eval() ----------------------------------------------------------------------
  const ws = (op, more = {}) => ask({ do: 'ws', op, ...more })
  const actions = a => {
    const list = Array.isArray(a) ? a : [a]
    for (const x of list) if (!x || typeof x !== 'object' || typeof x.type !== 'string') throw new BinqError('dispatch() takes an action or a list of them: { type: "nav/goto", fn: "main" }.')
    return JSON.parse(JSON.stringify(list))
  }
  // dispatch(action or [actions], { why }): why is kept in the log, and shown as the reason for what changed
  const dispatch = (a, meta = {}) => ws('dispatch', { actions: actions(a), why: meta.why || null })
  const workspace = {
    name: () => ws('name'),
    script: () => ws('script'),
    write: (source, opts = {}) => ws('write', { source: String(source), force: !!opts.force }),
    edit: (oldText, newText) => ws('edit', { old: String(oldText), new: String(newText) }),
    addTile: (id, expr, opts = {}) => ws('addTile', { id, expr: String(expr), dock: opts.dock || null, near: opts.near || null }),
    removeTile: id => ws('removeTile', { id }),
    dispatch,
    select: (id, value) => dispatch({ type: 'selection/set', id, value: value === undefined ? null : value }),
    setParam: (name, value) => dispatch({ type: 'params/set', name, value }),
    goto: (where = {}) => dispatch(ui.nav.goto(typeof where === 'string' ? { fn: where } : where)),
    layout: () => ws('layout'),
    setLayout: layout => dispatch({ type: 'layout/set', layout }),
    dock: (id, where, target) => dispatch({ type: 'layout/dock', id, where, target: target || null }),
    close: id => dispatch({ type: 'layout/close', id }),
    open: id => dispatch({ type: 'layout/open', id }),
    color: (id, color) => { if (color !== null) checkColor(color, 'workspace.color(id, color)'); return dispatch({ type: 'look/color', id, color: color ?? null }) },
    look: (look = {}) => { checkLook(Object.fromEntries(Object.entries(look).filter(([, v]) => v !== null)), 'workspace.look()'); return dispatch({ type: 'look/set', ...look }) },
    blame: (...paths) => ws('blame', { paths: paths.flat() }),
    docs: () => ws('docs'),
    restore: n => ws('restore', { n }),
    refresh: (...ids) => ws('refresh', { ids: ids.flat() }),
    undo: () => ws('undo'),
    redo: () => ws('redo'),
    history: (limit = 30) => ws('history', { limit }),
    tiles: () => ws('tiles'),
    tile: id => ws('tile', { id }),
    state: () => ws('state'),
    run: () => ws('run'),
  }
  const workspaces = {
    list: () => ask({ do: 'wss', op: 'list' }),
    presets: () => ask({ do: 'wss', op: 'presets' }),
    create: (name, opts = {}) => ask({ do: 'wss', op: 'create', name, preset: opts.preset || null, source: opts.source || null, open: opts.open !== false }),
    open: name => ask({ do: 'wss', op: 'open', name }),
  }
  const apply = x => {
    if (!isLazy(x)) throw new BinqError('apply() takes a change: a rename, comment, emit, patch… node.')
    return ask({ do: 'apply_now', plan: planOf(x) })
  }

  global.__ninq_eval_result = v => {
    if (v === undefined) return ask({ do: 'eval_result', value: null })
    if (is(v, '__tile')) return ask({ do: 'eval_result', tile: v })
    if (v && !isLazy(v) && typeof v === 'object' && v.__bench) return ask({ do: 'eval_result', value: { bench: v.__bench.title, tiles: Object.keys(v.__bench.tiles) } })
    if (isLazy(v)) return ask({ do: 'eval_result', plan: planOf(v) })
    if (Array.isArray(v) && v.some(isLazy)) return ask({ do: 'eval_result', plan: planOf(v) })
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).some(isLazy)) return ask({ do: 'eval_result', plan: planOf(v) })
    return ask({ do: 'eval_result', value: v === null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v)) })
  }

  // --- words benches lean on (ops_ui.py) -------------------------------------------------------------------
  Object.assign(kinds.Binary.methods, {
    sections: self => make('Rows', 'bin.sections', { of: self }, self),
    bytes: (self, at, size = 256) => make('Value', 'bin.bytes', { of: self, at, size }, self),
    stringRefs: self => make('Rows', 'bin.stringRefs', { of: self }, self),
    importCalls: self => make('Rows', 'bin.importCalls', { of: self }, self),
  })
  Object.assign(kinds.Function.methods, {
    cfg: self => make('Value', 'fn.cfg', { of: self }, self),
    context: self => make('Value', 'fn.context', { of: self }, self),
  })
  const files = {
    bytes: (path, opts = {}) => make('Value', 'files.bytes', { path, at: opts.at || 0, size: opts.size === undefined ? null : opts.size }),
    list: glob => make('Rows', 'files.list', { glob }),
  }
  // decode(type, bytes) → the fields of one; with { count } → rows [{index, fields}]
  const decode = (type, bytes, opts = {}) => make('Value', 'types.decode', { type, bytes, at: opts.at || 0, count: opts.count === undefined ? null : opts.count })

  // --- checks: a verdict made by running a test, which says where the test is -------------------------------------------
  // check('Same bytes?', () => ours === theirs) or check('…', () => ({ ok, why })); ui.badge().of(check(…)) shows it.
  // A badge's basis 'tested' only comes from here: a hand-made { basis: 'tested' } is refused.
  const VERDICTS = new WeakSet()
  function whereCalled() {
    const lines = String(new Error().stack || '').split('\n').map(l => l.trim())
    const hit = lines.find(l => /\.js:\d+/.test(l) && !/<input>/.test(l))
    const m = hit && hit.match(/([\w.-]+\.js):(\d+)/)
    return m ? `${m[1]}:${m[2]}` : null
  }
  function check(title, fn) {
    if (typeof title === 'function') { fn = title; title = null }
    if (typeof fn !== 'function') throw new BinqError("check('What is checked?', () => …): a title, then a test that returns true/false or { ok, why }.")
    const at = whereCalled()
    const t0 = Date.now()
    let out, error = null
    try { out = fn() } catch (e) { error = e && e.message || String(e) }
    let answer, why
    if (error) { answer = 'error'; why = error }
    else if (out && VERDICTS.has(out)) { answer = out.answer; why = out.why }           // a check inside a check: its verdict
    else if (typeof out === 'boolean') { answer = out ? 'yes' : 'no'; why = '' }
    else if (out && typeof out === 'object' && 'ok' in out) { answer = out.ok ? 'yes' : 'no'; why = out.why ? String(out.why) : '' }
    else throw new BinqError(`check(${title ? `'${title}', ` : ''}…): the test returned ${JSON.stringify(out)}; it returns true or false, or { ok, why }.`)
    const v = { title, answer, basis: 'tested', why, tested: at ? `by the check at ${at}` : BUILDING ? `by the check in tile '${BUILDING}'` : 'by a check in the script', ms: Date.now() - t0 }
    VERDICTS.add(v)
    return Object.freeze(v)
  }
  // the same bytes? a and b are anything byte-like; with { grammar }, a difference is named by the field it falls in
  check.same = (a, b, o = {}) => check(o.title || null, () => {
    const F = global.__fmt
    const x = F.asBytes(a), y = F.asBytes(b)
    let i = 0
    while (i < x.length && i < y.length && x[i] === y[i]) i++
    if (i === x.length && i === y.length) return { ok: true, why: `all ${x.length} bytes` }
    let field = ''
    if (o.grammar) { try { const h = F.decode(F.toSource(x), o.grammar); const leaf = h.leaves().find(l => l.start <= i && i < l.end); if (leaf) field = ` (${leaf.path})` } catch (e) { field = '' } }
    const at = `0x${i.toString(16)}`
    return { ok: false, why: i >= Math.min(x.length, y.length) ? `the first ${i} bytes are the same; sizes ${x.length} and ${y.length}` : `first different at ${at}${field}: ${F.hex(x[i], 2)} and ${F.hex(y[i], 2)} (sizes ${x.length} and ${y.length})` }
  })
  global.__ninq_is_verdict = v => VERDICTS.has(v)

  Object.assign(global, { ui, workspace, workspaces, apply, files, decode, dispatch, check })
})(globalThis)
