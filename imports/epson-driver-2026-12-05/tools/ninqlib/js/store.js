'use strict'
/* ninq's bench store: the state of a bench, the actions that change it, and the reducers that apply them.
 *
 * The same file runs in the browser and in QuickJS on the server. The browser applies an action at once (so the
 * cursor moves without waiting); the server applies it for real, writes the state into the script, and decides
 * whether the script must run again: only when a path the script read while building its tiles has changed.
 *
 *   state    { layout, closed, selection, params, nav, look, views, <slice>… }      plain data
 *            views.<tile> is what a widget keeps of its own (a pivot's grouping, a matrix's order, a pixel grid's width)
 *   action   { type: 'slice/reducer', …payload }
 *   slices   { name: { initial, reducers: { name: source } } }        reducers are pure functions, shipped as text
 *            { name: { cursor: true, initial } }                      a cursor of its own (ui.cursor), with nav's reducers
 */
;(function (global) {
  const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x)
  const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x))
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const r2 = x => Math.round(x * 100) / 100
  const fail = message => { throw new Error(message) }

  function get(obj, path) {
    if (path === '' || path === undefined || path === null) return obj
    let x = obj
    for (const k of String(path).split('.')) {
      if (x === null || x === undefined) return undefined
      x = x[k]
    }
    return x
  }

  // --- layouts: {split: 'row'|'col', sizes, children} or {tabs: [ids], active} ------------------------------------
  const leaves = n => !n ? [] : n.tabs ? [...n.tabs] : (n.children || []).flatMap(leaves)

  function defaultLayout(ids) {
    ids = [...ids]
    if (!ids.length) return null
    const one = i => ({ tabs: [i], active: i })
    if (ids.length === 1) return one(ids[0])
    if (ids.length === 2) return { split: 'row', sizes: [55, 45], children: [one(ids[0]), one(ids[1])] }
    const right = ids.slice(1, 4), rest = ids.slice(4)
    const col = right.map(one)
    if (rest.length) col[col.length - 1] = { tabs: [right[right.length - 1], ...rest], active: right[right.length - 1] }
    return { split: 'row', sizes: [55, 45], children: [one(ids[0]), { split: 'col', sizes: col.map(() => r2(100 / col.length)), children: col }] }
  }

  // Keep only shown tiles that exist, each once; add tiles that aren't placed; fold empty groups and one-child splits
  function normalize(node, ids, closed = []) {
    ids = [...ids].filter(i => !closed.includes(i))
    const seen = new Set()
    function clean(n) {
      if (!isObj(n)) return null
      if (n.tabs) {
        const tabs = n.tabs.filter(t => ids.includes(t) && !seen.has(t))
        tabs.forEach(t => seen.add(t))
        if (!tabs.length) return null
        return { tabs, active: tabs.includes(n.active) ? n.active : tabs[0] }
      }
      const kids = [], sizes = [], old = n.sizes || [], all = n.children || []
      all.forEach((c, i) => {
        const c2 = clean(c)
        if (!c2) return
        const share = i < old.length ? old[i] : 100 / Math.max(all.length, 1)
        if (c2.split && c2.split === n.split) {         // a row inside a row is the same row
          const total = c2.sizes.reduce((a, b) => a + b, 0) || 1
          kids.push(...c2.children)
          sizes.push(...c2.sizes.map(s => share * s / total))
        } else {
          kids.push(c2)
          sizes.push(share)
        }
      })
      if (!kids.length) return null
      if (kids.length === 1) return kids[0]
      const total = sizes.reduce((a, b) => a + b, 0) || 1
      return { split: n.split === 'col' ? 'col' : 'row', sizes: sizes.map(s => r2(100 * s / total)), children: kids }
    }
    let out = node ? clean(node) : null
    const missing = ids.filter(i => !seen.has(i))
    if (!out) return defaultLayout(missing)
    if (missing.length) {
      const extra = { tabs: missing, active: missing[0] }
      if (out.split === 'row') {
        const n = out.children.length + 1
        out = { ...out, children: [...out.children, extra], sizes: [...out.sizes.map(s => r2(s * (n - 1) / n)), r2(100 / n)] }
      } else out = { split: 'row', sizes: [70, 30], children: [out, extra] }
    }
    return out
  }

  const WHERE = ['left', 'right', 'top', 'bottom', 'tab', 'center']
  // Move tile next to target (left, right, top, bottom) or into its tabs; without a target, at the edge of the bench
  function dock(layout, tile, where, target = null, ids = null) {
    if (!WHERE.includes(where)) fail(`dock(): where is left, right, top, bottom or tab, not '${where}'`)
    ids = [...(ids || leaves(layout))]
    if (!ids.includes(tile)) ids.push(tile)
    const lay = layout ? normalize(layout, ids.filter(i => i !== tile)) : null
    const fresh = { tabs: [tile], active: tile }
    if (!lay) return fresh
    const put = n => {
      if (n.tabs && n.tabs.includes(target)) {
        if (where === 'tab' || where === 'center') return { tabs: [...n.tabs, tile], active: tile }
        const split = where === 'left' || where === 'right' ? 'row' : 'col'
        return { split, sizes: [50, 50], children: where === 'left' || where === 'top' ? [fresh, n] : [n, fresh] }
      }
      return n.children ? { ...n, children: n.children.map(put) } : n
    }
    if (target !== null && target !== undefined && leaves(lay).includes(target)) return normalize(put(lay), ids)
    if (where === 'tab' || where === 'center') {
      let first = lay
      while (first.children) first = first.children[0]
      const add = n => n === first ? { tabs: [...n.tabs, tile], active: tile } : n.children ? { ...n, children: n.children.map(add) } : n
      return normalize(add(lay), ids)
    }
    const split = where === 'left' || where === 'right' ? 'row' : 'col'
    const lead = where === 'left' || where === 'top'
    return normalize({ split, sizes: lead ? [30, 70] : [70, 30], children: lead ? [fresh, lay] : [lay, fresh] }, ids)
  }

  function activate(n, id) {
    if (!n) return n
    if (n.tabs) return n.tabs.includes(id) ? { ...n, active: id } : n
    return { ...n, children: n.children.map(c => activate(c, id)) }
  }

  // --- the bench's own reducers: they see the whole state, and the ids of the bench's tiles ---------------------
  const shown = (s, c) => normalize(s.layout, c.ids, s.closed || [])
  // closed stays absent until a tile is closed, so docking doesn't report it as changed
  const withClosed = (s, closed, layout) => {
    const out = { ...s, layout }
    if (s.closed !== undefined || closed.length) out.closed = closed
    return out
  }
  const PROTECTED = ['layout', 'closed', 'selection', 'nav', 'look', 'running', 'files', 'views', 'derived', 'tiles']
  const ROOT = {
    'layout/set': (s, a, c) => ({ ...s, layout: normalize(a.layout, c.ids, s.closed || []) }),
    'layout/dock': (s, a, c) => {
      if (!c.ids.includes(a.id)) fail(`No tile '${a.id}'. Tiles: ${c.ids.join(', ')}`)
      const closed = (s.closed || []).filter(x => x !== a.id)
      return withClosed(s, closed, dock(shown(s, c), a.id, a.where, a.target ?? null, c.ids.filter(i => !closed.includes(i))))
    },
    'layout/close': (s, a, c) => {
      const closed = [...new Set([...(s.closed || []), a.id])].sort()
      return { ...s, closed, layout: normalize(s.layout, c.ids, closed) }
    },
    'layout/open': (s, a, c) => {
      if (!c.ids.includes(a.id)) fail(`No tile '${a.id}'. Tiles: ${c.ids.join(', ')}`)
      const closed = (s.closed || []).filter(x => x !== a.id)
      return withClosed(s, closed, dock(shown(s, c), a.id, a.where || 'right', a.target ?? null, c.ids.filter(i => !closed.includes(i))))
    },
    'layout/activate': (s, a) => ({ ...s, layout: activate(s.layout, a.id) }),
    'selection/set': (s, a) => {
      const sel = { ...(s.selection || {}) }
      if (a.value === null || a.value === undefined) delete sel[a.id]
      else sel[a.id] = a.value
      return { ...s, selection: sel }
    },
    'params/set': (s, a) => ({ ...s, params: { ...(s.params || {}), [a.name]: a.value } }),
    // how the bench looks: { palette, tint, by, names, colors: { tileId: color } }; null puts a field back to the script's
    'look/set': (s, a) => {
      const look = { ...(s.look || {}) }
      for (const [k, v] of Object.entries(a)) if (k !== 'type' && k !== 'colors') { if (v === null) delete look[k]; else look[k] = v }
      return { ...s, look }
    },
    // streams: a producer on the server appends to a feed; running says which are running
    'feeds/start': (s, a) => ({ ...s, running: { ...(s.running || {}), [a.name]: 'starting' } }),
    'feeds/stop': (s, a) => ({ ...s, running: { ...(s.running || {}), [a.name]: 'stopping' } }),
    'running/set': (s, a) => ({ ...s, running: { ...(s.running || {}), [a.name]: a.status } }),
    // a file a tile read changed on disk (the server's watcher)
    'files/changed': (s, a) => ({ ...s, files: { ...(s.files || {}), [a.path]: a.mtime } }),
    // a widget's own settings, kept and undone like the rest: views.<tile> = { …settings }; null removes one
    'views/set': (s, a) => {
      if (typeof a.id !== 'string') fail('views/set takes the id of a tile: { type: "views/set", id, …settings }')
      const v = { ...((s.views || {})[a.id] || {}) }
      for (const [k, x] of Object.entries(a)) if (k !== 'type' && k !== 'id') { if (x === null) delete v[k]; else v[k] = clone(x) }
      const views = { ...(s.views || {}) }
      if (Object.keys(v).length) views[a.id] = v; else delete views[a.id]
      return { ...s, views }
    },
    'views/reset': (s, a) => { const views = { ...(s.views || {}) }; delete views[a.id]; return { ...s, views } },
    // show a tile with another widget that accepts its value: look.views.<tile> = kind (null: the script's)
    'look/view': (s, a) => {
      const views = { ...((s.look || {}).views || {}) }
      if (a.kind === null || a.kind === undefined) delete views[a.id]; else views[a.id] = String(a.kind)
      return { ...s, look: { ...(s.look || {}), views } }
    },
    // edit a value of a slice of your own (or a parameter) at a path: what an inspector or a board does when it has no handler
    'edit/set': (s, a) => {
      const path = String(a.path || '').split('.').filter(Boolean)
      if (!path.length) fail('edit/set takes a path into a slice: { type: "edit/set", path: "settings.speed", value }')
      if (PROTECTED.includes(path[0])) fail(`edit/set can't change ${path[0]}: it is the bench's own. Use its actions.`)
      const put = (x, ks, v) => {
        if (!ks.length) return clone(v)
        const k = ks[0]
        const base = Array.isArray(x) ? [...x] : isObj(x) ? { ...x } : /^\d+$/.test(ks[0]) ? [] : {}
        const next = put(base[k], ks.slice(1), v)
        if (next === undefined && !Array.isArray(base)) delete base[k]; else base[k] = next
        return base
      }
      return put(s, path, a.value === undefined ? null : a.value)
    },
    'look/color': (s, a) => {
      const colors = { ...((s.look || {}).colors || {}) }
      if (a.color === null || a.color === undefined) delete colors[a.id]; else colors[a.id] = a.color
      return { ...s, look: { ...(s.look || {}), colors } }
    },
  }

  // --- nav: the cursor every synced tile follows, with back and forward -----------------------------------------
  const here = s => ({ fn: s.fn, address: s.address })
  const empty = s => s.fn === null && s.address === null
  const NAV = {
    initial: { fn: null, address: null, back: [], forward: [] },
    reducers: {
      // moving inside a function is a cursor move; going to another function (or push: true) is a jump you can go back from
      goto(s, a) {
        const fn = a.fn ?? s.fn
        const address = a.address !== undefined ? a.address : (fn === s.fn ? s.address : null)
        if (fn === s.fn && address === s.address) return s
        const jump = (fn !== s.fn || a.push) && !empty(s)
        return { fn, address, back: jump ? [...s.back, here(s)].slice(-50) : s.back, forward: jump ? [] : s.forward }
      },
      back(s) {
        if (!s.back.length) return s
        const to = s.back[s.back.length - 1]
        return { ...to, back: s.back.slice(0, -1), forward: [here(s), ...s.forward].slice(0, 50) }
      },
      forward(s) {
        if (!s.forward.length) return s
        return { ...s.forward[0], back: [...s.back, here(s)].slice(-50), forward: s.forward.slice(1) }
      },
    },
  }

  // a feed's reducers (ui.feed): items appended by the server, the oldest dropped past max
  const FEED = {
    push: (list, a, max) => [...list, ...(Array.isArray(a.items) ? a.items : [a.items])].slice(-max),
    clear: () => [],
  }

  const BUILTIN = ['layout', 'closed', 'selection', 'params', 'nav', 'look', 'running', 'files', 'views']
  const MEMORY = ['running', 'files']                 // the server's own, never written into the script
  const compiled = new Map()
  function reducer(src) {
    if (!compiled.has(src)) compiled.set(src, new Function(`return (${src})`)())
    return compiled.get(src)
  }

  function reduce(state, action, slices = {}, ctx = {}) {
    if (!isObj(action) || typeof action.type !== 'string') fail('An action is an object with a type, such as { type: "nav/goto", address: "0x1234" }')
    state = state || {}
    const c = { ids: ctx.ids || leaves(state.layout) }
    if (ROOT[action.type]) return ROOT[action.type](state, action, c)
    const i = action.type.indexOf('/')
    if (i < 0) fail(`'${action.type}' is not an action type: they are 'slice/reducer'`)
    const ns = action.type.slice(0, i), name = action.type.slice(i + 1)
    const def = ns === 'nav' ? (slices.nav || NAV) : slices[ns]       // ui.cursor('nav', { fn }) gives nav a start
    if (!def) fail(`No slice '${ns}' for ${action.type}. Slices: ${['nav', ...Object.keys(slices)].join(', ')}`)
    const cursor = ns === 'nav' || def.cursor                 // ui.cursor('left'): a cursor of its own, nav's reducers
    const fn = cursor ? NAV.reducers[name] : def.feed ? FEED[name] && ((l, a) => FEED[name](l, a, def.max || 500))
      : def.reducers[name] && reducer(def.reducers[name])
    if (!fn) fail(`The slice '${ns}' has no reducer '${name}'. It has: ${Object.keys(cursor ? NAV.reducers : def.feed ? FEED : def.reducers).join(', ')}`)
    const cur = state[ns] === undefined ? clone(def.initial) : state[ns]
    const next = fn(clone(cur), action)         // a reducer that changes its argument can't change the old state
    if (next === undefined) fail(`${action.type} returned undefined: a reducer returns the new state`)
    return { ...state, [ns]: clone(next) }
  }

  // --- what changed, and who cares -------------------------------------------------------------------------------
  // paths ('nav.address', 'selection.fns') whose values differ; objects are followed, arrays compared whole
  function diff(a, b, path = '', out = []) {
    if (isObj(a) && isObj(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], path ? `${path}.${k}` : k, out)
      return out
    }
    if (!same(a, b)) out.push(path)
    return out
  }
  const related = (a, b) => a === b || a === '' || b === '' || a.startsWith(b + '.') || b.startsWith(a + '.')
  // the changed paths that some path of `paths` depends on (one is the other, or inside it)
  const touches = (changed, paths) => changed.filter(c => paths.some(p => related(c, p)))

  // --- markers in widget options and action templates ----------------------------------------------------------
  function walk(x, fn, depth = 0) {
    if (depth > 30) return x
    const hit = fn(x)
    if (hit !== undefined) return hit.value
    if (Array.isArray(x)) return x.map(y => walk(y, fn, depth + 1))
    if (isObj(x)) { const o = {}; for (const k of Object.keys(x)) o[k] = walk(x[k], fn, depth + 1); return o }
    return x
  }
  // ui.bind('nav.address') → { __bind: 'nav.address' }: the paths a widget reads when it is drawn
  function binds(x) {
    const out = []
    walk(x, y => { if (isObj(y) && typeof y.__bind === 'string') { out.push(y.__bind); return { value: y } } })
    return out
  }
  const resolve = (x, state) => walk(x, y => isObj(y) && typeof y.__bind === 'string' ? { value: get(state, y.__bind) } : undefined)
  // an action template, filled with the event that fired it and the state at that moment
  function fill(template, event, state) {
    const v = walk(template, y => {
      if (!isObj(y)) return
      if (typeof y.__ev === 'string') return { value: clone(get(event, y.__ev)) }
      if (typeof y.__state === 'string') return { value: clone(get(state, y.__state)) }
    })
    if (isObj(v) && isObj(v.__merge)) { const { __merge, ...rest } = v; return { ...__merge, ...rest } }
    return v
  }

  // the state as the script sees it: slices it hasn't changed yet have their initial values
  function withInitial(state, slices = {}) {
    const out = { ...(state || {}) }
    if (out.selection === undefined) out.selection = {}       // so a first selection changes selection.<tile>, not all of it
    if (out.params === undefined) out.params = {}
    for (const [name, def] of Object.entries(slices)) if (out[name] === undefined) out[name] = clone(def.initial)
    if (out.nav === undefined) out.nav = clone(NAV.initial)
    return out
  }
  // what to write into the script: not slices kept in memory only, nor slices still at their initial value
  function persistable(state, slices = {}) {
    const kept = {}, memory = {}
    for (const [k, v] of Object.entries(state || {})) {
      if (MEMORY.includes(k)) { memory[k] = v; continue }
      const def = k === 'nav' ? (slices.nav || NAV) : slices[k]
      if (def && def.persist === false) { memory[k] = v; continue }
      if (def && same(v, def.initial)) continue
      kept[k] = v
    }
    return { kept, memory }
  }

  // the state as tiles and bindings see it: s.derived.<name> from the selectors (in order), s.tiles.<id> the tiles' values
  function derive(state, selectors = [], tiles = {}) {
    const derived = {}
    const view = { ...state, derived, tiles }
    for (const { name, src } of selectors) {
      try { derived[name] = clone(reducer(src)(view)) ?? null } catch (e) { derived[name] = { error: String(e && e.message || e) } }
    }
    return view
  }

  const store = { get, leaves, defaultLayout, normalize, dock, reduce, diff, touches, binds, resolve, fill, withInitial, persistable, derive, NAV, BUILTIN }
  global.NinqStore = store
  // for Python: one call with JSON in and out
  global.__ninq_store = { call: (name, args) => JSON.stringify(store[name](...JSON.parse(args)) ?? null) }
})(globalThis)
