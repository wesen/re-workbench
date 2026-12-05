'use strict'
/* binq's JavaScript side.
 *
 * Nothing here analyzes anything. It builds a plan (a tree of plain data) and
 * sends it to Python through one function, __host(json).
 */
;(function (global) {
  const hostCall = global.__host
  delete global.__host

  // --- errors -----------------------------------------------------------------
  class BinqError extends Error {
    constructor(message, hint) {
      super(hint ? message + ' ' + hint : message)
      this.name = 'BinqError'
    }
  }

  function distance(a, b) {
    a = a.toLowerCase(); b = b.toLowerCase()
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
      const next = [i]
      for (let j = 1; j <= b.length; j++)
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      row = next
    }
    return row[b.length]
  }

  function unknownName(what, name, options) {
    options = [...options].sort()
    const best = options.map(o => [distance(name, o), o]).sort((x, y) => x[0] - y[0])[0]
    const near = best && best[0] <= Math.max(2, name.length / 3) ? `Did you mean '${best[1]}'?` : `It has: ${options.join(', ')}`
    return new BinqError(`${what} has no '${name}'.`, near)
  }

  // --- talking to Python ------------------------------------------------------
  const unpack = (key, value) =>
    value && typeof value === 'object' && typeof value.$big === 'string' ? BigInt(value.$big) : value
  const pack = (key, value) => typeof value === 'bigint' ? { $big: value.toString() } : value

  function ask(request) {
    const reply = JSON.parse(hostCall(JSON.stringify(request, pack)), unpack)
    if (!reply.ok) throw new BinqError(reply.error, reply.hint)
    return reply.value
  }

  // --- names JavaScript itself asks for ---------------------------------------
  const QUIET = new Set(['then', 'toJSON', 'inspect', 'constructor', 'valueOf', 'toString', 'prototype', '$$typeof', 'nodeType', 'length', 'asymmetricMatch'])

  /** Stands for an unknown name. It fails when used.
   *  Failing on the call, not on the lookup, gives the right line number. */
  function unknown(what, name, options) {
    const fail = () => { throw unknownName(what, name, options()) }
    return new Proxy(function () {}, {
      apply: fail,
      get(_, n) { return typeof n === 'symbol' || QUIET.has(n) ? undefined : fail() },
    })
  }

  /** An object whose unknown names give a helpful error. */
  function strict(what, methods) {
    return new Proxy(methods, {
      get(target, name) {
        if (typeof name === 'symbol' || Object.prototype.hasOwnProperty.call(target, name)) return target[name]
        if (QUIET.has(name)) return undefined
        return unknown(what, name, () => Object.keys(target))
      },
      set(target, name) { throw new BinqError(`${what}.${String(name)} can't be changed.`) },
    })
  }

  // --- nodes --------------------------------------------------------------------
  const kinds = {}
  const raw = value => (value !== null && (typeof value === 'object' || typeof value === 'function')) ? value.__node : undefined
  let counter = 0

  function define(kind, parent, methods, options = {}) {
    kinds[kind] = { parent, methods, ...options }
  }

  function lookup(kind, name) {
    for (let k = kind; k; k = kinds[k].parent)
      if (Object.prototype.hasOwnProperty.call(kinds[k].methods, name)) return kinds[k].methods[name]
  }

  function fragmentMethod(node, name) {
    for (const f of [...node.frags].reverse())
      for (let k = node.kind; k; k = kinds[k].parent) {
        const table = f.tables[k]
        if (table && Object.prototype.hasOwnProperty.call(table, name)) return table[name]
      }
  }

  function allNames(node) {
    const names = new Set()
    for (let k = node.kind; k; k = kinds[k].parent) {
      Object.keys(kinds[k].methods).forEach(n => names.add(n))
      node.frags.forEach(f => Object.keys(f.tables[k] || {}).forEach(n => names.add(n)))
    }
    return names
  }

  const handler = {
    get(target, name) {
      const node = target.node
      if (name === '__node') return node
      if (name === Symbol.toPrimitive) return function toPrimitive() { throw cantCompute(node) }
      if (name === Symbol.iterator) {
        return function iterator() { throw new BinqError(`A ${node.kind} isn't a JavaScript list yet.`, 'Use .run() first, or .select()/.map() to work on rows.') }
      }
      if (typeof name === 'symbol') return undefined
      const custom = fragmentMethod(node, name)
      if (custom) return (...args) => custom(wrap(node), ...args)
      const method = lookup(node.kind, name)
      if (method) {
        const call = (...args) => method(wrap(node), ...args)
        const column = columnOf(node, name)
        return column ? both(call, column) : call
      }
      if (QUIET.has(name)) return undefined
      for (let k = node.kind; k; k = kinds[k].parent) if (kinds[k].fallback) return kinds[k].fallback(wrap(node), name)
      return unknown(node.kind, name, () => allNames(node))
    },
    set(target, name) { throw new BinqError(`A ${target.node.kind} can't be changed (.${String(name)} = ...).`, 'Methods return new values instead.') },
    has(target, name) { return name === '__node' },
    ownKeys() { return [] },
    getOwnPropertyDescriptor() { return undefined },
  }

  /** On rows, a name such as 'size' may be a method or a column. Make it work as both. */
  function columnOf(node, name) {
    for (let k = node.kind; k; k = kinds[k].parent) if (kinds[k].fallback) return () => kinds[k].fallback(wrap(node), name)
  }
  function both(call, column) {
    return new Proxy(call, {
      apply: (target, self, args) => call(...args),
      get: (target, name) => column()[name],
      set: (target, name) => { throw new BinqError(`.${String(name)} can't be changed.`) },
    })
  }

  function cantCompute(node) {
    return node.lambda || node.kind === 'Value' || node.kind === 'Match'
      ? new BinqError("Operators such as '+' and '<' can't be recorded.", 'Use .add(), .lt() and so on, or wrap the lambda in live().')
      : new BinqError(`A ${node.kind} isn't a plain value yet.`, 'Use .run() to get its result.')
  }

  const cache = new WeakMap()
  function wrap(node) {
    if (!cache.has(node)) cache.set(node, new Proxy({ node }, handler))
    return cache.get(node)
  }

  /** A new lazy value. `from` passes on fragments. */
  function make(kind, op, args, from, more = {}) {
    const parent = from && raw(from)
    return wrap(Object.freeze({ kind, op, args, frags: (parent && parent.frags) || [], item: more.item, lambda: more.lambda || (parent && parent.lambda) || false }))
  }

  // --- encoding a plan ------------------------------------------------------------
  function encode(value, table) {
    if (value === undefined || value === null) return { k: 'lit', v: null }
    const t = typeof value
    if (t === 'number' && !Number.isFinite(value)) throw new BinqError(`${value} can't be used in a plan.`)
    if (t === 'number' || t === 'boolean' || t === 'string') return { k: 'lit', v: value }
    if (t === 'bigint') return { k: 'lit', v: { $big: value.toString() } }
    const node = raw(value)
    if (node) {
      if (!table.ids.has(node)) {
        const id = table.nodes.length
        table.ids.set(node, id)
        table.nodes.push(null)
        const args = {}
        for (const name of Object.keys(node.args)) args[name] = encode(node.args[name], table)
        table.nodes[id] = { op: node.op, kind: node.kind, args }
      }
      return { k: 'ref', id: table.ids.get(node) }
    }
    if (value.__pattern) return { k: 'pattern', v: value.__pattern }
    if (value.__lambda) return { k: 'lambda', id: value.id, body: encode(value.body, table) }
    if (value.__live) return { k: 'live', id: value.id }
    if (value.__type) return { k: 'lit', v: value.__type }
    if (value instanceof RegExp) return { k: 'lit', v: { $regex: value.source, flags: value.flags } }
    if (value instanceof Bytes) return { k: 'lit', v: { $bytes: value.hex() } }
    if (t === 'function') throw new BinqError("A plain function can't go here.", 'Use live(fn), or pass the function to a method that records it.')
    if (Array.isArray(value)) return { k: 'arr', v: value.map(x => encode(x, table)) }
    const out = {}
    for (const name of Object.keys(value)) out[name] = encode(value[name], table)
    return { k: 'obj', v: out }
  }

  function planOf(value) {
    const table = { nodes: [], ids: new Map() }
    const root = encode(value, table)
    return { nodes: table.nodes, root }
  }

  // --- lambdas ----------------------------------------------------------------------
  const liveTable = []
  global.__live = (id, json) => {
    try {
      const out = liveTable[id](JSON.parse(json, unpack))
      return JSON.stringify({ ok: true, value: out === undefined ? null : out }, pack)
    } catch (e) {
      return JSON.stringify({ ok: false, error: String(e && e.message || e) })
    }
  }

  function live(fn) {
    if (typeof fn !== 'function') throw new BinqError('live() needs a function.')
    liveTable.push(fn)
    return Object.freeze({ __live: true, id: liveTable.length - 1 })
  }

  function record(fn, itemKind, from, extra) {
    if (fn && fn.__live) return fn
    if (typeof fn !== 'function') throw new BinqError('Expected a function here.', 'For example: r => r.id.eq(18)')
    const id = ++counter
    const bound = make(itemKind, 'bound', { id }, from, { lambda: true })
    const body = extra ? fn(bound, extra) : fn(bound)
    if (body === undefined) throw new BinqError('The lambda returned nothing.', 'Write m => ({...}) with round brackets around the object.')
    if (typeof body === 'boolean' && !extra) throw new BinqError(`The lambda always gives ${body}.`, "'===', '&&' and '!' can't be recorded. Use .eq(), .and(), .not(), or wrap the lambda in live().")
    return { __lambda: true, id, body }
  }

  // --- patterns -----------------------------------------------------------------------
  function pattern(group, data, methods = {}) {
    const self = { __pattern: data, __group: group, ...methods }
    return new Proxy(self, {
      get(target, name) {
        if (name in target || typeof name === 'symbol' || QUIET.has(name) || name.startsWith('__')) return target[name]
        return unknown('A pattern', name, () => Object.keys(target).filter(n => !n.startsWith('__')))
      },
    })
  }

  function valuePattern(x) {
    if (x === undefined || x === null) return { p: 'any' }
    if (typeof x === 'number' || typeof x === 'bigint') {
      if (typeof x === 'number' && !Number.isInteger(x)) throw new BinqError(`${x} isn't a whole number.`)
      return { p: 'const', value: x }
    }
    if (typeof x === 'boolean') return { p: 'const', value: x ? 1 : 0 }
    if (typeof x === 'string') return { p: 'string', text: x }
    if (x.__pattern && x.__group === 'value') return x.__pattern
    if (x.__pattern) throw new BinqError('An event pattern was used where a value is needed.', 'For example, use v.result(code.call(...)).')
    throw new BinqError('This is not a value pattern.', 'Use a number, some text, $.name, or v.something().')
  }

  function eventPattern(x) {
    if (x && x.__pattern && x.__group === 'event') return x.__pattern
    if (typeof x === 'string') return { e: 'call', name: x, args: [] }
    throw new BinqError('This is not an event pattern.', "For example: code.call('SetGamma')")
  }

  const value = data => pattern('value', data)
  const $ = new Proxy({}, {
    get(_, name) {
      if (typeof name === 'symbol') return undefined
      return pattern('value', { p: 'hole', name }, { is: p => value({ p: 'hole', name, of: valuePattern(p) }) })
    },
  })

  const v = strict('v', {
    any: value({ p: 'any' }),
    arg: n => value({ p: 'arg', n }),
    field: (base, offset = 0, options = {}) => value({ p: 'field', base: valuePattern(base), offset, ...options }),
    load: address => value({ p: 'load', address: valuePattern(address) }),
    out: (call, n, options = {}) => value({ p: 'out', call: eventPattern(call), n, ...options }),
    result: call => value({ p: 'result', call: eventPattern(call) }),
    op: (name, ...args) => value({ p: 'op', op: name, args: args.map(valuePattern) }),
    contains: p => value({ p: 'contains', of: valuePattern(p) }),
    either: (...ps) => value({ p: 'either', of: ps.map(valuePattern) }),
    symbol: name => value({ p: 'symbol', name }),
    number: n => value({ p: 'const', value: n }),
    text: s => value({ p: 'string', text: s }),
  })

  const event = data => pattern('event', data)
  const code = strict('code', {
    call: (name, ...args) => {
      if (typeof name !== 'string') throw new BinqError('code.call() needs a name as text.', "* matches any text, for example code.call('Set*')")
      return event({ e: 'call', name, args: args.map(valuePattern) })
    },
    vcall: (slot, ...args) => event({ e: 'vcall', slot, args: args.map(valuePattern) }),
    objc: (selector, ...args) => event({ e: 'objc', selector, args: args.map(valuePattern) }),
    store: (address, val) => event({ e: 'store', address: valuePattern(address), value: valuePattern(val) }),
    ret: val => event({ e: 'ret', value: valuePattern(val) }),
    seq: (a, b) => event({ e: 'seq', a: eventPattern(a), b: eventPattern(b) }),
    either: (...ps) => event({ e: 'either', of: ps.map(eventPattern) }),
  })

  // --- every lazy part --------------------------------------------------------------------
  define('Lazy', null, {
    run: self => ask({ do: 'run', plan: planOf(self) }),
    why: self => make('Value', 'why', { of: self }, self),
    plan: self => planOf(self),
    fingerprint: self => ask({ do: 'fingerprint', plan: planOf(self) }),
    strict: self => make(raw(self).kind, 'strict', { of: self }, self, { item: raw(self).item }),
    expect: (self, wanted) => make(raw(self).kind, 'expect', { of: self, wanted }, self, { item: raw(self).item }),
    use: (self, fragment) => {
      if (!fragment || !fragment.tables) throw new BinqError('use() needs a fragment.')
      const node = raw(self)
      return wrap(Object.freeze({ ...node, frags: [...node.frags, fragment] }))
    },
  })

  // --- values ------------------------------------------------------------------------------
  const valueMethods = {}
  for (const name of ['constant', 'string', 'text', 'hex', 'number', 'toText', 'eq', 'ne', 'lt', 'le', 'gt', 'ge', 'add', 'sub', 'mul', 'div', 'mod',
    'and', 'or', 'xor', 'shl', 'shr', 'not', 'startsWith', 'endsWith', 'includes', 'concat', 'size', 'at', 'slice', 'keys', 'values', 'if'])
    valueMethods[name] = (self, ...args) => make('Value', 'value.' + name, { of: self, args }, self)
  define('Value', 'Lazy', {
    ...valueMethods,
    is: (self, p) => make('Value', 'value.is', { of: self, pattern: value(valuePattern(p)) }, self),
    get: (self, p, hole) => make('Value', 'value.hole', { of: self, pattern: value(valuePattern(p)), hole }, self),
    col: (self, name) => make('Value', 'value.prop', { of: self, name }, self),
    pick: (self, name) => make('Value', 'value.prop', { of: self, name }, self),
    rows: self => make('Rows', 'value.rows', { of: self }, self),
  }, { fallback: (self, name) => make('Value', 'value.prop', { of: self, name }, self) })

  // --- rows -----------------------------------------------------------------------------------
  const itemKind = self => raw(self).item || 'Value'
  const same = (self, op, args) => make(raw(self).kind, op, { of: self, ...args }, self, { item: raw(self).item })
  const key = (self, k) => typeof k === 'string' ? { name: k } : { fn: record(k, itemKind(self), self) }
  define('Rows', 'Lazy', {
    select: (self, fn) => make('Rows', 'rows.map', { of: self, fn: record(fn, itemKind(self), self) }, self),
    map: (self, fn) => make('Rows', 'rows.map', { of: self, fn: record(fn, itemKind(self), self) }, self),
    where: (self, fn) => same(self, 'rows.where', { fn: record(fn, itemKind(self), self) }),
    flatMap: (self, fn) => {
      const recorded = record(fn, itemKind(self), self)
      const body = recorded.body && raw(recorded.body)
      const inner = body && body.item
      return make(inner === 'Match' ? 'Matches' : inner === 'Function' ? 'Functions' : 'Rows', 'rows.flatMap', { of: self, fn: recorded }, self, { item: inner })
    },
    sort: (self, k) => same(self, 'rows.sort', { key: k === undefined ? null : key(self, k) }),
    unique: self => same(self, 'rows.unique', {}),
    concat: (self, other) => same(self, 'rows.concat', { other }),
    limit: (self, n) => same(self, 'rows.limit', { n }),
    keyBy: (self, k, val) => make('Value', 'rows.keyBy', { of: self, key: key(self, k), value: val === undefined ? null : key(self, val) }, self),
    join: (self, other, options = {}) => make('Rows', 'rows.join', { of: self, other, on: options.on, left: options.left || options.on, right: options.right || options.on }, self),
    one: self => make(itemKind(self), 'rows.one', { of: self }, self),
    first: self => make(itemKind(self), 'rows.first', { of: self }, self),
    last: self => make(itemKind(self), 'rows.last', { of: self }, self),
    at: (self, n) => make(itemKind(self), 'rows.at', { of: self, n }, self),
    count: self => make('Value', 'rows.count', { of: self }, self),
    pick: (self, name) => make('Rows', 'rows.pick', { of: self, name }, self),
    includes: (self, x) => make('Value', 'rows.includes', { of: self, x }, self),
    any: (self, fn) => make('Value', 'rows.any', { of: self, fn: record(fn, itemKind(self), self) }, self),
    every: (self, fn) => make('Value', 'rows.every', { of: self, fn: record(fn, itemKind(self), self) }, self),
    join_text: (self, sep = '') => make('Value', 'rows.text', { of: self, sep }, self),
  })
  define('Functions', 'Rows', {})
  define('Matches', 'Rows', {
    guard: self => make('Rows', 'rows.guard', { of: self }, self),
    resolve: (self, vtable) => make('Matches', 'matches.resolve', { of: self, vtable }, self, { item: 'Match' }),
    after: (self, p) => make('Matches', 'matches.after', { of: self, pattern: event(eventPattern(p)) }, self, { item: 'Match' }),
  })
  define('Match', 'Value', {
    guard: self => make('Rows', 'match.guard', { of: self }, self),
    guardedBy: (self, p) => make('Value', 'match.guardedBy', { of: self, pattern: value(valuePattern(p)) }, self),
    arg: (self, n) => make('Value', 'match.arg', { of: self, n }, self),
  }, { fallback: (self, name) => make('Value', 'value.prop', { of: self, name }, self) })

  // --- program files -------------------------------------------------------------------------------
  const rows = (op, names) => (self, ...args) => make('Rows', op, { of: self, ...Object.fromEntries(names.map((n, i) => [n, args[i]])) }, self)
  const val = (op, names = []) => (self, ...args) => make('Value', op, { of: self, ...Object.fromEntries(names.map((n, i) => [n, args[i]])) }, self)
  define('Binary', 'Lazy', {
    arch: (self, name) => make('Binary', 'bin.arch', { of: self, name }, self),
    archs: val('bin.archs'),
    info: val('bin.info'),
    sha256: val('bin.sha256'),
    fn: (self, name) => make('Function', 'bin.fn', { of: self, name }, self),
    fns: (self, glob = '*') => make('Functions', 'bin.fns', { of: self, glob }, self, { item: 'Function' }),
    cls: (self, name) => make('Class', 'bin.cls', { of: self, name }, self),
    at: (self, address) => make('Function', 'bin.at', { of: self, address }, self),
    has: val('bin.has', ['name']),
    symbols: rows('bin.symbols', ['glob']),
    imports: rows('bin.imports', ['glob']),
    exports: rows('bin.exports', ['glob']),
    strings: rows('bin.strings', ['glob']),
    data: (self, where) => make('Data', 'bin.data', { of: self, where }, self),
  })
  const bin = path => make('Binary', 'bin.open', { path })

  define('Class', 'Lazy', {
    fn: (self, name) => make('Function', 'cls.fn', { of: self, name }, self),
    fns: (self, glob = '*') => make('Functions', 'cls.fns', { of: self, glob }, self, { item: 'Function' }),
    vtable: self => make('VTable', 'cls.vtable', { of: self }, self),
  })
  define('VTable', 'Lazy', {
    slot: val('vtable.slot', ['offset']),
    entries: rows('vtable.entries', ['count']),
    address: val('vtable.address'),
  })

  function effectOf(fn) {
    const deref = data => strict('Effect', {
      __effect: data,
      deref: (bytes = 8, options = {}) => deref({ ...data, deref: [...(data.deref || []), { bytes, offset: options.offset || 0 }] }),
    })
    const call = data => strict('Effect', {
      __effect: data,
      arg: n => deref({ ...data, arg: n }),
      reached: () => ({ __effect: data }),
    })
    const f = strict('The function', {
      ret: (options = {}) => ({ __effect: { kind: 'ret', ...options } }),
      out: (n, options = {}) => ({ __effect: { kind: 'out', n, ...options } }),
      call: (name, options = {}) => call({ kind: 'call', name, ...options }),
      vcall: (slot, options = {}) => call({ kind: 'vcall', slot, ...options }),
      store: (address, options = {}) => ({ __effect: { kind: 'store', address: valuePattern(address), ...options } }),
    })
    const out = typeof fn === 'function' ? fn(f) : fn
    if (!out || !out.__effect) throw new BinqError('summarize() needs an effect.', 'For example: f => f.out(1)')
    return out.__effect
  }

  define('Function', 'Lazy', {
    info: val('fn.info'),
    strings: rows('fn.strings', []),
    calls: (self, p) => make('Matches', 'fn.calls', { of: self, pattern: p === undefined ? null : event(eventPattern(p)) }, self, { item: 'Match' }),
    find: (self, p) => make('Matches', 'fn.find', { of: self, pattern: event(eventPattern(p)) }, self, { item: 'Match' }),
    never: (self, p) => make('Value', 'fn.never', { of: self, pattern: event(eventPattern(p)) }, self),
    neverNamed: (self, p) => make('Value', 'fn.neverNamed', { of: self, pattern: event(eventPattern(p)) }, self),
    always: (self, p) => make('Value', 'fn.always', { of: self, pattern: event(eventPattern(p)) }, self),
    branches: rows('fn.branches', []),
    steps: rows('fn.steps', []),
    summarize: (self, effect, options = {}) => {
      const inputs = {}
      for (const name of Object.keys(options.inputs || {})) inputs[name] = value(valuePattern(options.inputs[name]))
      const assume = (options.assume || []).map(([p, n]) => [value(valuePattern(p)), n])
      return make('Summary', 'fn.summarize', { of: self, effect: { __pattern: effectOf(effect) }, inputs, assume, limits: options.limits || null }, self)
    },
  })
  define('Summary', 'Lazy', {
    over: rows('summary.over', ['domain']),
    paths: rows('summary.paths', []),
    output: val('summary.output'),
    equals: val('summary.equals', ['other']),
  })

  // --- tables in data ------------------------------------------------------------------------------
  const type = (data) => Object.freeze({ __type: data })
  const t = strict('t', {
    u8: type({ t: 'u8' }), u16: type({ t: 'u16' }), u32: type({ t: 'u32' }), u64: type({ t: 'u64' }),
    i8: type({ t: 'i8' }), i16: type({ t: 'i16' }), i32: type({ t: 'i32' }), i64: type({ t: 'i64' }),
    ptr: type({ t: 'ptr' }), cstr: type({ t: 'cstr' }), cfstr: type({ t: 'cfstr' }), fn: type({ t: 'fn' }),
    pad: n => type({ t: 'pad', n }), bytes: n => type({ t: 'bytes', n }),
    array: (inner, n) => type({ t: 'array', of: inner.__type, n }),
  })
  const struct = fields => type({ t: 'struct', fields: Object.keys(fields).map(n => {
    if (!fields[n] || !fields[n].__type) throw new BinqError(`Field '${n}' needs a type.`, 'For example: t.u32')
    return [n, fields[n].__type]
  }) })
  define('Data', 'Lazy', {
    array: (self, ty, options = {}) => make('Rows', 'data.array', { of: self, type: ty, count: options.count, bytes: options.bytes,
      until: options.until ? record(options.until, 'Value', self) : null }, self),
    read: (self, ty) => make('Value', 'data.read', { of: self, type: ty }, self),
    address: val('data.address'),
    offset: (self, n) => make('Data', 'data.offset', { of: self, n }, self),
  })

  // --- settings files --------------------------------------------------------------------------------
  define('Doc', 'Lazy', {
    at: (self, ...keys) => make('Doc', 'doc.at', { of: self, keys }, self),
    keys: rows('doc.keys', []),
    rows: rows('doc.rows', []),
    has: val('doc.has', ['key']),
    value: val('doc.value', ['name']),
    sha256: val('doc.sha256'),
    same: val('doc.same', ['other']),
  })
  define('Ppd', 'Doc', { choices: rows('ppd.choices', ['option']), constraints: rows('ppd.constraints', []) })
  define('Text', 'Doc', {
    capture: val('text.capture', ['regex']), all: rows('text.all', ['regex']),
    has: val('text.has', ['regex']), between: (self, a, b) => make('Text', 'text.between', { of: self, from: a, to: b }, self),
  })
  const doc = strict('doc', {
    plist: path => make('Doc', 'doc.open', { path, format: 'plist' }),
    json: path => make('Doc', 'doc.open', { path, format: 'json' }),
    xml: path => make('Doc', 'doc.open', { path, format: 'xml' }),
    ppd: path => make('Ppd', 'doc.open', { path, format: 'ppd' }),
    text: path => make('Text', 'doc.open', { path, format: 'text' }),
    list: (path, glob = '*') => make('Rows', 'doc.list', { path, glob }),
  })

  // --- formulas and oracles ----------------------------------------------------------------------------
  define('Formula', 'Lazy', {
    equals: val('formula.equals', ['other']),
    over: rows('formula.over', ['domain']),
    against: (self, oracle) => make('Comparison', 'formula.against', { of: self, oracle }, self),
  })
  define('Comparison', 'Lazy', { samples: (self, n, options = {}) => make('Value', 'comparison.samples', { of: self, n, seeds: options.seeds || [1] }, self) })
  define('Oracle', 'Lazy', { ask: val('oracle.ask', ['input']), image: val('oracle.image', ['options']), samples: val('oracle.samples', ['n', 'seed']) })
  const sym = strict('sym', {
    fn: (bits, fn) => {
      const fields = {}
      const inputs = new Proxy(fields, { get(_, name) {
        if (typeof name === 'symbol') return undefined
        if (!(name in bits)) return unknown('The formula', name, () => Object.keys(bits))
        return make('Value', 'sym.input', { name }, null, { lambda: true })
      } })
      return make('Formula', 'sym.fn', { bits, body: fn(inputs) })
    },
  })
  const oracle = strict('oracle', {
    color: (mode, options = {}) => make('Oracle', 'oracle.color', { mode, options }),
    engine: (command, options = {}) => make('Oracle', 'oracle.engine', { command, options }),
  })

  // --- claims --------------------------------------------------------------------------------------------
  const addStep = (self, step) => { const n = raw(self); return make('Claim', 'claim', { ...n.args, steps: [...n.args.steps, step] }, self) }
  define('Claim', 'Lazy', {
    step: (self, name, of, options = {}) => {
      for (const o of Object.keys(options)) if (o !== 'expect') throw unknownName('A step', o, ['expect'])
      return addStep(self, { name, of, ...('expect' in options ? { expect: options.expect, checks: true } : { checks: false }) })
    },
    observed: (self, name, evidence) => addStep(self, { name, basis: 'observed', evidence: evidence || null }),
    stated: (self, name, source) => addStep(self, { name, basis: 'stated', evidence: source || null }),
    missing: (self, text) => { const n = raw(self); return make('Claim', 'claim', { ...n.args, missing: [...n.args.missing, text] }, self) },
  })
  const claim = name => make('Claim', 'claim', { name, steps: [], missing: [] })
  claim.suite = (name, claims) => make('Value', 'suite', { name, claims: Array.isArray(claims) ? claims : Object.values(claims) })

  // --- parameters -----------------------------------------------------------------------------------------
  const ask_param = (kind, name, options) => {
    if (typeof name !== 'string') throw new BinqError('A parameter needs a name.')
    if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options)))
      throw new BinqError(`param.${kind}('${name}', ...) takes its options as an object.`, `Write param.${kind}('${name}', {value: ${JSON.stringify(options)}}).`)
    return ask({ do: 'param', kind, name, options })
  }
  const param = strict('param', {
    slider: (name, options) => ask_param('slider', name, options),
    choice: (name, choices, options = {}) => ask_param('choice', name, { choices, ...options }),
    toggle: (name, options = {}) => ask_param('toggle', name, options),
    text: (name, options = {}) => ask_param('text', name, options),
    file: (name, options = {}) => ask_param('file', name, options),
  })

  // --- fragments --------------------------------------------------------------------------------------------
  function fragment(name, parts = {}, extensions = []) {
    const tables = {}
    for (const [kind, build] of extensions) {
      const methods = typeof build === 'function' ? build(parts) : build
      for (const m of Object.keys(methods)) {
        if (lookup(kind, m)) throw new BinqError(`Fragment '${name}' would replace ${kind}.${m}().`, 'Choose another name.')
        if (tables[kind] && tables[kind][m]) throw new BinqError(`Fragment '${name}' defines ${kind}.${m}() twice.`)
      }
      tables[kind] = { ...(tables[kind] || {}), ...methods }
    }
    return Object.freeze({
      ...parts, name, tables,
      extend: (kind, build) => {
        if (!kinds[kind]) throw unknownName('binq', kind, Object.keys(kinds))
        return fragment(name, parts, [...extensions, [kind, build]])
      },
      with: more => fragment(name, { ...parts, ...more }, extensions),
    })
  }

  // --- byte layouts ---------------------------------------------------------------------------------------------
  class Bytes {
    constructor(list) { this.list = list; Object.freeze(this) }
    get length() { return this.list.length }
    hex() { return this.list.map(b => b.toString(16).padStart(2, '0')).join('') }
    concat(other) { return new Bytes([...this.list, ...other.list]) }
    slice(a, b) { return new Bytes(this.list.slice(a, b)) }
    equals(other) { return this.hex() === other.hex() }
    toJSON() { return this.hex() }
    static of(x) {
      if (x instanceof Bytes) return x
      if (typeof x === 'string') return new Bytes((x.match(/../g) || []).map(h => parseInt(h, 16)))
      return new Bytes([...x])
    }
  }

  const field = (size, signed, little, options = {}) => ({
    size, options,
    check(name, n) {
      if (typeof n === 'bigint') n = Number(n)
      if (!Number.isInteger(n)) throw new BinqError(`${name} = ${n} isn't a whole number.`)
      const top = 2 ** (8 * size - (signed ? 1 : 0))
      const lo = options.min ?? (signed ? -top : 0), hi = options.max ?? top - 1
      if (options.choices) { if (!options.choices.includes(n)) throw new BinqError(`${name} = ${n} isn't one of ${options.choices.join(', ')}.`) }
      else if (n < lo || n > hi) throw new BinqError(`${name} = ${n} is outside ${lo}..${hi}.`)
      return n
    },
    start() { return options.value ?? (options.choices ? options.choices[0] : Math.max(0, options.min ?? 0)) },
    write(n) {
      let big = BigInt.asUintN(8 * size, BigInt(n))
      const out = []
      for (let i = 0; i < size; i++) { out.unshift(Number(big & 255n)); big >>= 8n }
      return little ? out.reverse() : out
    },
    read(list) {
      let big = 0n
      for (const b of little ? [...list].reverse() : list) big = (big << 8n) | BigInt(b)
      return Number(signed ? BigInt.asIntN(8 * size, big) : big)
    },
  })

  function layout(prefix, fields, describe) {
    const names = Object.keys(fields)
    const size = prefix.length + names.reduce((n, f) => n + fields[f].size, 0)
    const offsets = () => { let at = 0; const out = {}; for (const n of names) { out[n] = at; at += fields[n].size } return out }
    const self = {
      size, fields, names, offsets,
      encode(values = {}) {
        for (const n of Object.keys(values)) if (!names.includes(n)) throw unknownName('This layout', n, names)
        return new Bytes([...prefix, ...names.flatMap(n => fields[n].write(fields[n].check(n, values[n] ?? fields[n].start())))])
      },
      decode(bytes) {
        const list = Bytes.of(bytes).list
        if (list.length !== size) throw new BinqError(`Expected ${size} bytes, found ${list.length}.`)
        prefix.forEach((b, i) => { if (list[i] !== b) throw new BinqError(`Byte ${i} is ${list[i]}, expected ${b}.`) })
        let at = prefix.length
        const out = {}
        for (const n of names) { out[n] = fields[n].read(list.slice(at, at + fields[n].size)); at += fields[n].size }
        return out
      },
      variant(change) { return describe(change(edit(fields)).fields) },
      /** The first byte where two layouts give a field a different meaning. */
      diff(other) {
        const a = owners(self), b = owners(other)
        for (let i = 0; i < Math.max(a.length, b.length); i++)
          if ((a[i] || []).join() !== (b[i] || []).join()) return { byte: i, ours: a[i] ? a[i][0] : null, theirs: b[i] ? b[i][0] : null }
        return null
      },
      /** Bytes that mean different things under two layouts. */
      distinguish(other, { change, value: n }) {
        const bytes = self.encode({ [change]: n }), base = self.encode()
        const moved = l => { const x = l.decode(bytes), y = l.decode(base), out = {}; for (const k of l.names) if (x[k] !== y[k]) out[k] = x[k]; return out }
        return { bytes, underOurs: moved(self), underTheirs: moved(other) }
      },
    }
    return strict('This layout', self)
  }
  const owners = l => l.names.flatMap(n => Array.from({ length: l.fields[n].size }, (_, i) => [n, i]))
  function edit(fields) {
    const change = list => edit(Object.fromEntries(list))
    const need = n => { if (!(n in fields)) throw unknownName('This layout', n, Object.keys(fields)) }
    return {
      fields,
      remove: n => { need(n); return change(Object.entries(fields).filter(([k]) => k !== n)) },
      replace: (n, f) => { need(n); return change(Object.entries(fields).map(([k, x]) => k === n ? [k, f] : [k, x])) },
      rename: (n, m) => { need(n); return change(Object.entries(fields).map(([k, x]) => k === n ? [m, x] : [k, x])) },
      add: (n, f) => change([...Object.entries(fields), [n, f]]),
    }
  }
  const ascii = s => [...s].map(c => c.charCodeAt(0))
  const codec = strict('codec', {
    u8: o => field(1, false, false, o), i8: o => field(1, true, false, o),
    u16be: o => field(2, false, false, o), u16le: o => field(2, false, true, o), i16be: o => field(2, true, false, o),
    u32be: o => field(4, false, false, o), u32le: o => field(4, false, true, o), i32be: o => field(4, true, false, o),
    u64be: o => field(8, false, false, o),
    command: (cls, name, fields) => {
      const size = Object.values(fields).reduce((n, f) => n + f.size, 0)
      const prefix = [0x1b, ...ascii(cls), size & 255, size >> 8 & 255, size >> 16 & 255, size >>> 24, ...ascii(name)]
      return layout(prefix, fields, f => codec.command(cls, name, f))
    },
    layout: fields => layout([], fields, f => codec.layout(f)),
  })

  // --- print jobs --------------------------------------------------------------------------------------------------
  define('Stream', 'Lazy', {
    commands: rows('stream.commands', []),
    before: (self, name, bytes) => make('Stream', 'stream.insert', { of: self, where: 'before', name, bytes: Bytes.of(bytes) }, self),
    after: (self, name, bytes) => make('Stream', 'stream.insert', { of: self, where: 'after', name, bytes: Bytes.of(bytes) }, self),
    replace: (self, name, bytes) => make('Stream', 'stream.replace', { of: self, name, bytes: Bytes.of(bytes) }, self),
    preserve: (self, what) => make('Stream', 'stream.preserve', { of: self, what }, self),
    get: val('stream.get', ['name']),
    sha256: val('stream.sha256'),
    write: (self, path) => ask({ do: 'write', plan: planOf(self), path }),
  })
  const stream = strict('stream', { read: path => make('Stream', 'stream.read', { path }) })

  // --- printer --------------------------------------------------------------------------------------------------------
  function session(uri, fn) {
    const step = (what, more = {}) => ask({ do: 'session', what, uri, ...more })
    const job = id => strict('Job', {
      id,
      status: () => step('job', { id }),
      cancel: () => step('cancel', { id }),
      until: (test, { seconds = 60, every = 2 } = {}) => {
        for (let waited = 0; waited <= seconds; waited += every) {
          const s = step('job', { id })
          if (test(s)) return s
          step('sleep', { seconds: every })
        }
        throw new BinqError(`Job ${id} did not get there in ${seconds} seconds.`)
      },
    })
    return fn(strict('Printer', {
      status: () => step('status'),
      jobs: () => step('jobs'),
      print: (path, options = {}) => {
        const about = step('check', { path })
        if (typeof options.confirm !== 'function') throw new BinqError('print() needs a confirm function.', 'For example: {confirm: job => job.bytes < 20e6}')
        if (options.confirm(about) !== true) throw new BinqError('Printing was not confirmed.')
        return job(step('print', { path, media: options.media || null }).id)
      },
    }))
  }

  // --- other -------------------------------------------------------------------------------------------------------------
  const modules = {}
  const transform = { fn: text => text }      // a host that extends binq may change module source (ninq rewrites operators)
  function require(path) {
    const file = ask({ do: 'require', path, from: require.stack[require.stack.length - 1] || null })
    if (!modules[file.path]) {
      const module = { exports: {} }
      modules[file.path] = module
      require.stack.push(file.path)
      try { (0, eval)(`(function (module, exports, require) {${transform.fn(file.text, file.path)}\n})\n//# sourceURL=${file.path}`)(module, module.exports, require) }
      finally { require.stack.pop() }
    }
    return modules[file.path].exports
  }
  require.stack = []

  const report = (x, options = {}) => ask({ do: 'report', plan: planOf(x), name: options.name || null })
  const log = (...xs) => ask({ do: 'log', text: xs.map(x => typeof x === 'string' ? x : JSON.stringify(raw(x) ? x.run() : x, pack)).join(' ') })

  Object.assign(global, { bin, code, v, $, t, struct, doc, sym, oracle, claim, param, fragment, live, codec, stream, session, require, report, log, Bytes, BinqError,
    facts: x => make('Value', 'facts', { of: x }), console: { log } })

  // A host that builds on binq (ninq) asks for the parts it extends, before any script runs.
  if (global.__keep_internals) {
    global.__binq_internals = { define, make, wrap, raw, ask, planOf, record, pattern, value, event, valuePattern, eventPattern, kinds, lookup,
      strict, unknown, unknownName, BinqError, live, liveTable, Bytes, require, modules, transform, layout, codec, effectOf, rows, val }
    delete global.__keep_internals
  }
})(globalThis)
