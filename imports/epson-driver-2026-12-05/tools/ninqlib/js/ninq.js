'use strict'
/* ninq's JavaScript side: binq's grammar, plus whole-binary words, listings,
 * types, annotations, evidence, comparison, projects and actions.
 *
 * Like binq's prelude, nothing here analyzes anything. It builds plans and
 * asks Python, through the same single door.
 */
;(function (global) {
  // what newer JavaScript has and this engine doesn't: scripts (and agents) reach for these first
  const fill = (proto, name, fn) => { if (!proto[name]) Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true }) }
  const at = function (n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return n < 0 || n >= this.length ? undefined : this[n] }
  for (const T of [Array, String, Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array]) fill(T.prototype, 'at', at)
  for (const T of [Array, Uint8Array]) {
    fill(T.prototype, 'findLast', function (f, self) { for (let i = this.length - 1; i >= 0; i--) if (f.call(self, this[i], i, this)) return this[i] })
    fill(T.prototype, 'findLastIndex', function (f, self) { for (let i = this.length - 1; i >= 0; i--) if (f.call(self, this[i], i, this)) return i; return -1 })
  }
  fill(Array.prototype, 'toSorted', function (f) { return [...this].sort(f) })
  fill(Array.prototype, 'toReversed', function () { return [...this].reverse() })
  fill(Object, 'hasOwn', (o, k) => Object.prototype.hasOwnProperty.call(o, k))
  fill(Object, 'groupBy', (xs, f) => { const out = {}; let i = 0; for (const x of xs) (out[f(x, i++)] ||= []).push(x); return out })

  const I = global.__binq_internals
  delete global.__binq_internals
  const { define, make, wrap, raw, ask, planOf, record, pattern, value, event, valuePattern, eventPattern, kinds, strict, unknown,
    unknownName, BinqError, live, transform, rows, val } = I

  // --- operators (see rewrite.js) ---------------------------------------------------------------------
  const isLazy = x => {
    if (x === null || (typeof x !== 'object' && typeof x !== 'function')) return false
    if (global.__ninq_param_refs && global.__ninq_param_refs.has(x)) return false     // a parameter is its value in plain code
    try { const n = raw(x); return !!(n && typeof n === 'object' && 'op' in n && 'kind' in n) } catch (e) { return false }
  }
  const NAMES = { '===': 'eq', '==': 'eq', '!==': 'ne', '!=': 'ne', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge', '-': 'sub', '*': 'mul',
    '/': 'div', '%': 'mod', '&': 'and', '|': 'or', '^': 'xor', '<<': 'shl', '>>': 'shr', '>>>': 'shr' }
  const from = (...xs) => xs.find(isLazy)
  function plainOp(op, a, b) {
    switch (op) {
      case '===': return a === b; case '!==': return a !== b; case '==': return a == b; case '!=': return a != b
      case '<': return a < b; case '<=': return a <= b; case '>': return a > b; case '>=': return a >= b
      case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b
      case '&': return a & b; case '|': return a | b; case '^': return a ^ b; case '<<': return a << b; case '>>': return a >> b; case '>>>': return a >>> b
    }
  }
  global.__op = (op, a, b) => {
    if (!isLazy(a) && !isLazy(b)) return plainOp(op, a, b)
    return make('Value', op === '+' ? 'value.plus' : 'value.' + NAMES[op], { of: a, args: [b] }, from(a, b))
  }
  global.__logic = (op, a, right) => {
    if (!isLazy(a)) return op === '&&' ? (a ? right() : a) : op === '||' ? (a ? a : right()) : (a ?? right())
    return make('Value', 'value.logic', { op, of: a, other: right() }, a)
  }
  // template literals: plain text, or a recorded concatenation when a part comes from a plan
  global.__tpl = (strings, values) => {
    if (!values.some(isLazy)) return strings.reduce((out, s, i) => out + String(values[i - 1]) + s)
    let out = strings[0]
    values.forEach((v, i) => { out = global.__op('+', global.__op('+', out, v), strings[i + 1]) })
    return out
  }
  global.__not = x => isParamRef(x) ? !x.value : isLazy(x) ? make('Value', 'value.not', { of: x, args: [] }, x) : !x
  global.__neg = x => isLazy(x) ? make('Value', 'value.sub', { of: 0, args: [x] }, x) : -x
  global.__cond = (test, yes, no) => isLazy(test) ? make('Value', 'value.choose', { of: test, yes: yes(), no: no() }, test) : (test ? yes() : no())
  const isParamRef = x => !!(x && global.__ninq_param_refs && global.__ninq_param_refs.has(x))
  global.__test = x => {
    if (isParamRef(x)) throw new BinqError(`This 'if' tests the parameter ${x.name} itself, which is always there.`, `Use its .value here: if (${x.name}.value).`)
    if (!isLazy(x)) return x
    if (raw(x).op === 'param')
      throw new BinqError("This 'if' decides while the plan is being built, but a parameter is a value in the plan.", 'Use its .value here, for example if (install.value).')
    throw new BinqError("This 'if' decides now, but its value is only known when the plan runs.", 'Use .run() to get the value first, or choose inside the plan with a ? b : c.')
  }
  transform.fn = (text, path) => global.__ninq_rewrite(text, !!path)
  global.__ninq_module = name => {
    const m = (global.__ninq_modules || {})[name]
    if (!m) throw new BinqError(`There is no module '${name}'.`, 'Modules: ' + Object.keys(global.__ninq_modules || {}).join(', ') + '.')
    return new Proxy(m, { get(t, k) {
      if (typeof k === 'symbol' || k in t) return t[k]
      const near = Object.keys(t).map(o => [o, o.toLowerCase() === String(k).toLowerCase() ? 0 : 9]).sort((a, b) => a[1] - b[1])[0]
      throw new BinqError(`${name} has no export '${String(k)}'.` + (near && near[1] === 0 ? ` Did you mean ${near[0]}?` : ''), 'It has: ' + Object.keys(t).join(', ') + '.')
    } })
  }
  global.__ninq_default = m => (m && Object.prototype.hasOwnProperty.call(m, 'default') ? m.default : m)

  // --- parameters: one kind for scripts, grammars and plans ---------------------------------------------------------
  // param.<kind>(name, { value, label, doc, … }) declares a control. Reading .value (or using the parameter in a grammar)
  // reads the bench's current value where it is read: a tile that reads it is built again when it changes, and a script
  // only runs again if the script itself read it. In a plan, a parameter is a value of the plan (taken when it's used).
  const PARAM_REFS = global.__ninq_param_refs = new WeakSet()
  const PARAMS = global.__ninq_params = global.__ninq_params || {}
  const KINDS = ['slider', 'number', 'hex', 'choice', 'toggle', 'text', 'file']
  function coerce(kind, v) {
    if (v === undefined || v === null) return v
    if (kind === 'hex' || kind === 'number' || kind === 'slider') {
      if (typeof v === 'number') return v
      const t = String(v).trim()
      const n = /^-?0x[0-9a-f]+$/i.test(t) ? (t.startsWith('-') ? -parseInt(t.slice(1), 16) : parseInt(t, 16)) : Number(t)
      return Number.isFinite(n) ? n : v
    }
    if (kind === 'toggle') return v === true || v === 'true'
    return v
  }
  function paramRef(kind, name, options) {
    if (typeof name !== 'string') throw new BinqError('A parameter needs a name.')
    if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options)))
      throw new BinqError(`param.${kind}('${name}', ...) takes its options as an object.`, `Write param.${kind}('${name}', { value: ${JSON.stringify(options)} }).`)
    const o = { ...(options || {}) }
    if (kind === 'hex' && typeof o.value === 'number') o.value = '0x' + o.value.toString(16)
    const declared = coerce(kind, ask({ do: 'fmt_param', kind, name, options: o }))
    const now = () => {
      let v
      try { v = typeof global.__ninq_param === 'function' ? global.__ninq_param(name) : undefined } catch (e) { v = undefined }
      return v === undefined || v === null ? declared : coerce(kind, v)
    }
    const node = () => raw(make('Value', 'param', { name, value: now() }))
    const target = { kind, name }
    const ref = new Proxy(target, {
      get(t, k) {
        if (k === 'value') return now()
        if (k === 'name') return name
        if (k === 'kind') return kind
        if (k === '__node') return node()                     // in a plan: the value now (and the read is tracked)
        if (k === '__fmt_param') return true
        if (k === Symbol.toPrimitive) return () => now()
        if (typeof k === 'symbol' || QUIET_KEYS.has(k)) return undefined
        if (k === 'toJSON') return () => now()
        return wrap(node())[k]                                  // plan methods: .gt(3), .add(1) …
      },
      set() { throw new BinqError(`A parameter can't be changed from the script: ${name} is set from the bench's controls (or --param ${name}=…).`) },
    })
    PARAM_REFS.add(ref)
    PARAMS[name] = ref
    return ref
  }
  const QUIET_KEYS = new Set(['then', 'inspect', 'constructor', 'valueOf', 'toString', 'prototype', '$$typeof', 'nodeType', 'asymmetricMatch'])
  const param = new Proxy({
    slider: (name, options) => paramRef('slider', name, options),
    number: (name, options) => paramRef('number', name, options),
    hex: (name, options) => paramRef('hex', name, options),
    choice: (name, choices, options = {}) => {
      if (!Array.isArray(choices)) throw new BinqError(`param.choice('${name}', [choices], { value }): the choices are a list.`)
      return paramRef('choice', name, { choices, ...options })
    },
    toggle: (name, options) => paramRef('toggle', name, options),
    text: (name, options) => paramRef('text', name, options),
    file: (name, options) => paramRef('file', name, options),
  }, {
    get(t, k) {
      if (typeof k === 'symbol' || Object.prototype.hasOwnProperty.call(t, k)) return t[k]
      if (QUIET_KEYS.has(k) || k === 'toJSON') return undefined
      const near = KINDS.find(x => x.toLowerCase() === String(k).toLowerCase()) || { int: 'number', integer: 'number', float: 'number', bool: 'toggle', boolean: 'toggle', string: 'text', select: 'choice', range: 'slider', address: 'hex' }[k]
      throw new BinqError(`There is no param.${String(k)}.${near ? ` Did you mean param.${near}?` : ''}`, `Parameters: ${KINDS.map(x => 'param.' + x).join(', ')}; each is param.kind(name, { value, … }).`)
    },
    set() { throw new BinqError("param can't be changed.") },
  })

  // --- values ---------------------------------------------------------------------------------------------
  Object.assign(kinds.Value.methods, {
    origin: (self, options = {}) => make('Rows', 'value.origin', { of: self, depth: options.depth || 3 }, self),
    canBe: (self, x) => make('Value', 'value.canBe', { of: self, x }, self),
    var: self => self,
    rename: (self, name, meta = {}) => annot('rename-value', self, { name }, meta),
    retype: (self, type, meta = {}) => annot('type-value', self, { type }, meta),
    requires: (self, answer, options = {}) => gate(self, answer, options),
  })
  // x.name on a value is a column; calling it as a method gets a message instead of 'not a function'
  for (const kind of Object.keys(kinds)) {
    const fallback = kinds[kind].fallback
    if (!fallback) continue
    kinds[kind].fallback = (self, name) => {
      const column = fallback(self, name)
      return new Proxy(function column() {}, {
        apply() {
          const methods = []
          for (let k = kind; k; k = kinds[k].parent) methods.push(...Object.keys(kinds[k].methods))
          throw new BinqError(`A ${kind} has no method ${name}(); .${name} here would be a column.`,
            name in kinds.Rows.methods ? 'Rows methods work on lists: use a list (such as .fields of a layout run with .run()), or .col() first.' : 'Methods: ' + [...new Set(methods)].sort().join(', '))
        },
        get: (target, key) => column[key],
        has: (target, key) => key in column,
      })
    }
  }

  // select('name', ...) is a common slip: binq's select takes a lambda, pick takes columns
  for (const m of ['select', 'map', 'where']) {
    const original = kinds.Rows.methods[m]
    kinds.Rows.methods[m] = (self, fn, ...more) => {
      if (typeof fn === 'string') throw new BinqError(`${m}() takes a lambda, not a column name.`, `To keep columns, write .pick(${[fn, ...more].map(x => JSON.stringify(x)).join(', ')})`)
      return original(self, fn, ...more)
    }
  }
  Object.assign(kinds.Lazy.methods, {
    requires: (self, answer, options = {}) => gate(self, answer, options),
    explain: self => make('Value', 'explain', { of: self }, self),
  })
  function gate(self, answer, options) {
    for (const o of Object.keys(options)) if (!['atLeast', 'missing'].includes(o)) throw unknownName('requires() options', o, ['atLeast', 'missing'])
    if (options.atLeast && !['stated', 'observed', 'tested', 'static', 'proved'].includes(options.atLeast))
      throw unknownName('A basis', options.atLeast, ['stated', 'observed', 'tested', 'static', 'proved'])
    return make(raw(self).kind, 'requires', { of: self, answer, atLeast: options.atLeast || null, missing: options.missing || null }, self, { item: raw(self).item })
  }

  // --- whole binaries ---------------------------------------------------------------------------------------
  const LEVELS = ['asm', 'llil', 'mlil', 'hlil']
  const level = (l, options = {}) => {
    if (!LEVELS.includes(l)) throw unknownName('IL levels', l, LEVELS)
    return { level: l, ssa: !!options.ssa }
  }
  function typesOf(self) {
    return strict('types', {
      declare: (c, meta = {}) => {          // usable at once in this run; the returned action keeps it in the layer
        if (typeof c !== 'string') throw new BinqError('types.declare() needs C declarations as text.', "For example: types.declare('struct S { int a; };')")
        ask({ do: 'types_declare', c })
        return annot('types', self, { c }, meta)
      },
      get: name => make('Value', 'types.get', { of: self, name }, self),
      refs: (type, field) => make('Rows', 'types.refs', { of: self, type, field }, self),
    })
  }
  Object.assign(kinds.Binary.methods, {
    calls: (self, p) => make('Matches', 'bin.calls', { of: self, pattern: event(eventPattern(p)) }, self, { item: 'Match' }),
    refs: (self, target) => make('Rows', 'bin.refs', { of: self, target: refTarget(target) }, self),
    fieldRefs: (self, type, field) => make('Rows', 'types.refs', { of: self, type, field }, self),
    callgraph: (self, options = {}) => graph(self, options),
    compare: (self, other, options = {}) => make('Compare', 'bin.compare', { of: self, other, match: options.match || ['name', 'hash', 'similarity'] }, self),
    annotations: (self, options = {}) => make('Rows', 'layer.list', { of: self, layer: options.layer || null }, self),
    translate: (self, address) => make('Value', 'bin.translate', { of: self, address }, self),
  })
  kinds.Binary.fallback = (self, name) => {
    if (name === 'types') return typesOf(self)
    return unknown('Binary', name, () => [...Object.keys(kinds.Binary.methods), ...Object.keys(kinds.Lazy.methods), 'types'])
  }
  function refTarget(target) {
    if (typeof target === 'number' || typeof target === 'bigint') return { address: target }
    if (typeof target === 'string') return { symbol: target }
    if (target && target.__pattern && target.__pattern.p === 'string') return { text: target.__pattern.text }
    throw new BinqError('refs() needs a symbol name, an address, or v.text(...).')
  }

  define('Compare', 'Rows', {
    counts: val('compare.counts'),
    fn: (self, name) => make('Value', 'compare.fn', { of: self, name }, self),
  })

  function graph(self, options, edges = {}) {
    const g = { ...edges }
    const sel = s => typeof s === 'string' ? { name: s } : { fn: record(s, 'Function', self) }
    return strict('Callgraph', {
      from: s => graph(self, options, { ...g, from: sel(s) }),
      to: s => graph(self, options, { ...g, to: sel(s) }),
      paths: (o = {}) => make('Rows', 'graph.paths', { of: self, from: g.from || null, to: g.to || null, max: o.max || 10, depth: o.depth || 12 }, self),
      edges: () => make('Rows', 'graph.edges', { of: self }, self),
    })
  }

  Object.assign(kinds.Function.methods, {
    callers: rows('fn.callers', []),
    callees: rows('fn.callees', []),
    il: (self, l, options) => make('Rows', 'fn.il', { of: self, ...level(l, options) }, self),
    hlil: (self) => make('Rows', 'fn.il', { of: self, level: 'hlil', ssa: false }, self),
    rename: (self, name, meta = {}) => annot('rename', self, { name }, meta),
    comment: (self, text, meta = {}) => annot('comment', self, { text }, meta),
    tag: (self, name, meta = {}) => annot('tag', self, { name }, meta),
    retype: (self, type, meta = {}) => annot('type-fn', self, { type }, meta),
    never: (self, p, options = {}) => make('Value', 'fn.never', { of: self, pattern: event(eventPattern(p)), through: options.through || null }, self),
  })
  const FN_COLUMNS = ['name', 'address', 'size', 'short', 'class', 'binary']
  kinds.Function.fallback = (self, name) => FN_COLUMNS.includes(name)
    ? make('Value', 'value.prop', { of: self, name }, self)
    : unknown('Function', name, () => [...Object.keys(kinds.Function.methods), ...Object.keys(kinds.Lazy.methods), ...FN_COLUMNS])
  Object.assign(kinds.Match.methods, {
    il: (self, l, options) => make('Rows', 'match.il', { of: self, ...level(l, options) }, self),
    comment: (self, text, meta = {}) => annot('comment', self, { text }, meta),
    tag: (self, name, meta = {}) => annot('tag', self, { name }, meta),
    target: self => make('Value', 'match.target', { of: self }, self),
  })
  Object.assign(kinds.Matches.methods, {
    tag: (self, name, meta = {}) => annot('tag', self, { name }, meta),
  })
  Object.assign(kinds.Data.methods, {
    // the bytes at a symbol, read as a C type: data('COMMANDS').read('struct command', { count: 5 })
    read: (self, c, options = {}) => make('Rows', 'data.as', { of: self, c, count: options.count, bytes: options.bytes }, self),
  })

  // --- annotations -----------------------------------------------------------------------------------------
  // A change to the annotation layer. In a plan it is proposed; --apply writes it. Inside edit() it is applied now.
  let editing = null
  function annot(kind, target, data, meta) {
    if (meta === null || typeof meta !== 'object') throw new BinqError('Annotation details go in an object.', "For example: {by: 'wesen', why: '...', confidence: 0.9}")
    for (const k of Object.keys(meta)) if (!['by', 'why', 'confidence', 'basis', 'layer'].includes(k)) throw unknownName('Annotation details', k, ['by', 'why', 'confidence', 'basis', 'layer'])
    const node = make('Action', 'annotate', { kind, target, ...data, meta }, target)
    return editing ? editing(node) : node
  }

  // --- actions ------------------------------------------------------------------------------------------------
  define('Action', 'Lazy', {})
  const action = (op, args) => make('Action', op, args)
  const emitter = format => (path, content, options = {}) => {
    if (typeof path !== 'string') throw new BinqError(`emit.${format}() needs a path first.`)
    const isLayout = content && !isLazy(content) && typeof content.offsets === 'function' && typeof content.encode === 'function'
    if ((format === 'python' || format === 'c') && !isLayout) throw new BinqError(`emit.${format}() writes a byte layout.`, "Give it one from codec.command(...) or codec.layout(...).")
    return action('emit', { format, path, content: isLayout ? global.__layoutData(content) : content, options })
  }
  const emit = strict('emit', {
    json: emitter('json'), text: emitter('text'), markdown: emitter('markdown'), python: emitter('python'), c: emitter('c'),
  })
  // a layout from codec.command / codec.layout is plain JavaScript; give Python its description
  global.__layoutData = l => ({ size: l.size, offsets: l.offsets(), names: l.names,
    fields: l.names.map(n => ({ name: n, size: l.fields[n].size, options: l.fields[n].options })),
    prefix: [...l.encode().list.slice(0, l.size - l.names.reduce((s, n) => s + l.fields[n].size, 0))],
    sample: l.encode().hex() })

  function patchOf(target, changes = [], checks = [], gates = [], out = null) {
    const self = {
      at: where => strict('Patch.at', {
        ret: (n = 0) => patchOf(target, [...changes, { where, kind: 'ret', value: n }], checks, gates, out),
        nop: (count = 1) => patchOf(target, [...changes, { where, kind: 'nop', count }], checks, gates, out),
        bytes: hex => patchOf(target, [...changes, { where, kind: 'bytes', hex }], checks, gates, out),
        jump: to => patchOf(target, [...changes, { where, kind: 'jump', to }], checks, gates, out),
      }),
      verify: fn => {
        if (typeof fn !== 'function') throw new BinqError('verify() needs a function of the patched binary.', "For example: p => p.fn('f').never(code.call('g'))")
        const copy = make('Binary', 'patch.binary', { target, changes })
        return patchOf(target, changes, [...checks, fn(copy)], gates, out)
      },
      requires: (answer, options = {}) => patchOf(target, changes, checks, [...gates, { answer, atLeast: options.atLeast || null, missing: options.missing || null }], out),
      write: path => patchOf(target, changes, checks, gates, path),
    }
    if (!out) return strict('Patch', self)
    const node = action('patch', { target, changes, checks, gates, path: out })
    return node
  }
  const patch = target => {
    if (!isLazy(target) || raw(target).kind !== 'Binary') throw new BinqError('patch() needs a binary.', "For example: patch(bin('epson:rastertoescpII').arch('arm64'))")
    return patchOf(target)
  }
  const install = (source, options = {}) => {
    if (!options.to) throw new BinqError('install() needs {to: path}.')
    return action('install', { source, to: options.to, backup: options.backup !== false })
  }

  const show = strict('show', {
    highlight: (x, options = {}) => annot('highlight', x, { color: options.color || 'red' }, {}),
    note: (x, text) => annot('note', x, { text }, {}),
    table: (x, name, rows) => {
      if (typeof name !== 'string' || rows === undefined) throw new BinqError('show.table() needs where, a title and rows.', "For example: show.table(fn, 'Settings', rows)")
      return annot('table', x, { name, rows }, {})
    },
  })

  const askUser = (question, options = {}) => make('Value', 'ask.user', { question, id: options.id || null, choices: options.choices || null })
  const askNs = strict('ask', { user: askUser })

  function experiment(name, parts = {}) {
    return strict('Experiment', {
      between: (ours, theirs) => experiment(name, { ...parts, ours, theirs }),
      design: d => experiment(name, { ...parts, design: d }),
      run: fn => experiment(name, { ...parts, run: live(fn) }),
      observe: q => {
        if (!parts.ours || !parts.design) throw new BinqError('An experiment needs .between(ours, theirs) and .design({...}) before .observe().')
        const test = parts.ours.distinguish(parts.theirs, parts.design)
        return action('experiment', { name, test: { bytes: test.bytes.hex(), underOurs: test.underOurs, underTheirs: test.underTheirs },
          run: parts.run || null, observe: q })
      },
    })
  }

  // --- evidence -----------------------------------------------------------------------------------------------
  define('Crash', 'Lazy', {
    bind: (self, target) => make('Crash', 'crash.bind', { of: self, target }, self),
    exception: val('crash.exception'),
    thread: (self, which = 'crashed') => make('Thread', 'crash.thread', { of: self, which }, self),
    frame: (self, n) => make('Frame', 'thread.frame', { of: make('Thread', 'crash.thread', { of: self, which: 'crashed' }, self), n }, self),
  })
  define('Thread', 'Lazy', {
    frames: (self) => make('Rows', 'thread.frames', { of: self }, self, { item: 'Frame' }),
    frame: (self, n) => make('Frame', 'thread.frame', { of: self, n }, self),
    regs: val('thread.regs'),
  })
  define('Frame', 'Value', {
    match: (self, p) => make('Match', 'frame.match', { of: self, pattern: event(eventPattern(p)) }, self),
    arg: (self, n) => make('Value', 'frame.arg', { of: self, n }, self),
  }, { fallback: (self, name) => make('Value', 'value.prop', { of: self, name }, self) })
  const evidence = strict('evidence', {
    ips: path => make('Crash', 'crash.open', { path }),
  })

  // --- projects ------------------------------------------------------------------------------------------------
  define('Project', 'Lazy', {
    bin: (self, name) => make('Binary', 'project.bin', { of: self, name }, self),
    binaries: rows('project.binaries', []),
    arch: (self, name) => make('Project', 'project.arch', { of: self, name }, self),
    callgraph: (self, options = {}) => graph(self, options),
    links: rows('project.links', []),
  })
  const project = spec => make('Project', 'project.open', { spec: Array.isArray(spec) ? spec : [spec] })

  // --- immediate modes -----------------------------------------------------------------------------------------
  function edit(target, options, fn) {
    if (typeof options === 'function') { fn = options; options = {} }
    if (typeof fn !== 'function') throw new BinqError('edit() needs a function.', 'For example: edit(lib, {actor: {...}}, e => { ... })')
    const policy = {}
    for (const k of ['apply', 'review', 'protect']) if (options.policy && options.policy[k]) policy[k] = live(options.policy[k])
    const session = ask({ do: 'edit_begin', actor: options.actor || null, policy, record: options.record || null })
    const before = editing
    editing = node => ask({ do: 'edit_apply', session, plan: planOf(node) })
    try { return fn(target) } finally { editing = before; ask({ do: 'edit_end', session }) }
  }

  function debug(target, options, fn) {
    if (typeof fn !== 'function') throw new BinqError('debug() needs a function.', 'For example: debug(b, {args: []}, d => { ... })')
    const id = ask({ do: 'debug_start', target: planOf(target), options })
    const call = (what, more = {}) => ask({ do: 'debug', id, what, ...more })
    const stopOf = s => strict('Stop', {
      pc: s.pc, reason: s.reason, fn: s.fn, image: s.image || null, signal: s.signal || null, code: s.code === undefined ? null : s.code,
      frames: () => call('frames'),
      regs: () => call('regs'),
      arg: n => call('arg', { n }),
      read: (address, size = 8) => call('read', { address, size }),
      value: x => call('value', typeof x === 'string' ? { hole: x } : { plan: planOf(x) }),
    })
    try {
      return fn(strict('Debugger', {
        breakAt: x => call('break', { plan: planOf(x) }),
        continue: () => stopOf(call('continue')),
      }))
    } finally { call('stop') }
  }

  // --- fragments: binq's, plus types, idioms and links ------------------------------------------------------
  //   .types(c)       C declarations, declared when a binary uses the fragment
  //   .idiom(p, fn)   how a matched call reads in listings: fn gets the holes as text (a live lambda)
  //   .link(p)        a call that turns a name into a function pointer; p has a hole $.name for the name
  const binqFragment = global.fragment
  function ninqFragment(name, parts = {}, extensions = [], extra = { types: [], idioms: [], links: [] }) {
    const base = binqFragment(name, parts, extensions)
    const again = (more = {}, ext = extensions, p = parts) => ninqFragment(name, p, ext, { ...extra, ...more })
    return Object.freeze({
      ...base, extra,
      extend: (kind, build) => { base.extend(kind, build); return again({}, [...extensions, [kind, build]]) },
      with: more => again({}, extensions, { ...parts, ...more }),
      types: c => {
        if (typeof c !== 'string') throw new BinqError('.types() needs C declarations as text.')
        return again({ types: [...extra.types, c] })
      },
      idiom: (p, fn) => {
        const data = eventPattern(p)
        if (data.e !== 'call') throw new BinqError('.idiom() needs a call pattern, such as code.call(name, $.a, $.b).')
        if (typeof fn !== 'function') throw new BinqError('.idiom() needs a function that writes the call, for example m => `${m.dict}[${m.key}]`.')
        return again({ idioms: [...extra.idioms, { pattern: data, fn: live(fn) }] })
      },
      link: p => {
        const data = eventPattern(p)
        const at = data.e === 'call' ? data.args.findIndex(a => a.p === 'hole' && a.name === 'name') : -1
        if (at < 0) throw new BinqError('.link() needs a call pattern with a $.name hole where the function\'s name is passed.', "For example: code.call('dlsym', v.any, $.name)")
        return again({ links: [...extra.links, { name: data.name, arg: at }] })
      },
    })
  }
  global.fragment = ninqFragment
  const binqUse = kinds.Lazy.methods.use
  kinds.Lazy.methods.use = (self, f, ...more) => {
    for (const other of raw(self).frags || [])
      for (const kind of Object.keys((f && f.tables) || {}))
        for (const m of Object.keys(f.tables[kind]))
          if (other !== f && other.tables[kind] && Object.prototype.hasOwnProperty.call(other.tables[kind], m))
            throw new BinqError(`Fragments '${other.name}' and '${f.name}' both define ${kind}.${m}().`, 'Rename one, or use only one of them here.')
    const out = binqUse(self, f)
    if (f && f.extra) {
      for (const c of f.extra.types) ask({ do: 'types_declare', c })
      if (f.extra.idioms.length || f.extra.links.length) ask({ do: 'fragment_extra', name: f.name, idioms: f.extra.idioms, links: f.extra.links })
    }
    return more.length ? kinds.Lazy.methods.use(out, ...more) : out
  }

  // --- reports, and answers kept between runs --------------------------------------------------------------------
  const report = (x, options = {}) => ask({ do: 'report', plan: planOf(x), name: options.name || null, keep: !!options.keep })
  const previous = name => ask({ do: 'previous', name })

  // attempt(fn): fn's value, or the message of the error it throws (to show diagnostics in a report)
  const attempt = fn => { try { return fn() } catch (e) { return { error: String(e && e.message || e) } } }

  Object.assign(global, { param, emit, patch, install, show, ask: askNs, experiment, evidence, project, edit, debug, report, previous, attempt })

  // for ui.js, loaded next by hosts that have a bench
  global.__ninq_internals = { make, raw, ask, planOf, kinds, BinqError, isLazy, strict }
})(globalThis)
