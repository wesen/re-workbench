'use strict'
/* ninq/fmt: describing bytes.
 *
 * A grammar is a tree of components built with fluent calls (u16.le, struct('H', {...}), array(T).count(r => r.n)).
 * The same grammar decodes (with a span and the issues of every part), encodes, documents itself (.doc(), .docs()),
 * describes itself as data (.ir(), .deps()) and becomes tiles. Lambdas run as written, in two kinds:
 *   r => …  while decoding or encoding: r is what this struct has read so far (and r.$up, r.$root, r.$param …)
 *   p => …  while the grammar is built: p holds the parameters, and the lambda returns components
 * The host only reads files and runs the codecs it has (zlib, lzma, bz2).
 */
;(function (global) {
  const N = global.__ninq_internals
  const { ask, BinqError } = N

  class FormatError extends BinqError {
    constructor(message, hint) { super(message, hint); this.name = 'FormatError' }
  }
  const fail = (message, hint) => { throw new FormatError(message, hint) }

  // --- small helpers ---------------------------------------------------------------------------------------------
  function distance(a, b) {
    a = a.toLowerCase(); b = b.toLowerCase()
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
      const next = [i]
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      row = next
    }
    return row[b.length]
  }
  function closest(name, options) {
    const best = options.map(o => [distance(String(name), String(o)), o]).sort((x, y) => x[0] - y[0])[0]
    return best && best[0] <= Math.max(2, Math.floor(String(name).length / 3)) ? best[1] : null
  }
  const didYouMean = (name, options) => { const c = closest(name, options); return c ? ` Did you mean ${c}?` : '' }
  const hex = (n, w = 0) => '0x' + (typeof n === 'bigint' ? n.toString(16) : (n >>> 0 === n ? n : n).toString(16)).padStart(w, '0')
  const QUIET = new Set(['then', 'toJSON', 'inspect', 'constructor', 'valueOf', 'toString', 'prototype', '$$typeof', 'nodeType', 'asymmetricMatch'])

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const B64I = new Uint8Array(256)
  for (let i = 0; i < 64; i++) B64I[B64.charCodeAt(i)] = i
  function unb64(s) {
    s = s.replace(/[^A-Za-z0-9+/]/g, '')
    const out = new Uint8Array(Math.floor(s.length * 3 / 4))
    let j = 0
    for (let i = 0; i + 3 < s.length; i += 4) {
      const n = (B64I[s.charCodeAt(i)] << 18) | (B64I[s.charCodeAt(i + 1)] << 12) | (B64I[s.charCodeAt(i + 2)] << 6) | B64I[s.charCodeAt(i + 3)]
      out[j++] = n >> 16; out[j++] = (n >> 8) & 255; out[j++] = n & 255
    }
    const rest = s.length % 4
    if (rest >= 2) {
      const i = s.length - rest
      const n = (B64I[s.charCodeAt(i)] << 18) | (B64I[s.charCodeAt(i + 1)] << 12) | (rest === 3 ? B64I[s.charCodeAt(i + 2)] << 6 : 0)
      out[j++] = n >> 16
      if (rest === 3) out[j++] = (n >> 8) & 255
    }
    return out.subarray(0, j)
  }
  function b64(bytes) {
    let out = ''
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0)
      out += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=')
    }
    return out
  }
  const toHex = (b, sep = '') => Array.from(asBytes(b), x => x.toString(16).padStart(2, '0')).join(sep)
  function fromHex(s) {
    const clean = String(s).replace(/0x/gi, '').replace(/[^0-9a-f]/gi, '')
    if (clean.length % 2) fail(`'${s}' has an odd number of hex digits.`)
    const out = new Uint8Array(clean.length / 2)
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16)
    return out
  }
  // a value of a plan (from a binary: files.bytes(…), an encoded codec): worked out now; binq's Bytes have hex()
  // (asked first: any other name on a plan value is a column of the plan, and always there)
  const isPlanValue = x => x !== null && (typeof x === 'object' || typeof x === 'function') && !isParam(x) && !!x.__node
  function asBytes(x, what = 'bytes') {
    if (x instanceof Uint8Array) return x
    if (isPlanValue(x)) x = x.run()
    if (Array.isArray(x)) return Uint8Array.from(x.map(v => v & 255))
    if (typeof x === 'string') return latin1(x)
    if (typeof x === 'number') return Uint8Array.of(x & 255)
    if (x && x.__fmt_source) return x.data()
    if (x && x.__fmt_handle) return x.bytes().data()
    if (x instanceof ArrayBuffer) return new Uint8Array(x)
    if (x && typeof x === 'object' && typeof x.hex === 'function' && Array.isArray(x.list)) return fromHex(x.hex())     // binq's Bytes
    if (x && typeof x === 'object' && typeof x.hex === 'string' && /^([0-9a-f]{2})*$/i.test(x.hex)) return fromHex(x.hex)   // { hex, … }: files.bytes(), bin.bytes()
    fail(`${what}: give bytes as a Source, a decoded value, a Uint8Array, an array of numbers or a string.`)
  }
  function latin1(s) { const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255; return out }
  function text(bytes, enc = 'ascii') {
    enc = String(enc).toLowerCase().replace('-', '')
    if (enc === 'utf8') return utf8(bytes)
    if (enc === 'utf16le' || enc === 'utf16be') {
      let s = ''
      for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(enc === 'utf16le' ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1])
      return s
    }
    let s = ''
    for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 4096)))
    return s
  }
  function utf8(b) {
    let s = '', i = 0
    while (i < b.length) {
      const c = b[i++]
      if (c < 0x80) s += String.fromCharCode(c)
      else if (c >= 0xc0 && c < 0xe0 && i < b.length) s += String.fromCharCode(((c & 31) << 6) | (b[i++] & 63))
      else if (c >= 0xe0 && c < 0xf0 && i + 1 < b.length) s += String.fromCharCode(((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63))
      else if (c >= 0xf0 && i + 2 < b.length) {
        const cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63)
        s += String.fromCodePoint(cp)
      } else s += '�'
    }
    return s
  }
  function encodeText(s, enc = 'ascii') {
    enc = String(enc).toLowerCase().replace('-', '')
    if (enc === 'utf8') {
      const out = []
      for (const ch of String(s)) {
        const c = ch.codePointAt(0)
        if (c < 0x80) out.push(c)
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
        else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
        else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
      }
      return Uint8Array.from(out)
    }
    if (enc === 'utf16le') { const out = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { out[2 * i] = s.charCodeAt(i) & 255; out[2 * i + 1] = s.charCodeAt(i) >> 8 } return out }
    return latin1(String(s))
  }
  const same = (a, b) => {
    if (a instanceof Uint8Array || b instanceof Uint8Array) { a = asBytes(a); b = asBytes(b); return a.length === b.length && a.every((x, i) => x === b[i]) }
    return a === b || JSON.stringify(a) === JSON.stringify(b)
  }
  const isPlainObject = x => x !== null && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Uint8Array) && Object.getPrototypeOf(x) === Object.prototype
  // a row of a table: a plain object, or one of ninq's own records (a packet, a conversation, a find) whose methods aren't columns
  const isRow = x => isPlainObject(x) || (x !== null && typeof x === 'object' && x.__fmt_row === true)

  // a value for a person: short, JSON-safe
  function preview(v, depth = 0) {
    if (v instanceof Uint8Array) return v.length <= 16 ? toHex(v, ' ') : `${toHex(v.subarray(0, 16), ' ')} … (${v.length} bytes)`
    if (typeof v === 'bigint') return '0x' + v.toString(16)
    if (typeof v === 'number' && !Number.isFinite(v)) return String(v)
    if (v && v.__fmt_lazy) return `‹lazy ${hex(v.at)} +${hex(v.size)}›`
    if (Array.isArray(v)) return depth > 1 ? `[${v.length}]` : v.length > 12 ? `[${v.slice(0, 8).map(x => short(preview(x, depth + 1))).join(', ')}, … ${v.length} items]` : v.map(x => preview(x, depth + 1))
    if (isPlainObject(v)) {
      if (depth > 2) return '{…}'
      const out = {}
      for (const k of Object.keys(v)) out[k] = preview(v[k], depth + 1)
      return out
    }
    return v
  }
  const short = x => typeof x === 'string' ? x : JSON.stringify(x)
  // a value as JSON for tiles: bytes as hex previews, lazies as placeholders
  function jsonify(v, depth = 0) {
    if (v instanceof Uint8Array) return v.length <= 64 ? toHex(v, ' ') : `${toHex(v.subarray(0, 48), ' ')} … (${v.length} bytes)`
    if (typeof v === 'bigint') return '0x' + v.toString(16)
    if (typeof v === 'number' && !Number.isFinite(v)) return String(v)
    if (v === undefined) return null
    if (Array.isArray(v)) return v.map(x => jsonify(x, depth + 1))
    if (v && typeof v === 'object') {
      if (v.__fmt_lazy) return `‹lazy ${hex(v.at)} +${hex(v.size)}›`
      if (v.__fmt_source) return `‹${v.desc}›`
      if (v instanceof Date) return v.toISOString()
      const out = {}
      for (const k of Object.keys(v)) {
        const d = Object.getOwnPropertyDescriptor(v, k)
        out[k] = d && d.get ? (d.get.__fmt_lazy ? `‹lazy ${hex(d.get.__fmt_lazy.at)} +${hex(d.get.__fmt_lazy.size)}›` : '‹lazy›') : jsonify(v[k], depth + 1)
      }
      return out
    }
    return v
  }

  // --- checksums ----------------------------------------------------------------------------------------------------
  const CRCS = {
    'crc8': [8, 0x07, 0x00, false, false, 0x00], 'crc8/maxim': [8, 0x31, 0x00, true, true, 0x00],
    'crc16/ccitt-false': [16, 0x1021, 0xffff, false, false, 0x0000], 'crc16/xmodem': [16, 0x1021, 0x0000, false, false, 0x0000],
    'crc16/kermit': [16, 0x1021, 0x0000, true, true, 0x0000], 'crc16/x25': [16, 0x1021, 0xffff, true, true, 0xffff],
    'crc16/modbus': [16, 0x8005, 0xffff, true, true, 0x0000], 'crc16/arc': [16, 0x8005, 0x0000, true, true, 0x0000],
    'crc16/usb': [16, 0x8005, 0xffff, true, true, 0xffff], 'crc16/aug-ccitt': [16, 0x1021, 0x1d0f, false, false, 0x0000],
    'crc32': [32, 0x04c11db7, 0xffffffff, true, true, 0xffffffff], 'crc32/bzip2': [32, 0x04c11db7, 0xffffffff, false, false, 0xffffffff],
    'crc32/mpeg2': [32, 0x04c11db7, 0xffffffff, false, false, 0x00000000], 'crc32c': [32, 0x1edc6f41, 0xffffffff, true, true, 0xffffffff],
    'crc32/posix': [32, 0x04c11db7, 0x00000000, false, false, 0xffffffff],
  }
  const ALIASES = { 'crc16/ccitt': 'crc16/ccitt-false', 'crc16/ibm-3740': 'crc16/ccitt-false', 'crc16/ibm': 'crc16/arc', 'crc32/ieee': 'crc32', 'crc32/iso-hdlc': 'crc32' }
  const reflect = (v, w) => { let r = 0; for (let i = 0; i < w; i++) { r = (r << 1) | (v & 1); v >>>= 1 } return r >>> 0 }
  const TABLES = {}
  function crcOf(name, bytes) {
    const [w, poly, init, refin, refout, xorout] = CRCS[name]
    const m = x => (w === 32 ? x >>> 0 : x & ((1 << w) - 1))
    let table = TABLES[name]
    if (!table) {
      table = TABLES[name] = new Uint32Array(256)
      if (refin) {
        const rp = reflect(poly, w)
        for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ rp : c >>> 1; table[i] = c >>> 0 }
      } else {
        const top = w === 32 ? 0x80000000 : 1 << (w - 1)
        for (let i = 0; i < 256; i++) { let c = m(i << (w - 8)); for (let k = 0; k < 8; k++) c = m((c & top) ? (c << 1) ^ poly : c << 1); table[i] = c }
      }
    }
    let crc = refin ? reflect(init, w) : init
    for (let i = 0; i < bytes.length; i++) {
      if (refin) crc = (table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)) >>> 0
      else crc = m((w === 8 ? 0 : crc << 8) ^ table[((crc >>> (w - 8)) ^ bytes[i]) & 255])
    }
    if (refin !== refout) crc = reflect(crc, w)
    return m(crc ^ xorout)
  }
  class Algo {
    constructor(name, fn, width) { this.name = name; this.fn = fn; this.width = width }
    compute(bytes) { return this.fn(asBytes(bytes)) }
    over(...fields) { return { __fmt_check: true, algo: this, over: fields.length ? fields.flat() : null } }
    toString() { return this.name }
  }
  function crc(name) {
    const key = ALIASES[name] || name
    if (!CRCS[key]) fail(`No CRC called '${name}'.${didYouMean(name, Object.keys(CRCS))}`, 'Known: ' + Object.keys(CRCS).join(', '))
    return new Algo(key, b => crcOf(key, b), CRCS[key][0])
  }
  const crc8 = (v) => crc(v ? `crc8/${v}` : 'crc8')
  const crc16 = (v = 'ccitt-false') => crc(`crc16/${v}`)
  const crc32 = (v) => crc(v ? `crc32/${v}` : 'crc32')
  crc32.c = () => crc('crc32c')
  const sum8 = () => new Algo('sum8', b => b.reduce((a, x) => (a + x) & 255, 0), 8)
  const sum16 = () => new Algo('sum16', b => b.reduce((a, x) => (a + x) & 0xffff, 0), 16)
  const xor8 = () => new Algo('xor8', b => b.reduce((a, x) => a ^ x, 0), 8)
  const fletcher16 = () => new Algo('fletcher16', b => { let a = 0, c = 0; for (const x of b) { a = (a + x) % 255; c = (c + a) % 255 } return (c << 8) | a }, 16)
  fletcher16.ubx = () => new Algo('fletcher8 (UBX: ck_a, ck_b)', b => { let a = 0, c = 0; for (const x of b) { a = (a + x) & 255; c = (c + a) & 255 } return a | (c << 8) }, 16)
  const adler32 = () => new Algo('adler32', b => { let a = 1, c = 0; for (const x of b) { a = (a + x) % 65521; c = (c + a) % 65521 } return ((c << 16) | a) >>> 0 }, 32)
  const ALGOS = () => [...Object.keys(CRCS).map(crc), sum8(), sum16(), xor8(), fletcher16(), fletcher16.ubx(), adler32()]

  // --- parameters: declared with the global param (ninq.js); a grammar reads their values when it decodes ----------------
  const isParam = x => !!(x && typeof x === 'object' && global.__ninq_param_refs && global.__ninq_param_refs.has(x))
  const PARAMS = global.__ninq_params || (global.__ninq_params = {})
  const param = global.param
  function paramsProxy(reads) {
    return new Proxy({}, {
      get(_, k) {
        if (typeof k === 'symbol' || QUIET.has(k)) return undefined
        if (!PARAMS[k]) fail(`There is no parameter '${k}'.${didYouMean(k, Object.keys(PARAMS))}`, Object.keys(PARAMS).length ? 'Parameters: ' + Object.keys(PARAMS).join(', ') + '.' : 'Declare one with param.slider(name, …) or param.choice(name, […]).')
        if (reads) reads.add(k)
        return PARAMS[k].value
      },
    })
  }

  // --- streams and sources ----------------------------------------------------------------------------------------
  let SID = 0
  class Stream {
    constructor(data, o = {}) {
      this.data = data; this.id = ++SID; this.name = o.name || `bytes ${this.id}`; this.base = o.base || 0
      this.parent = o.parent || null; this.via = o.via || null
      this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    }
    get size() { return this.data.length }
  }
  class Short extends Error { constructor(need, pos, end) { super(`needs ${need} byte${need === 1 ? '' : 's'} at ${hex(pos)}, but the data ends at ${hex(end)}`); this.need = need; this.pos = pos; this.end = end } }
  class Cursor {
    constructor(stream, pos = 0, end = stream.data.length) { this.stream = stream; this.pos = pos; this.end = Math.min(end, stream.data.length); this.start = pos }
    need(n) { if (this.pos + n > this.end) throw new Short(n, this.pos, this.end) }
    take(n) { this.need(n); const b = this.stream.data.subarray(this.pos, this.pos + n); this.pos += n; return b }
    get left() { return this.end - this.pos }
  }

  class Source {
    constructor(load, desc, o = {}) { this._load = load; this.desc = desc; this._o = o; return strictly(t => `The source ${t.desc}`, this, { get: 'Use .data() for its bytes.', bytes: 'Use .data() for its bytes.', size_: '' }) }
    get __fmt_source() { return true }
    get name() { return this.desc.split('/').pop() }
    stream() {
      if (!this._s) {
        const s = this._load()
        this._s = s instanceof Stream ? s : new Stream(s, { name: this.desc, base: this._o.base || 0 })
      }
      return this._s
    }
    data() { return this.stream().data }
    size() { return this.stream().size }
    from(off) { return new Source(() => { const s = this.stream(); const n = pos(val(off), 'from(offset)'); return new Stream(s.data.subarray(Math.min(n, s.size)), { name: `${s.name} +${hex(n)}`, base: s.base + n }) }, `${this.desc} +…`) }
    slice(off, size) { return new Source(() => { const s = this.stream(); const a = pos(val(off), 'slice(offset)'), n = pos(val(size), 'slice(…, size)'); return new Stream(s.data.subarray(a, a + n), { name: `${s.name} [${hex(a)}, +${hex(n)}]`, base: s.base + a }) }, `${this.desc} [slice]`) }
    hex(sep = ' ') { return toHex(this.data(), sep) }
    get length() { return this.size() }
    [Symbol.iterator]() { return this.data()[Symbol.iterator]() }
    decode(comp) { return decode(this, comp) }
    toJSON() { return jsonify(this.data()) }
    toString() { return this.desc }
  }
  function readFile(path, from, size) {
    const r = ask({ do: 'fmt_read', path: String(path), from: from || 0, size: size === undefined ? null : size })
    return { data: unb64(r.b64), name: r.name, size: r.size }
  }
  const src = {
    file(path, o = {}) {
      return new Source(() => { const r = readFile(val(path), o.from, o.size); return new Stream(r.data, { name: r.name, base: o.base || 0 }) }, String(path && path.value !== undefined ? path.value : path), o)
    },
    bytes(x, o = {}) { return new Source(() => asBytes(x), o.name || 'bytes', o) },
    hex(s, o = {}) { return new Source(() => fromHex(s), o.name || 'hex', o) },
    text(s, o = {}) { return new Source(() => encodeText(s, o.encoding || 'utf8'), o.name || 'text', o) },
    fixture(name) { return src.file(global.ui.fixture(name)) },
    // the files a pattern names, as a query of sources: src.glob(ui.fixture('dwx/*.dwx')).select(f => …)
    glob(pattern) {
      const p = String(pattern && pattern.value !== undefined ? pattern.value : pattern)
      return query(() => ask({ do: 'fmt_glob', pattern: p }).map(path => src.file(path)))
    },
  }
  function toSource(x) {
    if (isPlanValue(x)) return src.bytes(asBytes(x))
    if (x && x.__fmt_source) return x
    if (x && x.__fmt_handle) return x.bytes()
    if (x && typeof x === 'object' && ((typeof x.hex === 'function' && Array.isArray(x.list)) || typeof x.hex === 'string')) return src.bytes(asBytes(x))
    if (x instanceof Uint8Array || Array.isArray(x)) return src.bytes(x)
    if (typeof x === 'string') return src.file(x)
    fail('decode(source, grammar): the source is src.file(path), src.bytes([...]), src.hex("..") or a path.')
  }

  // --- reading context ---------------------------------------------------------------------------------------------
  class Ctx {
    constructor() { this.issues = []; this.streams = new Map(); this.items = 0; this.maxItems = 1e6; this.paramReads = new Set() }
    issue(i) { if (this.issues.length < 5000) this.issues.push(i) }
    stream(s) { this.streams.set(s.id, s); return s }
  }
  class Scope {
    constructor(o) {
      this.ctx = o.ctx; this.parent = o.parent || null; this.path = o.path || ''; this.endian = o.endian || null
      this.comp = o.comp || null; this.start = o.start || 0; this.cur = o.cur || null; this.index = o.index
      this.obj = o.obj || {}; this.names = o.names || []; this.read = new Set(); this.last = o.last; this.encoding = !!o.encoding
    }
    get root() { let s = this; while (s.parent && s.parent.comp) s = s.parent; return s }
    get r() { return this._r || (this._r = rProxy(this)) }
  }
  // r: what a struct has read so far; a name read later, or not at all, is an error that says which
  function rProxy(scope) {
    return new Proxy(scope.obj, {
      get(obj, k) {
        if (typeof k === 'symbol') return obj[k]
        switch (k) {
          case '$up': return scope.parent && scope.parent.comp ? scope.parent.r : undefined
          case '$root': return scope.root.r
          case '$pos': return scope.cur ? scope.cur.pos : 0
          case '$start': return scope.start
          case '$size': return scope.cur ? scope.cur.pos - scope.start : 0
          case '$remaining': return scope.cur ? scope.cur.end - scope.cur.pos : 0
          case '$index': return scope.index
          case '$last': return scope.last
          case '$param': return paramsProxy(scope.ctx.paramReads)
          case '$io': return scope.cur ? ioOf(scope.cur) : null
          case '$path': return scope.path
        }
        if (Object.prototype.hasOwnProperty.call(obj, k)) return obj[k]
        if (QUIET.has(k) || k === 'length') return undefined
        if (scope.encoding) return undefined
        const name = scope.comp && scope.comp.name || 'this struct'
        const where = scope.path || name
        const later = scope.names.includes(k)
        if (later) fail(`In ${where}: ${k} is read after ${scope.current}.`, `Read ${k} first, or say where it is with at(offset, …).`)
        const known = Object.keys(obj)
        if (k.startsWith('$')) fail(`In ${where}: r.${k} isn't something r has.`, 'r has: $up, $root, $pos, $start, $size, $remaining, $index, $last, $param, $io.')
        fail(`In ${where}: r.${k} is not a field read so far.${didYouMean(k, [...known, ...scope.names])}`, known.length ? `Read so far: ${known.join(', ')}.` : 'Nothing is read yet in this struct.')
      },
      has(obj, k) { return k in obj },
      set() { fail('r is what was read: it can\'t be changed. Use computed(r => …) for a value worked out from it.') },
    })
  }
  function ioOf(cur) {
    const d = cur.stream.data
    return {
      size: cur.stream.size, pos: cur.pos, end: cur.end, remaining: cur.end - cur.pos,
      byte: at => d[at],
      find(needle, o = {}) {
        const n = asBytes(needle), from = o.from ?? (o.backwards ? d.length - n.length : 0)
        if (o.backwards) { for (let i = Math.min(from, d.length - n.length); i >= 0; i--) if (n.every((x, j) => d[i + j] === x)) return i }
        else { for (let i = from; i <= d.length - n.length; i++) if (n.every((x, j) => d[i + j] === x)) return i }
        return -1
      },
      bytes: (at, n) => d.subarray(at, at + n),
      peek: (n = 1) => d.subarray(cur.pos, cur.pos + n),
      cstr(at, enc = 'ascii') { let e = at; while (e < d.length && d[e]) e++; return text(d.subarray(at, e), enc) },
    }
  }
  function val(x, scope, what) {
    if (isParam(x)) { if (scope) scope.ctx.paramReads.add(x.name); return x.value }
    if (typeof x === 'function' && !x.__fmt_comp) return x(scope ? scope.r : undefined)
    return x
  }
  // a position or a size: a number, a bigint, or text like '0x1f' or '31'
  function pos(x, what = 'a position') {
    if (typeof x === 'bigint') return Number(x)
    if (typeof x === 'string' && /^-?(0x[0-9a-f]+|\d+)$/i.test(x.trim())) { const t = x.trim(), neg = t.startsWith('-'); const n = parseInt(neg ? t.slice(1) : t, /0x/i.test(t) ? 16 : 10); return neg ? -n : n }
    if (typeof x === 'number' && Number.isFinite(x)) return x
    if (x && x.__fmt_param) return pos(x.value, what)
    fail(`${what} is ${JSON.stringify(x)}: give a number (or text like '0x1f').`)
  }
  function num(x, what, path) {
    if (typeof x === 'bigint') x = Number(x)
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || Math.floor(x) !== x)
      fail(`In ${path}: ${what} is ${x === undefined ? 'undefined' : JSON.stringify(x)}, not a whole number of 0 or more.`)
    return x
  }

  // --- components -----------------------------------------------------------------------------------------------------
  const FRAGMENTS = {}               // name → { on: [type names], methods, attrs }
  const COMP_PROXY = {
    get(t, k, recv) {
      if (typeof k === 'symbol' || k in t) return Reflect.get(t, k, recv)
      if (QUIET.has(k) || k.startsWith('__')) return undefined
      for (const f of Object.values(FRAGMENTS)) {
        if (f.methods && Object.prototype.hasOwnProperty.call(f.methods, k) && f.on.some(o => o === '*' || o === t.typeName || o === t.kind)) return f.methods[k].bind(recv)
      }
      const offer = Object.entries(FRAGMENTS).find(([, f]) => f.methods && Object.prototype.hasOwnProperty.call(f.methods, k))
      if (offer) fail(`${t.label()} has no method ${k}(). The fragment '${offer[0]}' adds ${k}() to ${listing(offer[1].on)}.`)
      if (k === 'count' || k === 'untilEnd' || k === 'until') fail(`${k}() is a method of arrays. Did you mean array(${t.label()}).${k}(…)?`)
      const methods = methodsOf(t)
      fail(`${t.label()} has no method or attribute '${k}'.${didYouMean(k, methods)}`, methods.length ? `It has: ${methods.slice(0, 24).join(', ')}.` : '')
    },
    set(t, k, v) {
      if (Object.prototype.hasOwnProperty.call(t, k)) { t[k] = v; return true }      // the library's own bookkeeping
      fail(`Components can't be changed: ${t.label()}.${String(k)} = … Use the fluent calls, which make a new one.`)
    },
  }
  function methodsOf(t) {
    const out = new Set()
    let p = Object.getPrototypeOf(t)
    while (p && p !== Object.prototype) {
      for (const k of Object.getOwnPropertyNames(p)) {
        const d = Object.getOwnPropertyDescriptor(p, k)
        if (k !== 'constructor' && !k.startsWith('_') && !k.startsWith('read') && !k.startsWith('write') && (d.get || typeof d.value === 'function')) out.add(k)
      }
      p = Object.getPrototypeOf(p)
    }
    return [...out]
  }
  const wrap = c => new Proxy(c, COMP_PROXY)
  // the library's objects (a source, a session, explore(…)): a name they don't have is an error that lists what they have
  function namesOf(t) {
    const out = new Set(Object.keys(t).filter(k => !k.startsWith('_')))
    for (let p = Object.getPrototypeOf(t); p && p !== Object.prototype; p = Object.getPrototypeOf(p))
      for (const k of Object.getOwnPropertyNames(p)) if (k !== 'constructor' && !k.startsWith('_')) out.add(k)
    return [...out]
  }
  function strictly(what, obj, moved = {}) {
    return new Proxy(obj, {
      get(t, k, recv) {
        if (typeof k === 'symbol' || k in t) return Reflect.get(t, k, recv)
        if (QUIET.has(k) || k.startsWith('_')) return undefined           // the object's own bookkeeping
        const names = namesOf(t)
        fail(`${typeof what === 'function' ? what(t) : what} has no ${String(k)}.${moved[k] ? ` ${moved[k]}` : didYouMean(k, names)}`, `It has: ${names.join(', ')}.`)
      },
    })
  }
  const listing = xs => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`

  class Comp {
    constructor(kind, a = {}) { this.kind = kind; this.a = a; this.name = null }
    get __fmt_comp() { return true }
    get typeName() { return this.kind }
    label() { return this.name || this.typeName }
    _with(attrs, change) {
      const c = Object.create(Object.getPrototypeOf(this))
      Object.assign(c, this)
      c.a = { ...this.a, ...attrs }
      if (change) change(c)
      return wrap(c)
    }
    // fluent attributes, for every component
    size(n) { return this._with({ size: n }) }
    check(spec) {
      if (spec instanceof Algo) spec = spec.over()
      if (!spec || !spec.__fmt_check) fail(`${this.label()}.check(…) takes a checksum: crc16('modbus').over('len', 'body'), crc32(), sum8() …`)
      return this._with({ check: spec })
    }
    derive(fn) { if (typeof fn !== 'function') fail('derive(r => value): a function of the other fields, used when encoding.'); return this._with({ derive: fn }) }
    map(decodeFn, encodeFn) { return this._with({ map: [decodeFn, encodeFn] }) }
    scale(k) { return this._with({ map: [v => v * k, v => Math.round(v / k)], units: this.a.units }) }
    show(how) { return this._with({ show: how }) }
    hex() { return this._with({ show: 'hex' }) }
    named(label) {
      if (typeof label !== 'string') fail(`${this.label()}.named('serial') names the value it decodes to.`)
      return this._with({ label })
    }
    as(x) {
      if (typeof x === 'string') fail(`${this.label()}.as('${x}'): to name the value, write .named('${x}').`, 'as(…) shows something as a widget, and a grammar has nothing to show until it decodes: decode(src, grammar).as(ui.tree()).')
      fail(`${this.label()} is a grammar: decode something with it first, then show that: decode(src, ${this.label()}).as(ui.tree()).`)
    }
    doc(x) {
      if (x === undefined) return docOf(this)
      if (!(typeof x === 'string' || typeof x === 'function' || isPlainObject(x))) fail('doc(…) takes text, { summary, details, see, units, spec, example }, or a function of the value.')
      return this._with({ doc: typeof x === 'string' ? { summary: x } : x })
    }
    units(u) { return this._with({ units: u }) }
    color(c) { return this._with({ color: c }) }
    note(text) { return this._with({ note: text }) }
    lazy() { return this._with({ lazy: true }) }
    expect(v) { return this._with({ expect: v }) }
    // valid((v, r) => …, 'why it isn't'): r is the struct so far; r.$up is the one around it, r.$root the whole
    valid(test, why) {
      if (!(typeof test === 'function' || Array.isArray(test))) fail(`${this.label()}.valid(…) takes a test (v, r) => true/false, or [min, max].`)
      if (why !== undefined && typeof why !== 'string' && typeof why !== 'function') fail(`${this.label()}.valid(test, why): why is text, or a function of the value.`)
      return this._with({ valid: test, validWhy: why })
    }
    code(arch) { return this._with({ code: arch, show: 'address' }) }
    with(...bundles) {
      let c = this
      for (const b of bundles) {
        if (!b || !b.__fmt_attrs) fail('with(…) takes attributes made by fragment.attrs({ … }).')
        const { __fmt_attrs, ...attrs } = b
        c = c._with(attrs.doc && typeof attrs.doc === 'string' ? { ...attrs, doc: { summary: attrs.doc } } : attrs)
      }
      return c
    }
    hidden() { return this._with({ hidden: true }) }
    endian(e) { return this._with({ endian: e }) }
    // running it
    decode(source) { return decode(source, this) }
    encode(value) { return encode(this, value) }
    roundtrip(bytes) { return roundtrip(this, bytes) }
    mutate(value, o) { return mutate(this, value, o) }
    ir() { return irOf(this) }
    docs() { return docsOf(this) }
    deps() { return depsOf(this) }
    fixedSize() { return null }
    get __fmt_tile() { return () => ({ __tile: true, kind: 'docs', opts: { title: `${this.label()}: docs` }, value: docsOf(this) }) }
    toString() { return `‹${this.label()}›` }
  }
  const proto = Comp.prototype
  // the parts some components have: undefined on the others, so the library can ask any component for them
  for (const k of ['fieldList', 'fieldsFn', '_cache', 'custom', 'elem', 'mode', 'base', 'vals', 'flags', 'names', 'layout', 'order', 'n', 'enc', 'o',
    'bytes', 'alignTo', 'spec', 'args', 'fn', 'alts', 'bits', 'signed', 'on', 'cases', 'def', 'matchers', 'heuristics', 'pos', 'comp', 'off', 'baseFn',
    'cond', 'vias', 'then_', 'codec']) proto[k] = undefined

  // numbers ------------------------------------------------------------------------------------------------------------
  class Int extends Comp {
    constructor(bits, signed, a) { super('int', a); this.bits = bits; this.signed = signed }
    get typeName() { return (this.signed ? 'i' : 'u') + this.bits }
    label() { return this.typeName + (this.a.endian ? '.' + this.a.endian : '') }
    get le() { if (this.a.endian) fail(`${this.label()} already has a byte order. Use ${this.typeName}.le.`); return this._with({ endian: 'le' }) }
    get be() { if (this.a.endian) fail(`${this.label()} already has a byte order. Use ${this.typeName}.be.`); return this._with({ endian: 'be' }) }
    fixedSize() { return this.bits / 8 }
    endianIn(scope) {
      const e = val(this.a.endian, scope) || (scope && scope.endian)
      if (!e && this.bits > 8) fail(`In ${scope && scope.path || this.label()}: ${this.typeName} has no byte order.`, `Write ${this.typeName}.le or ${this.typeName}.be, or give the struct .endian('le').`)
      return e || 'le'
    }
    readRaw(cur, scope) {
      const n = this.bits / 8
      cur.need(n)
      const v = cur.stream.view, p = cur.pos, le = this.endianIn(scope) === 'le'
      let x
      switch (this.bits) {
        case 8: x = this.signed ? v.getInt8(p) : v.getUint8(p); break
        case 16: x = this.signed ? v.getInt16(p, le) : v.getUint16(p, le); break
        case 24: { const b = cur.stream.data; x = le ? b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) : (b[p] << 16) | (b[p + 1] << 8) | b[p + 2]; if (this.signed && x & 0x800000) x -= 0x1000000; break }
        case 32: x = this.signed ? v.getInt32(p, le) : v.getUint32(p, le); break
        case 64: { const big = this.signed ? v.getBigInt64(p, le) : v.getBigUint64(p, le); x = big <= 9007199254740991n && big >= -9007199254740991n ? Number(big) : big; break }
      }
      cur.pos += n
      return { k: 'int', v: x }
    }
    writeRaw(value, w, scope) {
      const n = this.bits / 8, le = this.endianIn(scope) === 'le'
      const v = typeof value === 'bigint' ? value : Number(value)
      if (typeof v === 'number' && !Number.isFinite(v)) fail(`${scope.path}: ${JSON.stringify(value)} is not a number.`)
      const b = w.reserve(n), dv = new DataView(b.buffer, b.byteOffset, n)
      switch (this.bits) {
        case 8: this.signed ? dv.setInt8(0, v) : dv.setUint8(0, v & 255); break
        case 16: this.signed ? dv.setInt16(0, v, le) : dv.setUint16(0, v & 0xffff, le); break
        case 24: { const x = v & 0xffffff; if (le) { b[0] = x & 255; b[1] = (x >> 8) & 255; b[2] = x >> 16 } else { b[0] = x >> 16; b[1] = (x >> 8) & 255; b[2] = x & 255 } break }
        case 32: this.signed ? dv.setInt32(0, v, le) : dv.setUint32(0, v >>> 0, le); break
        case 64: this.signed ? dv.setBigInt64(0, BigInt(v), le) : dv.setBigUint64(0, BigInt(v), le); break
      }
    }
    max() { return this.signed ? 2 ** (this.bits - 1) - 1 : 2 ** this.bits - 1 }
    min() { return this.signed ? -(2 ** (this.bits - 1)) : 0 }
  }
  class Float extends Comp {
    constructor(bits, a) { super('float', a); this.bits = bits }
    get typeName() { return 'f' + this.bits }
    get le() { if (this.a.endian) fail(`${this.label()} already has a byte order.`); return this._with({ endian: 'le' }) }
    get be() { if (this.a.endian) fail(`${this.label()} already has a byte order.`); return this._with({ endian: 'be' }) }
    label() { return this.typeName + (this.a.endian ? '.' + this.a.endian : '') }
    fixedSize() { return this.bits / 8 }
    readRaw(cur, scope) {
      const n = this.bits / 8
      cur.need(n)
      const le = (val(this.a.endian, scope) || scope.endian || fail(`In ${scope.path}: ${this.typeName} has no byte order.`, `Write ${this.typeName}.le or .be.`)) === 'le'
      const x = this.bits === 32 ? cur.stream.view.getFloat32(cur.pos, le) : cur.stream.view.getFloat64(cur.pos, le)
      cur.pos += n
      return { k: 'float', v: x }
    }
    writeRaw(value, w, scope) {
      const le = (val(this.a.endian, scope) || scope.endian || 'le') === 'le'
      const b = w.reserve(this.bits / 8), dv = new DataView(b.buffer, b.byteOffset, b.length)
      this.bits === 32 ? dv.setFloat32(0, value, le) : dv.setFloat64(0, value, le)
    }
  }
  const ints = {}
  for (const bits of [8, 16, 24, 32, 64]) for (const signed of [false, true]) ints[(signed ? 'i' : 'u') + bits] = wrap(new Int(bits, signed))
  const f32 = wrap(new Float(32)), f64 = wrap(new Float(64))

  class Bool extends Comp {
    constructor(base, a) { super('bool', a); this.base = base }
    fixedSize() { return this.base.fixedSize() }
    readRaw(cur, scope) { const n = this.base.readRaw(cur, scope); return { k: 'bool', v: n.v !== 0 } }
    writeRaw(v, w, scope) { this.base.writeRaw(v ? 1 : 0, w, scope) }
  }
  class VarInt extends Comp {
    constructor(signed, a) { super('varint', a); this.signed = signed }
    get typeName() { return this.signed ? 'sleb128' : 'varint' }
    readRaw(cur) {
      let x = 0, shift = 0, b
      do {
        cur.need(1); b = cur.stream.data[cur.pos++]
        x += (b & 127) * 2 ** shift; shift += 7
        if (shift > 63) fail(`A varint at ${hex(cur.pos)} is longer than 9 bytes.`)
      } while (b & 128)
      if (this.signed && b & 64) x -= 2 ** shift
      return { k: 'int', v: x }
    }
    writeRaw(v, w) {
      let x = Number(v)
      const out = []
      if (!this.signed) { do { let b = x % 128; x = Math.floor(x / 128); if (x) b |= 128; out.push(b) } while (x) }
      else { let more = true; while (more) { let b = x & 127; x >>= 7; if ((x === 0 && !(b & 64)) || (x === -1 && b & 64)) more = false; else b |= 128; out.push(b) } }
      w.put(Uint8Array.from(out))
    }
  }
  class Bits extends Comp {
    constructor(base, layout, o, a) { super('bits', a); this.base = base; this.layout = layout; this.order = (o && o.order) || 'msb' }
    get typeName() { return `bits(${this.base.label()})` }
    fixedSize() { return this.base.fixedSize() }
    readRaw(cur, scope) {
      const raw = this.base.readRaw(cur, scope).v
      const total = this.base.bits || 8
      const out = {}
      let shift = this.order === 'msb' ? total : 0
      for (const [name, width] of Object.entries(this.layout)) {
        if (this.order === 'msb') { shift -= width; out[name] = Math.floor(raw / 2 ** shift) % 2 ** width }
        else { out[name] = Math.floor(raw / 2 ** shift) % 2 ** width; shift += width }
      }
      return { k: 'bits', v: out, raw }
    }
    writeRaw(v, w, scope) {
      const total = this.base.bits || 8
      let raw = 0, shift = this.order === 'msb' ? total : 0
      for (const [name, width] of Object.entries(this.layout)) {
        const x = (v[name] || 0) % 2 ** width
        if (this.order === 'msb') { shift -= width; raw += x * 2 ** shift } else { raw += x * 2 ** shift; shift += width }
      }
      this.base.writeRaw(raw, w, scope)
    }
  }
  class Enum extends Comp {
    constructor(base, map, flags, a) { super(flags ? 'flags' : 'enum', a); this.base = base; this.vals = map; this.flags = flags; this.names = {} ; for (const [k, v] of Object.entries(map)) this.names[v] = k }
    get typeName() { return `${this.kind}(${this.base.label()})` }
    fixedSize() { return this.base.fixedSize() }
    readRaw(cur, scope) {
      const raw = this.base.readRaw(cur, scope).v
      if (!this.flags) return { k: 'enum', v: this.names[raw] !== undefined ? this.names[raw] : raw, raw, unknown: this.names[raw] === undefined }
      const set = [], seen = 0
      let rest = raw
      for (const [name, bit] of Object.entries(this.vals)) if ((raw & bit) === bit && bit) { set.push(name); rest &= ~bit }
      return { k: 'flags', v: set, raw, rest }
    }
    writeRaw(v, w, scope) {
      if (!this.flags) {
        const x = typeof v === 'number' ? v : this.vals[v]
        if (x === undefined) fail(`${scope.path}: '${v}' isn't one of ${Object.keys(this.vals).join(', ')}.${didYouMean(v, Object.keys(this.vals))}`)
        return this.base.writeRaw(x, w, scope)
      }
      const x = typeof v === 'number' ? v : (v || []).reduce((a, n) => a | (this.vals[n] ?? fail(`${scope.path}: no flag '${n}'.${didYouMean(n, Object.keys(this.vals))}`)), 0)
      this.base.writeRaw(x, w, scope)
    }
  }

  // bytes, text, constants ----------------------------------------------------------------------------------------------
  class Bytes extends Comp {
    constructor(n, a) { super('bytes', a); this.n = n }
    get typeName() { return 'bytes' }
    label() { return this.n === undefined ? 'bytes()' : typeof this.n === 'number' ? `bytes(${this.n})` : 'bytes(…)' }
    fixedSize() { return typeof this.n === 'number' ? this.n : null }
    readRaw(cur, scope) {
      const n = this.n === undefined ? cur.left : num(val(this.n, scope), 'the size', scope.path)
      return { k: 'bytes', v: cur.take(n) }
    }
    writeRaw(v, w) { w.put(asBytes(v)) }
  }
  class Str extends Comp {
    constructor(n, enc, o, a) { super('str', a); this.n = n; this.enc = enc || 'ascii'; this.o = o || {} }
    get typeName() { return 'str' }
    label() { return this.o.until !== undefined ? (this.o.until === 0 ? 'cstr' : 'str.until') : this.n === undefined ? 'str()' : typeof this.n === 'number' ? `str(${this.n})` : 'str(…)' }
    fixedSize() { return typeof this.n === 'number' ? this.n : null }
    readRaw(cur, scope) {
      if (this.o.until !== undefined) {
        const stop = typeof this.o.until === 'number' ? Uint8Array.of(this.o.until) : encodeText(this.o.until, 'latin1')
        const d = cur.stream.data
        let i = cur.pos
        const wide = this.enc.toLowerCase().startsWith('utf16') && stop.length === 1
        const step = wide ? 2 : 1
        while (i + stop.length * step <= cur.end) {
          if (wide ? d[i] === 0 && d[i + 1] === 0 : stop.every((x, j) => d[i + j] === x)) break
          i += step
        }
        if (i + stop.length * step > cur.end) { const b = cur.take(cur.end - cur.pos); scope.ctx.issue({ path: scope.path, kind: 'short', start: cur.pos - b.length, end: cur.pos, stream: cur.stream.name, message: `no terminator ${JSON.stringify(text(stop, 'latin1'))} before the end` }); return { k: 'str', v: text(b, this.enc) } }
        const b = cur.take(i - cur.pos)
        cur.take(stop.length * step)
        return { k: 'str', v: text(b, this.enc) }
      }
      const n = this.n === undefined ? cur.left : num(val(this.n, scope), 'the length', scope.path)
      let s = text(cur.take(n), this.enc)
      if (this.o.nul === 'stop') { const z = s.indexOf('\0'); if (z >= 0) s = s.slice(0, z) }
      return { k: 'str', v: s }
    }
    writeRaw(v, w, scope) {
      const b = encodeText(v, this.enc)
      w.put(b)
      if (this.o.until !== undefined) w.put(typeof this.o.until === 'number' ? Uint8Array.of(this.o.until) : encodeText(this.o.until, 'latin1'))
      else if (typeof this.n === 'number' && b.length < this.n) w.put(new Uint8Array(this.n - b.length))
    }
    untilNul() { const c = new Str(this.n, this.enc, { ...this.o, nul: 'stop' }, this.a); return wrap(c) }
  }
  class Magic extends Comp {
    constructor(bytes, a) { super('magic', a); this.bytes = bytes }
    get typeName() { return 'magic' }
    label() { return `magic(${showBytes(this.bytes)})` }
    fixedSize() { return this.bytes.length }
    readRaw(cur, scope) {
      const at = cur.pos
      const got = cur.take(this.bytes.length)
      const ok = got.every((x, i) => x === this.bytes[i])
      if (!ok) scope.ctx.issue({ path: scope.path, kind: 'magic', start: at, end: cur.pos, stream: cur.stream.name, message: `expected ${showBytes(this.bytes)}, got ${showBytes(got)}`, got: toHex(got, ' '), wanted: toHex(this.bytes, ' ') })
      return { k: 'magic', v: got.every(x => x >= 32 && x < 127) ? text(got, 'latin1') : toHex(got, ' '), ok }
    }
    writeRaw(v, w) { w.put(this.bytes) }
  }
  const showBytes = b => b.every(x => x >= 32 && x < 127) ? JSON.stringify(text(b, 'latin1')) : toHex(b, ' ')
  class Pad extends Comp {
    constructor(n, align, a) { super(align ? 'align' : 'pad', { hidden: true, ...a }); this.n = n; this.alignTo = align }
    label() { return this.alignTo ? `align(${this.n})` : `pad(${typeof this.n === 'number' ? this.n : '…'})` }
    fixedSize() { return this.alignTo ? null : typeof this.n === 'number' ? this.n : null }
    readRaw(cur, scope) {
      const n = this.alignTo ? (this.n - (cur.pos % this.n)) % this.n : num(val(this.n, scope), 'the padding', scope.path)
      cur.take(n)
      return { k: 'pad', v: null }
    }
    writeRaw(v, w) { const n = this.alignTo ? (this.n - (w.length % this.n)) % this.n : this.n; w.put(new Uint8Array(n)) }
  }
  class Computed extends Comp {
    constructor(fn, a) { super('computed', a); this.fn = fn }
    fixedSize() { return 0 }
    readRaw(cur, scope) { return { k: 'computed', v: this.fn(scope.r) } }
    writeRaw() {}
  }
  class Custom extends Comp {
    constructor(name, spec, args, a) { super('custom', a); this.name = name; this.spec = spec; this.args = args }
    get typeName() { return this.name }
    label() { return this.name }
    fixedSize() { const s = this.spec.size; return typeof s === 'number' ? s : typeof s === 'function' && s.length <= 1 ? safe(() => s(this.args)) : null }
    readRaw(cur, scope) {
      const n = this.spec.size === undefined ? cur.left : typeof this.spec.size === 'function' ? this.spec.size(this.args, scope.r) : this.spec.size
      const b = cur.take(num(n, 'the size', scope.path))
      return { k: 'custom', v: this.spec.decode(b, this.args, scope.r) }
    }
    writeRaw(v, w, scope) {
      if (!this.spec.encode) fail(`${this.name} has no encode().`, `component('${this.name}', { …, encode: (value, args) => bytes })`)
      w.put(asBytes(this.spec.encode(v, this.args, scope.r)))
    }
  }
  const safe = f => { try { return f() } catch (e) { return null } }

  // composition -----------------------------------------------------------------------------------------------------------
  const INTEGER_LIKE = /^(0|[1-9]\d*)$/
  class Struct extends Comp {
    constructor(name, fields, a) {
      super('struct', a)
      this.name = name; this.fieldList = null; this.fieldsFn = null; this._cache = null
      if (typeof fields === 'function') this.fieldsFn = fields
      else this.fieldList = checkFields(name, fields)
      this.custom = {}
    }
    get typeName() { return this.name || 'struct' }
    label() { return this.name || 'struct' }
    fields(ctx) {
      if (this.fieldList) return this.fieldList
      const reads = ctx ? ctx.paramReads : new Set()
      const key = JSON.stringify(Object.keys(PARAMS).map(k => [k, PARAMS[k].value]))
      if (!this._cache || this._cache.key !== key) this._cache = { key, list: checkFields(this.name, this.fieldsFn(paramsProxy(reads))) }
      return this._cache.list
    }
    fixedSize() { let n = 0; for (const [, c] of this.fields()) { const s = fixedOf(c); if (s === null) return null; n += s } return n }
    methods(m) {
      if (!isPlainObject(m)) fail(`${this.label()}.methods({ name: value => … }): functions of a decoded ${this.label()}.`)
      return this._with({}, c => { c.custom = { ...this.custom, ...m } })
    }
    readRaw(cur, scope, name, path, extra = {}) {
      const fields = this.fields(scope.ctx)
      const endian = this.a.endian !== undefined ? endianOf(this.a.endian, scope) : scope.endian
      const sc = new Scope({ ctx: scope.ctx, parent: scope, path, endian, comp: this, start: cur.pos, cur, index: extra.index, names: fields.map(f => f[0]) })
      const node = { k: 'struct', c: [], v: sc.obj, s: cur.pos }
      if (this.name) Object.defineProperty(sc.obj, '$type', { value: this.name, enumerable: false })     // which struct it is (cases of a choice differ)
      for (const [fname, fc] of fields) {
        sc.current = fname
        let child
        try {
          child = read(fc, cur, sc, fname, path ? `${path}.${fname}` : fname)
        } catch (e) {
          if (!(e instanceof Short)) throw e
          if (e.partial) { node.c.push(e.partial); setValue(sc, fname, fc, e.partial) }
          node.partial = true; node.e = cur.pos
          e.partial = node
          throw e
        }
        node.c.push(child)
        setValue(sc, fname, fc, child)
      }
      for (const child of node.c) if (child.t && child.t.a.check) verify(child, node, sc)
      return node
    }
    writeRaw(value, w, scope, name, path) {
      if (value === null || typeof value !== 'object') fail(`${path || this.label()}: a ${this.label()} is written from an object, not ${JSON.stringify(value)}.`)
      const fields = this.fields(scope.ctx)
      const obj = { ...value }
      const sc = new Scope({ ctx: scope.ctx, parent: scope, path, endian: this.a.endian !== undefined ? endianOf(this.a.endian, scope) : scope.endian, comp: this, obj, names: fields.map(f => f[0]), encoding: true })
      for (const [fname, fc] of fields) if (fc.a.derive && !(fname in value)) obj[fname] = fc.a.derive(sc.r)
      const spans = {}, patches = []
      for (const [fname, fc] of fields) {
        const at = w.length
        let v = obj[fname]
        if (v === undefined) v = defaultFor(fc, sc, `${path}.${fname}`)
        write(fc, v, w, sc, fname, path ? `${path}.${fname}` : fname)
        spans[fname] = [at, w.length]
        if (fc.a.check && !(fname in value && value.__keep_checks)) patches.push([fname, fc, at])
      }
      for (const [fname, fc, at] of patches) {
        const chk = fc.a.check
        const covered = chk.over ? chk.over.map(f => { if (!spans[f]) fail(`${path}.${fname}: the check covers '${f}', which isn't a field before it.`); return w.bytes(spans[f][0], spans[f][1]) }) : [w.bytes(spans[fields[0][0]][0], at)]
        const sum = chk.algo.compute(concat(covered))
        const tmp = new Writer()
        write(fc._with({ check: undefined, derive: undefined }), sum, tmp, sc, fname, `${path}.${fname}`)
        w.patch(at, tmp.bytes())
      }
    }
  }
  function endianOf(e, scope) {
    const x = typeof e === 'function' ? e(scope.r) : val(e, scope)        // r: what the enclosing struct has read (and r.$param)
    if (x !== 'le' && x !== 'be') fail(`${scope.path || 'endian'}: the byte order is 'le' or 'be', not ${JSON.stringify(x)}.`)
    return x
  }
  function checkFields(name, fields) {
    if (Array.isArray(fields)) {
      return fields.map((f, i) => {
        if (!Array.isArray(f) || f.length !== 2) fail(`struct('${name}', [...]): each field is [name, component] ([null, pad(2)] for an unnamed one).`)
        if (!f[1] || !f[1].__fmt_comp) fail(`${name}.${f[0] ?? '#' + i}: ${describe(f[1])} is not a component.`)
        return [f[0] === null ? `_${i}` : String(f[0]), f[0] === null ? f[1]._with({ hidden: true }) : f[1]]
      })
    }
    if (!isPlainObject(fields)) fail(`struct('${name}', { field: component, … }) takes its fields as an object, an array of [name, component], or p => ({ … }).`)
    return Object.keys(fields).map(k => {
      if (INTEGER_LIKE.test(k)) fail(`${name}: a field can't be called '${k}'.`, 'JavaScript puts names that look like numbers first in an object, so the fields would be read out of order. Use a name, or [name, component] pairs.')
      const c = fields[k]
      if (!c || !c.__fmt_comp) fail(`${name}.${k}: ${describe(c)} is not a component.`, isParam(c) ? 'A parameter is a value: use it inside a component, like array(u8).count(width).' : typeof c === 'function' ? 'A function here would be a builder; for a value worked out from other fields, use computed(r => …).' : '')
      return [k, c]
    })
  }
  const describe = x => x === undefined ? 'undefined' : x === null ? 'null' : typeof x === 'function' ? 'a function' : typeof x === 'object' ? (Array.isArray(x) ? 'an array' : 'an object') : JSON.stringify(x)
  function fixedOf(c) {
    if (c.a.size !== undefined) return typeof c.a.size === 'number' ? c.a.size : null
    if (c.a.lazy || c instanceof At || c instanceof When) return c instanceof At ? 0 : null
    return c.fixedSize()
  }
  function setValue(sc, name, comp, child) {
    sc.read.add(name)
    const hidden = !!(comp.a.hidden || name.startsWith('_'))           // lambdas still read it; values and tables don't show it
    if (child.lazy) Object.defineProperty(sc.obj, name, { enumerable: !hidden, configurable: true, get: lazyGetter(child) })
    else if (hidden) Object.defineProperty(sc.obj, name, { enumerable: false, configurable: true, writable: true, value: child.v })
    else sc.obj[name] = child.v
  }
  function lazyGetter(node) {
    const g = () => force(node).v
    g.__fmt_lazy = { at: node.s, size: node.e - node.s }
    return g
  }
  function defaultFor(c, sc, path) {
    if (c instanceof Magic || c instanceof Pad || c instanceof Computed) return null
    if (c.a.expect !== undefined) return c.a.expect
    if (c.a.check) return 0
    if (c instanceof When) return null
    if (c instanceof Choice) {                     // the case the record chooses, and that case's own default
      const key = typeof c.on === 'string' ? sc.obj[c.on] : val(c.on, sc)
      const hit = c.caseFor(key, sc) || (c.def ? ['default', c.def] : null)
      if (hit) return defaultFor(hit[1], sc, path)
    }
    if (c instanceof Int || c instanceof Float || c instanceof VarInt) return 0
    if (c.kind === 'enum') return Object.values(c.vals)[0]
    if (c.kind === 'flags') return []
    if (c instanceof Bytes) return typeof c.n === 'number' ? new Uint8Array(c.n) : new Uint8Array(0)
    if (c instanceof Str) return ''
    fail(`${path}: no value given, and ${c.label()} has none of its own.`)
  }
  function verify(child, node, sc) {
    const chk = child.t.a.check
    const data = child.stream || sc.cur.stream
    let covered
    if (chk.over) {
      covered = chk.over.map(f => {
        const c = node.c.find(x => x.n === f)
        if (!c) fail(`In ${sc.path}: the check of ${child.n} covers '${f}', which isn't a field of ${sc.comp.label()}.${didYouMean(f, node.c.map(x => x.n))}`)
        return c.v instanceof Uint8Array ? c.v : sc.cur.stream.data.subarray(c.s, c.e)      // bytes that were transformed: what they became
      })
    } else covered = [sc.cur.stream.data.subarray(node.s, child.s)]
    const computed = chk.algo.compute(concat(covered))
    const said = typeof child.v === 'number' ? child.v : child.raw
    child.check = { algo: chk.algo.name, over: chk.over, computed, ok: computed === said }
    if (computed !== said) sc.ctx.issue({ path: child.path, kind: 'check', start: child.s, end: child.e, stream: sc.cur.stream.name, said, computed, message: `${chk.algo.name}${chk.over ? ' over ' + chk.over.join(', ') : ''} is ${hex(computed)}, the data says ${hex(said)}` })
  }
  function concat(parts) {
    if (parts.length === 1) return parts[0]
    const n = parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(n)
    let at = 0
    for (const p of parts) { out.set(p, at); at += p.length }
    return out
  }

  class Arr extends Comp {
    constructor(elem, mode, a) { super('array', a); this.elem = elem; this.mode = mode || null }
    get typeName() { return 'array' }
    label() { return `array(${this.elem.label()})` }
    count(n) { return this._mode({ count: n }) }
    untilEnd() { return this._mode({ untilEnd: true }) }
    until(fn) { return this._mode({ until: fn }) }
    while(fn) { return this._mode({ while: fn }) }
    _mode(m) { if (this.mode) fail(`${this.label()} already says how many: .${Object.keys(this.mode)[0]}(…).`); return this._with({}, c => { c.mode = m }) }
    fixedSize() { return this.mode && typeof this.mode.count === 'number' && this.elem.fixedSize() !== null ? this.mode.count * this.elem.fixedSize() : null }
    readRaw(cur, scope, name, path) {
      const node = { k: 'array', c: [], v: [] }
      const m = this.mode || (this.a.size !== undefined ? { untilEnd: true } : fail(`${path}: ${this.label()} needs to know how many: .count(n), .untilEnd(), .until(r => …), .while(x => …), or .size(bytes).`))
      let n = Infinity
      if (m.count !== undefined) {
        n = num(val(m.count, scope), 'the count', path)
        const each = fixedOf(this.elem)
        if (each && n * each > cur.left) {
          scope.ctx.issue({ path, kind: 'count', start: cur.pos, end: cur.end, stream: cur.stream.name, message: `a count of ${n} can't fit: it needs at least ${n * each} bytes, and ${cur.left} are left` })
          n = Math.floor(cur.left / each)
        }
      }
      for (let i = 0; i < n; i++) {
        if ((m.untilEnd || m.until || m.while) && cur.pos >= cur.end) break
        if (++scope.ctx.items > scope.ctx.maxItems) fail(`${path}: more than ${scope.ctx.maxItems} items were read; is the count right?`)
        const before = cur.pos
        let child
        try {
          child = read(this.elem, cur, scope, i, `${path}[${i}]`, { index: i })
        } catch (e) {
          if (!(e instanceof Short)) throw e
          if (e.partial) { node.c.push(e.partial); node.v.push(e.partial.v) }
          node.partial = true
          if (m.count !== undefined) { e.partial = node; throw e }
          break
        }
        if (m.while && !m.while(child.v, scope.r)) { cur.pos = before; break }
        node.c.push(child)
        node.v.push(child.lazy ? { __fmt_lazy: true, at: child.s, size: child.e - child.s } : child.v)
        if (m.until) { scope.last = child.v; const stop = m.until(scope.r); scope.last = undefined; if (stop) break }
        if (cur.pos === before && !(fixedOf(this.elem) === 0)) {
          scope.ctx.issue({ path: `${path}[${i}]`, kind: 'stuck', start: before, end: before, stream: cur.stream.name, message: 'an element read no bytes; stopped' })
          break
        }
      }
      return node
    }
    writeRaw(value, w, scope, name, path) {
      if (!Array.isArray(value)) fail(`${path}: an array is written from an array, not ${describe(value)}.`)
      value.forEach((v, i) => write(this.elem, v, w, scope, i, `${path}[${i}]`, { index: i }))
    }
  }

  function keyOf(v) {
    if (Array.isArray(v)) return v.map(keyOf).join('.')
    if (v instanceof Uint8Array) return toHex(v)
    return String(v)
  }
  class Choice extends Comp {
    constructor(on, cases, name, a) {
      super('choice', a)
      this.on = on; this.name = name || null
      this.cases = new Map(); this.def = null; this.matchers = []; this.heuristics = []
      for (const [k, c] of Object.entries(cases || {})) this._add(k, c)
    }
    get typeName() { return this.name ? `table ${this.name}` : 'choice' }
    _add(k, c) {
      if (!c || !c.__fmt_comp) fail(`choice case ${k}: ${describe(c)} is not a component.`)
      if (k === 'default') this.def = c
      else this.cases.set(String(k), c)
    }
    add(match, comp, o = {}) {
      if (typeof match === 'function') this.matchers.push({ test: match, comp, doc: o.doc })
      else if (isPlainObject(match)) this.matchers.push({ test: (v, r) => Object.entries(match).every(([k, x]) => { const got = r ? r[k] : undefined; return got === x || (Array.isArray(got) && got.includes(x)) }), comp, key: match, doc: o.doc })
      else this._add(keyOf(match), comp)
      return this
    }
    heuristic(comp, test) { this.heuristics.push({ comp, test }); return this }
    caseFor(key, scope) {
      const k = keyOf(key)
      if (this.cases.has(k)) return [k, this.cases.get(k)]
      if (Array.isArray(key)) for (const x of key) if (this.cases.has(keyOf(x))) return [keyOf(x), this.cases.get(keyOf(x))]
      for (const m of this.matchers) if (m.test(key, scope && scope.r)) return [m.key ? JSON.stringify(m.key) : 'match', m.comp]
      return null
    }
    readRaw(cur, scope, name, path, extra) {
      const key = typeof this.on === 'string' ? scope.r[this.on] : val(this.on, scope)
      let hit = this.caseFor(key, scope)
      if (!hit && this.heuristics.length) {
        for (const h of this.heuristics) {
          const trial = new Ctx(), tcur = new Cursor(cur.stream, cur.pos, cur.end)
          try {
            const n = read(h.comp, tcur, new Scope({ ctx: trial, parent: scope, path }), name, path)
            if (!trial.issues.length && (!h.test || h.test(n.v))) { hit = ['heuristic', h.comp]; break }
          } catch (e) { if (!(e instanceof Short) && !(e instanceof FormatError)) throw e }
        }
      }
      if (!hit && this.def) hit = ['default', this.def]
      if (!hit) {
        scope.ctx.issue({ path, kind: 'choice', start: cur.pos, end: cur.pos, stream: cur.stream.name, message: `no case for ${JSON.stringify(key)}${this.name ? ` in ${this.name}` : ''}` })
        return { k: 'choice', v: null, key: keyOf(key) }
      }
      const inner = read(hit[1], cur, scope, name, path, extra)
      return { k: 'choice', key: keyOf(key), case: hit[0], c: [inner], v: inner.v }
    }
    writeRaw(value, w, scope, name, path) {
      const key = typeof this.on === 'string' ? scope.obj[this.on] : val(this.on, scope)
      const hit = this.caseFor(key, scope) || (this.def ? ['default', this.def] : null)
      if (!hit) fail(`${path}: no case for ${JSON.stringify(key)}.`)
      write(hit[1], value, w, scope, name, path)
    }
  }

  class At extends Comp {
    constructor(pos, comp, a) { super('at', a); this.pos = pos; this.comp = comp; this.base = 'stream' }
    get typeName() { return `at(${this.comp.label()})` }
    from(where) { return this._with({}, c => { c.base = where }) }
    fixedSize() { return 0 }
    origin(scope) {
      if (typeof this.base === 'function') return this.base(scope.r)
      if (this.base === 'parent') return scope.start
      return 0
    }
    readRaw(cur, scope, name, path) {
      const p = this.origin(scope) + num(val(this.pos, scope), 'the offset', path)
      const c2 = new Cursor(cur.stream, p, cur.stream.data.length)
      if (p > cur.stream.data.length) { scope.ctx.issue({ path, kind: 'offset', start: cur.pos, end: cur.pos, stream: cur.stream.name, message: `the offset ${hex(p)} is past the end (${hex(cur.stream.data.length)})` }); return { k: 'at', v: null, s: p, e: p } }
      const inner = read(this.comp, c2, scope, name, path)
      return { k: 'at', c: [inner], v: inner.v, s: inner.s, e: inner.e, positioned: true }
    }
    writeRaw(value, w, scope, name, path) {
      const p = this.origin(scope) + num(val(this.pos, scope), 'the offset', path)
      const w2 = new Writer()
      write(this.comp, value, w2, scope, name, path)
      if (!scope.ctx.placed) fail(`${path}: a positioned part is encoded inside encode().`)
      scope.ctx.placed.push({ at: p, bytes: w2.bytes(), path })
    }
  }
  class Ptr extends Comp {
    constructor(off, comp, a) { super('ptr', a); this.off = off; this.comp = comp; this.baseFn = null }
    get typeName() { return `ptr(${this.comp.label()})` }
    base(fn) { return this._with({}, c => { c.baseFn = fn }) }
    fixedSize() { return this.off.fixedSize() }
    readRaw(cur, scope, name, path) {
      const offNode = read(this.off, cur, scope, 'offset', `${path}#offset`)
      const base = this.baseFn ? val(this.baseFn, scope) : 0
      const p = base + Number(offNode.v)
      if (p > cur.stream.data.length) { scope.ctx.issue({ path, kind: 'offset', start: offNode.s, end: offNode.e, stream: cur.stream.name, message: `points at ${hex(p)}, past the end` }); return { k: 'ptr', v: null, c: [offNode] } }
      const target = read(this.comp, new Cursor(cur.stream, p), scope, name, path)
      target.positioned = true
      return { k: 'ptr', v: target.v, c: [offNode, target], to: p }
    }
    writeRaw(v, w, scope, name, path) { fail(`${path}: encoding ptr(…) isn't supported: where the target goes is a choice the value doesn't make.`, 'Write the offset as a field and the target with at(r => r.offset, …), which encode() can place.') }
  }
  class When extends Comp {
    constructor(cond, comp, a) { super('when', a); this.cond = cond; this.comp = comp }
    get typeName() { return `when(${this.comp.label()})` }
    readRaw(cur, scope, name, path) {
      if (!val(this.cond, scope)) return { k: 'when', v: null, absent: true }
      const inner = read(this.comp, cur, scope, name, path)
      return { k: 'when', c: [inner], v: inner.v }
    }
    writeRaw(v, w, scope, name, path) { if (val(this.cond, scope)) write(this.comp, v, w, scope, name, path) }
  }
  class Union extends Comp {
    constructor(name, alts, a) { super('union', a); this.name = name; this.alts = Object.entries(alts) }
    readRaw(cur, scope, name, path) {
      const start = cur.pos, node = { k: 'union', c: [], v: {} }
      let end = start
      for (const [n, c] of this.alts) {
        const c2 = new Cursor(cur.stream, start, cur.end)
        try { const x = read(c, c2, scope, n, `${path}.${n}`); node.c.push(x); node.v[n] = x.v; end = Math.max(end, c2.pos) }
        catch (e) { if (!(e instanceof Short)) throw e; node.v[n] = null }
      }
      cur.pos = end
      return node
    }
    writeRaw(v, w, scope, name, path) { const [n, c] = this.alts[0]; write(c, v[n], w, scope, n, `${path}.${n}`) }
  }
  class Sub extends Comp {
    constructor(n, a) { super('sub', a); this.n = n; this.vias = []; this.then_ = null }
    get typeName() { return 'sub' }
    label() { return `sub(${typeof this.n === 'number' ? this.n : '…'})${this.vias.length ? '.via(…)' : ''}${this.then_ ? `.then(${this.then_.label()})` : ''}` }
    via(...ts) { return this._with({}, c => { c.vias = [...this.vias, ...ts] }) }
    then(comp) { if (!comp || !comp.__fmt_comp) fail('sub(…).then(grammar): what the bytes hold.'); return this._with({}, c => { c.then_ = comp }) }
    fixedSize() { return typeof this.n === 'number' ? this.n : null }
    readRaw(cur, scope, name, path) {
      const n = this.n === undefined ? cur.left : num(val(this.n, scope), 'the size', path)
      let data = cur.take(n)
      const names = []
      for (const t0 of this.vias) {
        const t = typeof t0 === 'function' && !t0.__fmt_transform ? t0(scope.r) : t0
        if (t === null || t === undefined) continue
        if (!t.__fmt_transform) fail(`${path}: .via(…) takes transforms (zlib(), xor(key) …), or r => a transform.`)
        try { data = t.decode(data, scope.r) } catch (e) {
          scope.ctx.issue({ path, kind: 'transform', start: cur.pos - n, end: cur.pos, stream: cur.stream.name, message: `${t.name}: ${e.message}` })
          return { k: 'sub', v: data, failed: true }
        }
        names.push(t.name)
      }
      if (!names.length && !this.then_) return { k: 'bytes', v: data }
      const stream = names.length ? scope.ctx.stream(new Stream(data, { name: `${path} (${names.join(', ')})`, parent: cur.stream, via: names })) : cur.stream
      if (!this.then_) return { k: 'sub', v: data, inner: stream }
      const c2 = names.length ? new Cursor(stream) : new Cursor(cur.stream, cur.pos - n, cur.pos)
      let inner
      try { inner = read(this.then_, c2, scope, name, path) }
      catch (e) { if (!(e instanceof Short)) throw e; inner = e.partial || { k: 'partial', v: null, s: c2.start, e: c2.pos } }
      if (c2.pos < c2.end) inner.left = c2.end - c2.pos
      return { k: 'sub', c: [inner], v: inner.v, inner: stream !== cur.stream ? stream : null }
    }
    writeRaw(v, w, scope, name, path) {
      let data
      if (this.then_) { const w2 = new Writer(); write(this.then_, v, w2, scope, name, path); data = w2.bytes() } else data = asBytes(v)
      for (const t0 of [...this.vias].reverse()) {
        const t = typeof t0 === 'function' && !t0.__fmt_transform ? t0(scope.r) : t0
        if (t) { if (!t.encode) fail(`${t.name} can't encode.`); data = t.encode(data, scope.r) }
      }
      w.put(data)
    }
  }

  // a compressed stream that says where it ends (deflate, zlib, gzip): inflated as it's read, taking exactly its bytes
  class Inflate extends Comp {
    constructor(codec, a) { super('inflate', a); this.codec = codec }
    get typeName() { return `inflate(${this.codec})` }
    readRaw(cur, scope, name, path) {
      const data = cur.stream.data.subarray(cur.pos, cur.end)
      const r = ask({ do: 'fmt_codec', codec: this.codec, mode: 'decode', b64: b64(data), stream: true })
      cur.pos += r.used
      return { k: 'inflate', v: unb64(r.b64), used: r.used }
    }
    writeRaw(v, w) { w.put(unb64(ask({ do: 'fmt_codec', codec: this.codec, mode: 'encode', b64: b64(asBytes(v)) }).b64)) }
  }

  // --- reading and writing one component ---------------------------------------------------------------------------------
  function read(c, cur, scope, name, path, extra) {
    const a = c.a
    const start = cur.pos
    if (a.lazy) {
      const n = a.size !== undefined ? num(val(a.size, scope), 'the size', path) : fixedOf(c)
      if (n === null && !(c instanceof At)) fail(`${path}: .lazy() needs to know how many bytes to skip: give it a .size(…) or a fixed size.`)
      const snapshot = new Scope({ ctx: scope.ctx, parent: scope.parent, path: scope.path, endian: scope.endian, comp: scope.comp, start: scope.start, obj: scope.obj, names: scope.names })
      const node = { k: 'lazy', t: c, n: name, path, s: c instanceof At ? val(c.pos, scope) + c.origin(scope) : start, e: 0, st: cur.stream, lazy: true }
      node.e = c instanceof At ? node.s + (fixedOf(c.comp) || 0) : start + n
      node.force = () => read(c._with({ lazy: false }), new Cursor(cur.stream, c instanceof At ? start : start, cur.end), snapshot, name, path, extra)
      if (!(c instanceof At)) { cur.need(n); cur.pos = start + n }
      return node
    }
    let node
    try {
      if (a.size !== undefined && !(c instanceof Sub)) {
        const n = num(val(a.size, scope), 'the size', path)
        let end = start + n
        if (end > cur.end) {
          scope.ctx.issue({ path, kind: 'short', start, end: cur.end, stream: cur.stream.name, message: `is ${n} bytes, but only ${cur.end - start} are left` })
          end = cur.end
        }
        const inner = new Cursor(cur.stream, start, end)
        try { node = c.readRaw(inner, scope, name, path, extra) }
        catch (e) {
          if (!(e instanceof Short)) throw e
          if (!e.recorded) scope.ctx.issue({ path, kind: 'short', start: e.pos, end: e.end, stream: cur.stream.name, message: e.message + ` (inside ${n} bytes)` })
          node = e.partial || { k: 'partial', v: null }
          node.partial = true
        }
        if (inner.pos < end && !node.partial) node.left = end - inner.pos
        cur.pos = end
      } else node = c.readRaw(cur, scope, name, path, extra)
    } catch (e) {
      if (e instanceof Short) {
        if (!e.recorded) { scope.ctx.issue({ path, kind: 'short', start: e.pos, end: e.end, stream: cur.stream.name, message: e.message }); e.recorded = true }
        if (e.partial && !e.partial.t) Object.assign(e.partial, { t: c, n: name, path, st: cur.stream, e: cur.pos })
      }
      throw e
    }
    node.t = c; node.n = name; node.path = path; node.st = node.st || cur.stream
    if (!node.positioned) { node.s = start; node.e = cur.pos }
    if (a.map && node.v !== null) node.v = a.map[0](node.v)
    if (a.expect !== undefined && !same(node.v, a.expect)) scope.ctx.issue({ path, kind: 'expect', start: node.s, end: node.e, stream: cur.stream.name, got: jsonify(node.v), wanted: jsonify(a.expect), message: `expected ${short(jsonify(a.expect))}, got ${short(jsonify(node.v))}` })
    if (a.valid) {
      const ok = typeof a.valid === 'function' ? a.valid(node.v, scope.r) : Array.isArray(a.valid) ? node.v >= a.valid[0] && node.v <= a.valid[1] : true
      if (!ok) { const why = typeof a.validWhy === 'function' ? a.validWhy(node.v, scope.r) : a.validWhy; scope.ctx.issue({ path, kind: 'valid', start: node.s, end: node.e, stream: cur.stream.name, message: why ? `${short(jsonify(node.v))}: ${why}` : `${short(jsonify(node.v))} is not valid here` }) }
    }
    if (node.k === 'enum' && node.unknown) scope.ctx.issue({ path, kind: 'enum', start: node.s, end: node.e, stream: cur.stream.name, message: `${node.raw} is not one of ${Object.keys(c.vals).join(', ')}` })
    if (typeof a.doc === 'function') { try { node.docv = docText(a.doc(node.v, scope.r)) } catch (e) { node.docv = `(doc: ${e.message})` } }
    if (a.label) node.v = { [a.label]: node.v }
    return node
  }
  function force(node) {
    if (!node.lazy) return node
    if (!node.forced) { node.forced = node.force(); node.forced.n = node.n }
    return node.forced
  }

  class Writer {
    constructor() { this.buf = new Uint8Array(256); this.length = 0 }
    // bytes at a given offset of the whole (at(…)); laid out by encode() after the parts in order
    place(at, bytes, path) { (this.placed || (this.placed = [])).push({ at, bytes, path }) }
    grow(n) { if (this.length + n > this.buf.length) { const b = new Uint8Array(Math.max(this.buf.length * 2, this.length + n)); b.set(this.buf.subarray(0, this.length)); this.buf = b } }
    reserve(n) { this.grow(n); const s = this.buf.subarray(this.length, this.length + n); this.length += n; return s }
    put(bytes) { this.grow(bytes.length); this.buf.set(bytes, this.length); this.length += bytes.length }
    patch(at, bytes) { this.buf.set(bytes, at) }
    bytes(a = 0, b = this.length) { return this.buf.slice(a, b) }
  }
  function write(c, value, w, scope, name, path, extra) {
    const a = c.a
    if (a.label && value && typeof value === 'object' && a.label in value) value = value[a.label]
    if (a.map && a.map[1]) value = a.map[1](value)
    else if (a.map && value !== null && typeof value !== 'object') fail(`${path}: .map() needs an inverse to encode: .map(decode, encode).`)
    if (a.size !== undefined && !(c instanceof Sub)) {
      const n = num(val(a.size, scope), 'the size', path)
      const w2 = new Writer()
      c.writeRaw(value, w2, scope, name, path, extra)
      const b = w2.bytes()
      if (b.length > n) fail(`${path}: encodes to ${b.length} bytes, but its size is ${n}.`)
      w.put(b); if (b.length < n) w.put(new Uint8Array(n - b.length))
      return
    }
    c.writeRaw(value, w, scope, name, path, extra)
  }
  function encode(comp, value, o = {}) {
    if (!comp || !comp.__fmt_comp) fail('encode(grammar, value): the grammar first.')
    const ctx = new Ctx(), w = new Writer()
    ctx.placed = []
    write(comp, value, w, new Scope({ ctx, path: comp.name || '', encoding: true }), comp.name || '', comp.name || '')
    let out = w.bytes()
    if (ctx.placed.length) {
      const end = Math.max(out.length, ...ctx.placed.map(p => p.at + p.bytes.length))
      const all = new Uint8Array(end), set = new Uint8Array(end)
      all.set(out); set.fill(1, 0, out.length)
      for (const p of ctx.placed) {
        for (let i = 0; i < p.bytes.length; i++) {
          const k = p.at + i
          if (set[k] && all[k] !== p.bytes[i]) fail(`${p.path}: placed at ${hex(p.at)}, but byte ${hex(k)} is already ${hex(all[k])} (it would be ${hex(p.bytes[i])}).`, 'Two parts claim the same bytes: check the offsets in the value.')
          all[k] = p.bytes[i]; set[k] = 1
        }
      }
      out = all
    }
    return src.bytes(out, { name: o.name || `${comp.label()} (encoded)` })
  }
  function roundtrip(comp, bytes) {
    const data = asBytes(bytes)
    const d = decode(src.bytes(data), comp)
    const back = encode(comp, d.run()).data()
    const n = Math.min(back.length, data.length)
    let i = 0
    while (i < n && back[i] === data[i]) i++
    if (i === n && back.length === data.length) return { same: true, size: data.length }
    const leaf = d.leaves().find(l => l.start <= i && i < l.end)
    return { same: false, at: i, field: leaf ? leaf.path : null, was: data[i], now: back[i], sizes: [data.length, back.length] }
  }
  function mutate(comp, value, o = {}) {
    const out = []
    const fieldsOf = comp instanceof Struct ? comp.fields() : []
    const names = o.fields || fieldsOf.filter(([, c]) => c instanceof Int || c.a.check || c.a.derive).map(([n]) => n)
    for (const fname of names) {
      const fc = (fieldsOf.find(f => f[0] === fname) || [])[1]
      if (!fc) fail(`mutate: ${comp.label()} has no field ${fname}.${didYouMean(fname, fieldsOf.map(f => f[0]))}`)
      const base = encode(comp, value)
      const d = decode(base, comp).run()
      const variants = []
      if (fc.a.check) variants.push(['wrong check', { ...d, [fname]: (d[fname] ^ 1), __keep_checks: true }])
      const int = fc instanceof Int ? fc : fc instanceof Enum ? fc.base : null
      if (int) for (const x of [int.min(), int.min() + 1, d[fname] - 1, d[fname] + 1, int.max() - 1, int.max()]) if (x >= int.min() && x <= int.max() && x !== d[fname]) variants.push([`${fname} = ${x}`, { ...d, [fname]: x }])
      for (const [what, v] of variants) {
        try { out.push({ field: fname, what, bytes: toHex(encodeRaw(comp, v), ' ') }) } catch (e) { out.push({ field: fname, what, error: e.message }) }
      }
    }
    return o.take ? out.slice(0, o.take) : out
  }
  function encodeRaw(comp, value) {
    const keep = !!value.__keep_checks
    const c = keep ? withoutChecks(comp) : comp
    const v = { ...value }; delete v.__keep_checks
    return encode(c, v)
  }
  function withoutChecks(comp) {
    if (!(comp instanceof Struct)) return comp
    const list = comp.fields().map(([n, c]) => [n, c.a.check || c.a.derive ? c._with({ check: undefined, derive: undefined }) : c])
    return struct(comp.name, list)
  }

  // --- decoding: a handle on the result (a node of the DAG: nothing is read until it's asked for) -----------------------
  const RESULTS = new Map()                 // source → Map(grammar → result), for this run
  function runDecode(source, comp) {
    let per = RESULTS.get(source)
    if (!per) RESULTS.set(source, per = new Map())
    const key = comp
    if (per.has(key)) return per.get(key)
    const stream = source.stream()
    const ctx = new Ctx()
    ctx.stream(stream)
    const scope = new Scope({ ctx, path: '' })
    const cur = new Cursor(stream)
    let node
    const t0 = Date.now()
    try { node = read(comp, cur, scope, comp.name || '', comp.name || '') }
    catch (e) {
      if (!(e instanceof Short)) throw e
      node = e.partial || { k: 'partial', v: null, s: 0, e: cur.pos, t: comp, n: comp.name || '', path: comp.name || '', st: stream }
    }
    const result = { node, ctx, stream, ms: Date.now() - t0, left: cur.end - cur.pos }
    per.set(key, result)
    return result
  }
  function decode(source, comp, o = {}) {
    if (!comp || !comp.__fmt_comp) fail('decode(source, grammar): the grammar is a component, like struct(…) or u32.le.')
    return handle({ source: toSource(source), comp }, [])
  }

  function childOf(node, key) {
    node = force(node)
    while (node && (node.k === 'choice' || node.k === 'at' || node.k === 'when' || node.k === 'sub' || (node.k === 'ptr'))) {
      node = force(node.k === 'ptr' ? node.c && node.c[1] : node.c && node.c[0])
    }
    if (!node || !node.c) return null
    if (node.k === 'array') return node.c[key] ? force(node.c[key]) : null
    const c = node.c.find(x => x.n === key)
    return c ? force(c) : null
  }
  function compAt(comp, path) {
    let c = comp
    for (const k of path) {
      c = innerOf(c)
      if (!c) return null
      if (c instanceof Arr) { c = c.elem; continue }
      if (c instanceof Struct) { const f = c.fields().find(x => x[0] === k); c = f ? f[1] : null; continue }
      return null
    }
    return c
  }
  function innerOf(c) {
    while (c && (c instanceof At || c instanceof When || c instanceof Ptr || (c instanceof Sub && c.then_))) c = c instanceof Sub ? c.then_ : c.comp
    return c
  }
  function possibleKeys(c) {
    c = innerOf(c)
    if (!c) return null
    if (c instanceof Struct) return c.fieldList || c.fieldsFn ? c.fields().filter(([n, x]) => !n.startsWith('_') && !(x.a.hidden && x.kind === 'pad')).map(f => f[0]) : null
    if (c instanceof Choice) {
      const out = new Set()
      for (const x of [...c.cases.values(), c.def, ...c.matchers.map(m => m.comp)]) { if (!x) continue; const ks = possibleKeys(x); if (ks === null) return null; ks.forEach(k => out.add(k)); if (x.a.label) out.add(x.a.label) }
      return [...out]
    }
    return null
  }
  // a handle's own methods that a script never needs (ninq's code reaches them through __self)
  const HANDLE_INTERNAL = new Set(['node', 'result'])
  function handle(root, path) {
    const h = {
      __fmt_handle: true,
      path: () => (root.comp.name || '') + path.map(k => typeof k === 'number' ? `[${k}]` : `.${k}`).join(''),
      result: () => runDecode(root.source, root.comp),
      node() {
        let n = this.result().node
        for (const k of path) { n = childOf(n, k); if (!n) fail(`${this.path()}: there is nothing at ${k} in what was decoded.`, 'An array may be shorter, or a choice took another case.') }
        return force(n)
      },
      run() { return this.node().v },
      grammar: () => compAt(root.comp, path),
      span() { const n = this.node(); return { start: n.s, end: n.e, size: n.e - n.s, stream: (n.st || this.result().stream).name, address: hex(((n.st || this.result().stream).base || 0) + n.s) } },
      issues() { const p = this.path(), all = this.result().ctx.issues; return path.length ? all.filter(i => i.path === p || i.path.startsWith(p + '.') || i.path.startsWith(p + '[')) : all },
      ok() { return this.issues().length === 0 },
      bytes() { const n = this.node(); const st = n.inner || n.st || this.result().stream; return n.inner ? new Source(() => n.inner, n.inner.name) : new Source(() => new Stream(st.data.subarray(n.s, n.e), { name: `${this.path()} bytes`, base: st.base + n.s }), `${this.path()} bytes`) },
      decode(comp) { return decode(this.bytes(), comp) },
      hex() { return toHex(this.bytes().data(), ' ') },
      leaves(o) { return leavesOf(this.node(), this.result(), o) },
      tree(o) { return treeOf(this.node(), this.result(), o) },
      docs() { return docsOf(compAt(root.comp, path) || root.comp, this) },
      is(comp) { const n = this.node(); return n.t === comp || (n.k === 'choice' && n.c && n.c[0].t === comp) },
      stats() { const r = this.result(); return { ms: r.ms, issues: r.ctx.issues.length, size: r.stream.size, read: r.node.e - r.node.s, left: r.left } },
      toJSON() { return jsonify(this.run()) },
      as(widget) { return tileOf(this, widget) },
      get __fmt_tile() { return () => tileOf(this, null) },
    }
    Object.assign(h, queryMethods(() => h.run(), h))
    const custom = (innerOf(compAt(root.comp, path)) || {}).custom || {}
    const keys = () => possibleKeys(compAt(root.comp, path))
    return new Proxy(h, {
      get(t, k) {
        if (typeof k === 'symbol') return t[k]
        if (k === '__self') return t                         // for ninq's own code: the methods, whatever the fields are called
        // a field of the grammar wins over a method of the same name (value, count, size, node …); $name is always the method
        const own = x => typeof x === 'function' ? x.bind(t) : x
        const method = m => m in t && !HANDLE_INTERNAL.has(m)
        if (k.startsWith('$') && method(k.slice(1)) && !k.startsWith('$$')) return own(t[k.slice(1)])
        if (method(k) && !(typeof k === 'string' && !k.startsWith('__') && (keys() || []).includes(k))) return own(t[k])
        if (QUIET.has(k) || k.startsWith('__')) return undefined
        if (Object.prototype.hasOwnProperty.call(custom, k)) return (...args) => custom[k](t.run(), ...args)
        if (INTEGER_LIKE.test(k)) return handle(root, [...path, Number(k)])
        const ks = keys()
        if (ks && !ks.includes(k)) {
          const label = (innerOf(compAt(root.comp, path)) || root.comp).label()
          const methods = Object.keys(t).filter(m => !m.startsWith('__') && !HANDLE_INTERNAL.has(m) && typeof t[m] === 'function')
          const moved = { get: 'run', value: 'run', fields: 'leaves', filter: 'where', take: 'limit', find: 'where(…).first' }[k]
          fail(`${label} has no field or method ${k}.${moved ? ` Did you mean ${moved}()?` : didYouMean(k, [...ks, ...methods])}`, `Fields: ${ks.join(', ')}. Methods: ${methods.join(', ')}.`)
        }
        return handle(root, [...path, k])
      },
    })
  }
  // queries over decoded values, in the script (lambdas get plain values). The names are ninq's (rows of a plan): select
  // (or map), where, sort, limit, unique, pick, first, last, at, count, any, every; run() gives the rows now.
  function queryMethods(getter, owner) {
    const q = fn => query(() => fn(asArray(getter(), owner)))
    const by = f => typeof f === 'function' ? f : typeof f === 'string' ? (x => x && x[f]) : (x => x)
    return {
      select: f => q(xs => xs.map((x, i) => f(x, i))),
      map: f => q(xs => xs.map((x, i) => f(x, i))),
      where: f => q(xs => xs.filter((x, i) => f(x, i))),
      sort: f => q(xs => { const k = by(f); return [...xs].sort((a, b) => { const x = k(a), y = k(b); return x > y ? 1 : x < y ? -1 : 0 }) }),
      limit: n => q(xs => xs.slice(0, n)),
      unique: f => q(xs => { const k = by(f), seen = new Set(); return xs.filter(x => { const v = JSON.stringify(jsonify(k(x))); if (seen.has(v)) return false; seen.add(v); return true }) }),
      pick: (...names) => q(xs => names.flat().length === 1 ? xs.map(x => x && x[names.flat()[0]]) : xs.map(x => Object.fromEntries(names.flat().map(n => [n, x && x[n]])))),
      first: () => asArray(getter(), owner)[0],
      last: () => { const xs = asArray(getter(), owner); return xs[xs.length - 1] },
      at: n => { const xs = asArray(getter(), owner); return xs[n < 0 ? xs.length + n : n] },
      count: () => asArray(getter(), owner).length,
      any: f => asArray(getter(), owner).some((x, i) => f(x, i)),
      every: f => asArray(getter(), owner).every((x, i) => f(x, i)),
    }
  }
  function asArray(v, owner) {
    if (Array.isArray(v)) return v
    fail(`${owner && owner.path ? owner.path() : 'This'} is ${describe(v)}, not a list: select/where/count work on lists.`)
  }
  const QUERY_MOVED = { get: 'run', value: 'run', filter: 'where', take: 'limit', find: 'where(…).first', length: 'count' }
  function query(run) {
    const q = { __fmt_query: true, run, toJSON: () => jsonify(run()), as: widget => tileOf({ run, path: () => 'query', __query: true }, widget), ...queryMethods(run, { path: () => 'the query' }) }
    q.__fmt_tile = () => tileOf({ run, path: () => 'query', __query: true }, null)
    return new Proxy(q, {
      get(t, k) {
        if (typeof k === 'symbol' || k in t) return t[k]
        if (QUIET.has(k) || k.startsWith('__')) return undefined
        const names = Object.keys(t).filter(n => !n.startsWith('__'))
        fail(`A query has no ${String(k)}.${QUERY_MOVED[k] ? ` Use .${QUERY_MOVED[k]}${QUERY_MOVED[k].includes('(') ? '' : '()'}.` : didYouMean(k, names)}`, `It has: ${names.join(', ')}.`)
      },
    })
  }

  // --- what a person sees: leaves (for the hex overlay), a tree, tiles ----------------------------------------------------
  function leavesOf(node, result, o = {}) {
    const out = [], limit = o.limit || 20000
    const stream = o.stream || result.stream
    const walk = (n, depth) => {
      if (out.length >= limit || !n) return
      if (n.lazy && !n.forced) { out.push({ path: n.path, start: n.s, end: n.e, kind: 'lazy', value: `‹lazy +${n.e - n.s}›`, stream: n.st }); return }
      n = force(n)
      const kids = n.c && n.c.length && !(n.k === 'sub' && n.inner && n.inner !== stream)
      if (kids && n.k !== 'bits' && n.k !== 'ptr') { for (const c of n.c) walk(c, depth + 1); return }
      if (n.k === 'ptr' && n.c) { walk(n.c[0], depth + 1); if (n.c[1]) walk(n.c[1], depth + 1); return }
      if ((n.st || stream) !== stream && !o.all) return
      out.push({ path: n.path, name: n.n, start: n.s, end: n.e, kind: n.t ? n.t.typeName : n.k, value: n.v, doc: docLine(n), issue: issueAt(result, n), check: n.check, hidden: !!(n.t && (n.t.a.hidden || (typeof n.n === 'string' && n.n.startsWith('_')))), color: n.t && n.t.a.color, show: n.t && n.t.a.show })
    }
    walk(node, 0)
    return out
  }
  function issueAt(result, n) { const i = result.ctx.issues.find(x => x.path === n.path); return i ? i.message : null }
  function docLine(n) {
    const d = n.t ? docOf(n.t) : null
    const parts = []
    if (d && d.summary) parts.push(d.summary)
    if (n.docv) parts.push(n.docv)
    if (d && d.units) parts.push(`(${d.units})`)
    if (n.k === 'enum' && n.t) parts.push(`${n.raw} = ${n.v}`)
    return parts.join(' — ') || null
  }
  function display(n) {
    const how = n.t && n.t.a.show
    const v = n.v
    if (how === 'hex' || how === 'address') return typeof v === 'number' ? hex(v) : jsonify(v)
    if (how === 'redacted') return '‹redacted›'
    if (how === 'date' && v instanceof Date) return v.toISOString()
    if (typeof how === 'function') { try { return short(how(v)) } catch (e) { return jsonify(v) } }
    return jsonify(v)
  }
  function layoutOf(tree, depth, base = 0) {
    const out = []
    const walk = (n, d, lane) => {
      if (!n || n.more || n.stream) return
      if (d > 0 && n.start !== undefined && n.end !== undefined && n.end > n.start && (d === depth || !n.children))
        out.push({ name: n.path || n.name, start: base + n.start, end: base + n.end, size: n.end - n.start, lane: lane || n.name, kind: n.kind, ...(n.value !== undefined && typeof n.value !== 'object' ? { value: n.value } : {}), ...(n.issue ? { issue: n.issue } : {}) })
      if (d < depth) for (const c of n.children || []) walk(c, d + 1, d === 0 ? c.name : lane)
    }
    walk(tree, 0, null)
    return out
  }
  function treeOf(node, result, o = {}) {
    let budget = o.limit || 4000
    const walk = (n) => {
      if (budget-- <= 0) return { name: '…', more: true }
      if (n.lazy && !n.forced) return { name: String(n.n), path: n.path, kind: 'lazy', start: n.s, end: n.e, value: `‹lazy +${hex(n.e - n.s)}›` }
      n = force(n)
      const out = { name: String(n.n ?? ''), path: n.path, kind: n.t ? n.t.typeName : n.k, start: n.s, end: n.e }
      if (n.st && n.st !== result.stream) out.stream = n.st.name
      const d = docLine(n); if (d) out.doc = d
      const i = issueAt(result, n); if (i) out.issue = i
      if (n.check) out.check = n.check.ok ? 'ok' : 'bad'
      if (n.key !== undefined) out.case = n.key
      if (n.left) out.left = n.left
      if (n.t && n.t.a.hidden) out.hidden = true
      let kids = n.c
      if (kids && (n.k === 'choice' || n.k === 'when' || n.k === 'at' || n.k === 'sub') && kids.length === 1 && kids[0].c) kids = force(kids[0]).c
      if (kids && kids.length && n.k !== 'bits') {
        out.children = []
        for (const c of kids) { if (budget <= 0) { out.children.push({ name: `… ${kids.length - out.children.length} more`, more: true }); break } out.children.push(walk(c)) }
        if (n.k === 'array') out.value = `[${kids.length}]`
      } else out.value = clip(shortJson(display(n)), 160)
      return out
    }
    return walk(node)
  }
  function tileOf(h, widget) {
    h = (h && h.__self) || h
    const spec = widget && widget.__widget ? widget : widget && widget.__tile ? widget : null
    if (widget && !spec) fail('as(…) takes a widget: ui.hex(), ui.tree(), ui.table(), ui.json(), ui.docs() …')
    const kind = spec ? spec.kind : null
    const opts = spec ? { ...(spec.opts || {}) } : {}
    const title = opts.title || (h.path && h.path()) || 'decoded'
    if (h.__query) {
      const v = h.run()
      return { __tile: true, kind: kind || (Array.isArray(v) && v.every(isRow) ? 'table' : 'json'), opts: { ...opts, title }, value: rowsOf(v, kind) }
    }
    const r = h.result()
    const doc = docOf(h.grammar() || r.node.t || {})
    if (doc && doc.summary && !opts.doc) opts.doc = doc.summary
    const base = { __tile: true, opts: { ...opts, title }, issues: r.ctx.issues.length }
    if (kind === 'hex') {
      const node = h.node()
      const st = node.inner || node.st || r.stream
      const from = Math.max(0, (opts.from !== undefined ? val(opts.from) : node.inner ? 0 : node.s) | 0)
      const max = opts.max || 8192
      const whole = node === r.node || node.inner                         // the whole file (positioned parts may be anywhere in it)
      const to = Math.min(st.data.length, opts.size !== undefined ? from + val(opts.size) : Math.min(whole ? st.data.length : (node.e || st.data.length), from + max))
      const fields = opts.fields === false ? [] : leavesOf(node, r, { stream: st }).filter(l => l.end > from && l.start < to && !(l.hidden && opts.pads === false))
      return { ...base, kind: 'hex', value: {
        hex: { hex: toHex(st.data.subarray(from, to)), address: hex(st.base + from), size: st.data.length, stream: st.name },
        fields: fields.slice(0, 6000).map((l, i) => ({ name: l.path, at: hex(st.base + l.start), size: Math.max(1, l.end - l.start), value: clip(l.kind === 'lazy' ? l.value : shortJson(displayValue(l))), doc: l.doc, issue: l.issue, kind: l.kind, pad: l.hidden || undefined, check: l.check ? (l.check.ok ? 'ok' : 'bad') : undefined })),
        legend: opts.legend !== undefined ? opts.legend : fields.filter(f => !f.hidden).length <= 16,
        session: opts.session,
      } }
    }
    if (kind === 'tree') return { ...base, kind: 'tree', value: treeOf(h.node(), r, opts) }
    // hierarchies sized by bytes: a decoded file as a treemap, an icicle, a sunburst
    if (kind === 'icicle' || kind === 'treemap' || kind === 'sunburst') return { ...base, kind, value: treeOf(h.node(), r, opts) }
    // the byte layout: the parts down to opts.depth (2) as intervals, laned by the top part they are in
    if (kind === 'ranges' || kind === 'timeline') return { ...base, kind, value: layoutOf(treeOf(h.node(), r, opts), opts.depth || 2, r.stream.base) }
    if (kind === 'docs') return { ...base, kind: 'docs', value: docsOf(h.grammar() || r.node.t, h) }
    if (kind === 'json' || kind === 'markdown' || kind === 'code') return { ...base, kind, value: kind === 'json' ? jsonify(h.run()) : String(h.run()) }
    const v = h.run()
    if (kind === 'table' || (!kind && Array.isArray(v))) return { ...base, kind: 'table', value: rowsOf(v, 'table', h) }
    if (!kind) return { ...base, kind: 'tree', value: treeOf(h.node(), r, opts) }
    return { ...base, kind, value: jsonify(v) }
  }
  const clip = (x, n = 80) => typeof x === 'string' && x.length > n ? x.slice(0, n - 1) + '…' : x
  function displayValue(l) { const how = l.show; if (how === 'hex' || how === 'address') return typeof l.value === 'number' ? hex(l.value) : jsonify(l.value); if (typeof how === 'function') { try { return short(how(l.value)) } catch (e) { return jsonify(l.value) } } return jsonify(l.value) }
  const shortJson = x => x !== null && typeof x === 'object' ? clip(JSON.stringify(x), 120) : x
  function rowsOf(v, kind, h) {
    if (Array.isArray(v)) return v.map(x => isRow(x) ? Object.fromEntries(Object.keys(x).map(k => { const d = Object.getOwnPropertyDescriptor(x, k); return [k, d && d.get ? '‹lazy›' : cell(x[k])] })) : { value: cell(x) })
    if (isPlainObject(v) && h) {
      return leavesOf(h.node(), h.result()).filter(l => !l.hidden).map(l => ({ field: l.path, offset: hex(l.start), size: l.end - l.start, value: displayValue(l), doc: l.doc || '', ...(l.issue ? { issue: l.issue } : {}) }))
    }
    return jsonify(v)
  }
  function cell(x) {
    if (x instanceof Uint8Array) return x.length <= 12 ? toHex(x, ' ') : `${toHex(x.subarray(0, 12), ' ')} … (${x.length})`
    if (Array.isArray(x) && x.length >= 8 && x.length <= 2000 && x.every(y => typeof y === 'number')) return x       // a series: tables draw a sparkline
    if (Array.isArray(x)) return x.length <= 6 && x.every(y => typeof y !== 'object') ? x.join(', ') : `[${x.length}]`
    if (isPlainObject(x)) { const s = JSON.stringify(jsonify(x)); return s.length > 80 ? s.slice(0, 77) + '…' : s }
    return jsonify(x)
  }

  // --- docs, IR, dependencies --------------------------------------------------------------------------------------------
  function docText(d) { return d === null || d === undefined ? null : typeof d === 'string' ? d : d.summary || JSON.stringify(d) }
  function docOf(c) {
    if (!c || !c.a) return null
    const d = c.a.doc
    const base = d === undefined ? {} : typeof d === 'function' ? { dynamic: true, src: String(d) } : { ...d }
    if (c.a.units && !base.units) base.units = c.a.units
    if (c.a.note && !base.note) base.note = c.a.note
    return Object.keys(base).length ? base : null
  }
  function lambdaIR(fn) { return typeof fn === 'function' ? { fn: String(fn), reads: trace(fn) } : isParam(fn) ? { param: fn.name } : fn }
  function trace(fn) {
    const reads = new Set()
    const mk = path => new Proxy(function () {}, {
      get(_, k) {
        if (k === Symbol.toPrimitive) return () => 0
        if (typeof k === 'symbol') return undefined
        if (k === 'then') return undefined
        const p = path ? `${path}.${String(k)}` : String(k)
        if (path) reads.delete(path)
        reads.add(p)
        return mk(p)
      },
      apply() { return mk(path) },
      has() { return true },
    })
    try { fn(mk('')) } catch (e) { /* a lambda that needs real values: what it read before failing is still known */ }
    return [...reads].map(x => x.replace(/\.(map|filter|reduce|some|every|length|slice|includes|indexOf|find|join)$/, '')).filter((x, i, a) => a.indexOf(x) === i)
  }
  function irOf(c, seen = new Map()) {
    if (!c || !c.__fmt_comp) return null
    if (c instanceof Struct && c.name && seen.has(c.name)) return { ref: c.name }
    const a = {}
    for (const [k, v] of Object.entries(c.a)) {
      if (v === undefined) continue
      if (k === 'check') a.check = { algo: v.algo.name, over: v.over }
      else if (k === 'map') a.map = { decode: String(v[0]), encode: v[1] ? String(v[1]) : null }
      else if (typeof v === 'function' || isParam(v)) a[k] = lambdaIR(v)
      else a[k] = v
    }
    const out = { kind: c.kind, type: c.typeName, ...(Object.keys(a).length ? { attrs: a } : {}) }
    if (c instanceof Int) Object.assign(out, { bits: c.bits, signed: c.signed })
    if (c instanceof Struct) {
      if (c.name) seen.set(c.name, true)
      out.name = c.name
      if (c.fieldsFn) out.builtFrom = lambdaIR(c.fieldsFn)
      out.fields = c.fields().map(([n, f]) => ({ name: n, type: irOf(f, seen) }))
    }
    if (c instanceof Arr) { out.of = irOf(c.elem, seen); if (c.mode) out.mode = Object.fromEntries(Object.entries(c.mode).map(([k, v]) => [k, lambdaIR(v)])) }
    if (c instanceof Choice) { out.on = lambdaIR(c.on); out.name = c.name || undefined; out.cases = Object.fromEntries([...c.cases].map(([k, v]) => [k, irOf(v, seen)])); if (c.def) out.default = irOf(c.def, seen); if (c.matchers.length) out.matches = c.matchers.map(m => ({ key: m.key || String(m.test), type: irOf(m.comp, seen) })) }
    if (c instanceof Bytes || c instanceof Str || c instanceof Sub) { if (c.n !== undefined) out.n = lambdaIR(c.n) }
    if (c instanceof Str) { out.encoding = c.enc; if (c.o.until !== undefined) out.until = c.o.until }
    if (c instanceof Magic) out.bytes = toHex(c.bytes, ' ')
    if (c instanceof Pad) out.n = c.n
    if (c instanceof Enum) out.values = c.vals
    if (c instanceof Bits) out.layout = c.layout
    if (c instanceof At) { out.pos = lambdaIR(c.pos); out.of = irOf(c.comp, seen); out.from = typeof c.base === 'function' ? String(c.base) : c.base }
    if (c instanceof Ptr) { out.offset = irOf(c.off, seen); out.of = irOf(c.comp, seen) }
    if (c instanceof When) { out.cond = lambdaIR(c.cond); out.of = irOf(c.comp, seen) }
    if (c instanceof Sub) { out.via = c.vias.map(t => t.__fmt_transform ? t.name : String(t)); if (c.then_) out.of = irOf(c.then_, seen) }
    if (c instanceof Computed) out.fn = lambdaIR(c.fn)
    if (c instanceof Custom) out.component = c.name
    return out
  }
  // what reads what, inside each named struct: the DAG of a grammar
  function depsOf(comp) {
    const nodes = new Map(), edges = []
    const add = (id, label, extra = {}) => { if (!nodes.has(id)) nodes.set(id, { id, label, ...extra }) }
    const seen = new Set()
    const visitStruct = (s, prefix) => {
      if (seen.has(s)) return
      seen.add(s)
      for (const [name, c] of s.fields()) {
        const id = `${prefix}.${name}`
        add(id, `${name}: ${(innerOf(c) || c).label()}`)
        const reads = []
        const collect = x => { if (typeof x === 'function') reads.push(...trace(x)) }
        collect(c.a.size); collect(c.a.derive)
        if (c.a.check) (c.a.check.over || []).forEach(f => edges.push({ from: `${prefix}.${f}`, to: id, label: c.a.check.algo.name }))
        let x = c
        while (x) {
          if (x instanceof Arr) { if (x.mode) Object.values(x.mode).forEach(collect); x = x.elem; continue }
          if (x instanceof Choice) { collect(x.on); if (typeof x.on === 'string') reads.push(x.on); break }
          if (x instanceof Bytes || x instanceof Str || x instanceof Sub) collect(x.n)
          if (x instanceof Sub) x.vias.forEach(v => { if (typeof v === 'function' && !v.__fmt_transform) collect(v) })
          if (x instanceof At) collect(x.pos)
          if (x instanceof When) collect(x.cond)
          if (x instanceof Computed) collect(x.fn)
          x = x instanceof At || x instanceof When || x instanceof Ptr ? x.comp : x instanceof Sub ? x.then_ : null
        }
        for (const r of new Set(reads)) {
          let from
          if (r.startsWith('$param.')) { from = `param:${r.slice(7)}`; add(from, `param ${r.slice(7)}`) }
          else if (r.startsWith('$up.') || r.startsWith('$root.') || r.startsWith('$')) { if (/^\$(pos|start|size|remaining|index|last|io)/.test(r)) continue; from = r; add(from, r) }
          else from = `${prefix}.${r}`
          edges.push({ from, to: id, label: 'reads' })
        }
        const inner = innerOf(c instanceof Arr ? c.elem : c)
        const t = inner instanceof Arr ? innerOf(inner.elem) : inner
        if (t instanceof Struct && t.name) { add(t.name, t.name, { type: true }); edges.push({ from: id, to: t.name, label: 'is a' }); visitStruct(t, t.name) }
      }
    }
    const root = innerOf(comp)
    if (root instanceof Struct) { add(root.name || 'root', root.name || 'root', { type: true }); visitStruct(root, root.name || 'root') }
    for (const e of edges) { if (!nodes.has(e.from)) add(e.from, e.from); if (!nodes.has(e.to)) add(e.to, e.to) }
    const g = { nodes: [...nodes.values()], edges }
    return { ...g, get __fmt_tile() { return () => ({ __tile: true, kind: 'graph', opts: { title: `${comp.label()}: what reads what`, dir: 'LR' }, value: g }) }, as: w => ({ __tile: true, kind: w.kind || 'graph', opts: { title: `${comp.label()}: what reads what`, dir: 'LR', ...(w.opts || {}) }, value: g }) }
  }
  // docs: doc-shaped data, for tooltips, a docs page and cross-references
  function docsOf(comp, h) {
    h = (h && h.__self) || h
    const types = new Map(), refs = [], usedBy = new Map(), index = []
    const sizeOf = c => { const s = fixedOf(c); return s === null ? 'varies' : s }
    const typeRefs = (c, depth = 0) => {
      const x = innerOf(c)
      if (!x || depth > 4) return []
      if (x instanceof Struct) return x.name ? [x.name] : []
      if (x instanceof Arr) return typeRefs(x.elem, depth + 1)
      if (x instanceof Choice) return [...new Set([...x.cases.values(), x.def, ...x.matchers.map(m => m.comp)].filter(Boolean).flatMap(y => typeRefs(y, depth + 1)))]
      if (x instanceof Enum) return []
      return []
    }
    const typeRef = c => { const r = typeRefs(c); return r.length === 1 ? r[0] : null }
    const describeType = c => {
      const x = innerOf(c) || c
      if (x instanceof Arr) {
        const m = x.mode || {}
        const how = m.count !== undefined ? (typeof m.count === 'function' ? `count from ${trace(m.count).join(', ')}` : isParam(m.count) ? `count: parameter ${m.count.name}` : `${m.count}`) : m.untilEnd ? 'until the end' : m.until ? 'until a condition' : m.while ? 'while a condition holds' : 'sized'
        return `${x.elem.label()}[${how}]`
      }
      return (c.a.lazy ? 'lazy ' : '') + (c instanceof At ? `at ${typeof c.pos === 'function' ? trace(c.pos).join(', ') : hex(c.pos)}: ` : '') + x.label()
    }
    const visit = (s, path) => {
      if (!(s instanceof Struct) || !s.name || types.has(s.name)) return
      const d = docOf(s) || {}
      const entry = { name: s.name, kind: 'struct', summary: d.summary || null, details: d.details || null, see: [].concat(d.see || []), spec: d.spec || null, example: d.example || null, size: sizeOf(s), endian: typeof s.a.endian === 'string' ? s.a.endian : s.a.endian ? 'from a parameter' : null, fields: [] }
      types.set(s.name, entry)
      index.push({ term: s.name, anchor: s.name, kind: 'type' })
      let off = 0
      for (const [name, c] of s.fields()) {
        const fd = docOf(c) || {}
        const x = innerOf(c) || c
        const f = { name, anchor: `${s.name}.${name}`, type: describeType(c), offset: off === null ? null : off, size: sizeOf(c), summary: fd.summary || null, details: fd.details || null, units: fd.units || null, dynamic: fd.dynamic || false, see: [].concat(fd.see || []), hidden: !!(c.a.hidden || name.startsWith('_')) }
        const fs = fixedOf(c)
        off = off === null || fs === null ? null : off + fs
        const reads = []
        for (const l of [c.a.size, c.a.derive, x instanceof Arr && x.mode ? Object.values(x.mode)[0] : null, x instanceof Choice ? x.on : null, c instanceof At ? c.pos : null, c instanceof When ? c.cond : null, (x instanceof Bytes || x instanceof Str || x instanceof Sub) ? x.n : null])
          if (typeof l === 'function') reads.push(...trace(l))
          else if (isParam(l)) reads.push(`$param.${l.name}`)
          else if (typeof l === 'string' && x instanceof Choice) reads.push(l)
        if (reads.length) { f.reads = [...new Set(reads)]; f.reads.forEach(r => refs.push({ from: f.anchor, to: r.startsWith('$') ? r : `${s.name}.${r.split('.')[0]}`, kind: 'reads' })) }
        if (c.a.check) { f.check = `${c.a.check.algo.name}${c.a.check.over ? ' over ' + c.a.check.over.join(', ') : ' over what comes before'}`; (c.a.check.over || []).forEach(o => refs.push({ from: f.anchor, to: `${s.name}.${o}`, kind: 'checks' })) }
        if (c.a.derive) f.derived = String(c.a.derive)
        if (x instanceof Enum) f.values = Object.entries(x.vals).map(([k, v]) => ({ name: k, value: v, doc: x.a.doc && x.a.doc.values ? x.a.doc.values[k] : undefined }))
        if (x instanceof Magic) f.constant = showBytes(x.bytes)
        if (x instanceof Choice) {
          f.cases = [...x.cases].map(([k, v]) => ({ key: k, type: v.label(), ref: typeRef(v), summary: (docOf(v) || {}).summary || null }))
          if (x.def) f.cases.push({ key: 'default', type: x.def.label(), ref: typeRef(x.def) })
          for (const m of x.matchers) f.cases.push({ key: m.key ? JSON.stringify(m.key) : 'match', type: m.comp.label(), ref: typeRef(m.comp), summary: m.doc || (docOf(m.comp) || {}).summary || null })
          if (x.name) f.table = x.name
        }
        const all = typeRefs(c)
        if (all.length === 1) f.ref = all[0]
        if (all.length > 1) f.refs = all
        for (const ref of all) { refs.push({ from: f.anchor, to: ref, kind: 'type' }); if (!usedBy.has(ref)) usedBy.set(ref, []); if (!usedBy.get(ref).includes(f.anchor)) usedBy.get(ref).push(f.anchor) }
        if (f.cases) for (const cs of f.cases) if (cs.ref) { refs.push({ from: f.anchor, to: cs.ref, kind: 'case' }); if (!usedBy.has(cs.ref)) usedBy.set(cs.ref, []); usedBy.get(cs.ref).push(f.anchor) }
        entry.fields.push(f)
        index.push({ term: name, anchor: f.anchor, kind: 'field' })
        const walkInner = y => {
          y = innerOf(y)
          if (y instanceof Struct) visit(y)
          if (y instanceof Arr) walkInner(y.elem)
          if (y instanceof Choice) { [...y.cases.values(), y.def, ...y.matchers.map(m => m.comp)].forEach(z => z && walkInner(z)) }
          if (y instanceof Union) y.alts.forEach(([, z]) => walkInner(z))
        }
        walkInner(c)
      }
    }
    const root = innerOf(comp)
    if (root instanceof Struct) visit(root)
    else if (root) {
      const d = docOf(root) || {}
      types.set(root.label(), { name: root.label(), kind: root.kind, summary: d.summary || null, size: sizeOf(root), fields: [] })
      const y = root instanceof Arr ? innerOf(root.elem) : root
      if (y instanceof Struct) visit(y)
      if (y instanceof Choice) [...y.cases.values(), y.def].forEach(z => z && visit(innerOf(z)))
    }
    for (const [name, list] of usedBy) if (types.has(name)) types.get(name).usedBy = list
    // what each field's value is read by (the other way of 'reads')
    for (const r of refs) if (r.kind === 'reads') {
      const [t, f] = r.to.split('.')
      const target = types.get(t) && types.get(t).fields.find(x => x.name === f)
      if (target) (target.readBy = target.readBy || []).push(r.from)
    }
    const out = { root: root ? root.label() : null, types: [...types.values()], refs, index }
    if (h && h.__fmt_handle) {
      try {
        const leaves = h.leaves().filter(l => !l.hidden).slice(0, 400)
        out.sample = { source: String(h.result().stream.name), issues: h.issues().length, values: leaves.map(l => ({ path: l.path, offset: hex(l.start), value: displayValue(l), doc: l.doc })) }
      } catch (e) { out.sample = { error: e.message } }
    }
    return out
  }
  function toMarkdown(comp) {
    const d = comp.__fmt_comp ? docsOf(comp) : comp
    const lines = [`# ${d.root}`, '']
    for (const t of d.types) {
      lines.push(`## ${t.name}`, '')
      if (t.summary) lines.push(t.summary, '')
      if (t.details) lines.push(t.details, '')
      lines.push(`Size: ${t.size === 'varies' ? 'varies' : t.size + ' bytes'}${t.endian ? ` · ${t.endian === 'le' ? 'little' : t.endian === 'be' ? 'big' : t.endian}-endian` : ''}${t.spec ? ` · ${t.spec}` : ''}`, '')
      if (t.fields.length) {
        lines.push('| offset | field | type | about |', '|---|---|---|---|')
        for (const f of t.fields.filter(x => !x.hidden)) {
          const about = [f.summary, f.units && `(${f.units})`, f.constant && `always ${f.constant}`, f.check && `check: ${f.check}`, f.reads && `reads ${f.reads.join(', ')}`, f.values && f.values.map(v => `${v.value} ${v.name}`).join(', '), f.cases && 'cases: ' + f.cases.map(cs => `${cs.key} → ${cs.ref ? `[${cs.type}](#${cs.ref.toLowerCase()})` : cs.type}`).join(', ')].filter(Boolean).join('; ')
          lines.push(`| ${f.offset === null ? '…' : hex(f.offset)} | ${f.name} | ${f.ref ? `[${f.type}](#${f.ref.toLowerCase()})` : f.type} | ${about.replace(/\|/g, '\\|')} |`)
        }
        lines.push('')
      }
      if (t.usedBy) lines.push(`Used by: ${t.usedBy.join(', ')}`, '')
    }
    return lines.join('\n')
  }

  // --- transforms -------------------------------------------------------------------------------------------------------
  function transform(name, spec) {
    if (typeof spec.decode !== 'function') fail(`transform('${name}', { decode: bytes => bytes, encode?: bytes => bytes })`)
    return { __fmt_transform: true, name, decode: (b, r) => asBytes(spec.decode(b, r)), encode: spec.encode ? (b, r) => asBytes(spec.encode(b, r)) : null }
  }
  const hostCodec = (codec, o = {}) => transform(codec, {
    decode: b => unb64(ask({ do: 'fmt_codec', codec, mode: 'decode', b64: b64(b), ...o }).b64),
    encode: b => unb64(ask({ do: 'fmt_codec', codec, mode: 'encode', b64: b64(b), ...o }).b64),
  })
  const codecs = {
    zlib: () => hostCodec('zlib'), deflate: () => hostCodec('deflate'), gzip: () => hostCodec('gzip'),
    lzma: () => hostCodec('lzma'), xz: () => hostCodec('xz'), bz2: () => hostCodec('bz2'),
    xor(key) {
      return transform('xor', {
        decode: (b, r) => { const k = keyBytes(key); return b.map((x, i) => x ^ k[i % k.length]) },
        encode: (b, r) => { const k = keyBytes(key); return b.map((x, i) => x ^ k[i % k.length]) },
      })
    },
    base64: () => transform('base64', { decode: b => unb64(text(b, 'latin1')), encode: b => latin1(b64(b)) }),
    hexText: () => transform('hex text', { decode: b => fromHex(text(b, 'latin1')), encode: b => latin1(toHex(b)) }),
    // byte stuffing only: the bytes that mark frames are framing's business (framing.slip() adds the 0xc0s)
    slip: () => transform('slip', {
      decode: b => { const out = []; for (let i = 0; i < b.length; i++) { if (b[i] === 0xdb && i + 1 < b.length) { i++; out.push(b[i] === 0xdc ? 0xc0 : b[i] === 0xdd ? 0xdb : b[i]) } else out.push(b[i]) } return out },
      encode: b => { const out = []; for (const x of b) { if (x === 0xc0) out.push(0xdb, 0xdc); else if (x === 0xdb) out.push(0xdb, 0xdd); else out.push(x) } return out },
    }),
    // COBS: no zero bytes in the result; framing.cobs() ends each frame with one
    cobs: () => transform('cobs', {
      decode: b => { const out = []; let i = 0; while (i < b.length) { const code = b[i++]; if (!code) break; for (let j = 1; j < code && i < b.length; j++) out.push(b[i++]); if (code < 0xff && i < b.length && b[i] !== 0) out.push(0) } return out },
      encode: b => { const out = [0]; let codeAt = 0, code = 1; for (const x of b) { if (x === 0) { out[codeAt] = code; codeAt = out.length; out.push(0); code = 1 } else { out.push(x); code++; if (code === 0xff) { out[codeAt] = code; codeAt = out.length; out.push(0); code = 1 } } } out[codeAt] = code; return out },
    }),
    // byte stuffing in general: each byte of `special` is sent as `escape`, then the byte ^ xor (HDLC: 0x7d, 0x20)
    escaped(o = {}) {
      if (typeof o.escape !== 'number') fail('escaped({ escape: 0x1b, xor: 0x80, special: [0x02, 0x03, 0x1b] }): the escape byte, what it does to the next byte, and which bytes get escaped.')
      const esc = o.escape, x = o.xor ?? 0x80, special = new Set(o.special || [esc])
      return transform('escaped', {
        decode: b => { const out = []; for (let i = 0; i < b.length; i++) { if (b[i] === esc && i + 1 < b.length) { i++; out.push((b[i] ^ x) & 255) } else out.push(b[i]) } return out },
        encode: b => { const out = []; for (const c of b) { if (special.has(c)) out.push(esc, (c ^ x) & 255); else out.push(c) } return out },
      })
    },
    hdlc: () => codecs.escaped({ escape: 0x7d, xor: 0x20, special: [0x7e, 0x7d] }),
  }
  function keyBytes(key) {
    const k = val(key)
    if (typeof k === 'number') return Uint8Array.of(k & 255)
    if (typeof k === 'string') return /^(0x)?[0-9a-f ]+$/i.test(k) ? fromHex(k) : latin1(k)
    return asBytes(k)
  }
  const aes = { cbc: () => fail('AES is not built in yet.', 'Write it as a transform(name, { decode }) of your own.') }

  // --- fragments ---------------------------------------------------------------------------------------------------------
  function fragment(name, spec) {
    if (typeof name !== 'string' || !spec || !Array.isArray(spec.on) || !isPlainObject(spec.methods)) fail("fragment(name, { on: ['u32', 'u64'], methods: { name() { return this.map(…) } } })")
    FRAGMENTS[name] = { on: spec.on, methods: spec.methods }
    return FRAGMENTS[name]
  }
  fragment.attrs = attrs => ({ __fmt_attrs: true, ...attrs })
  fragment.list = () => Object.fromEntries(Object.entries(FRAGMENTS).map(([k, v]) => [k, { on: v.on, methods: Object.keys(v.methods) }]))
  // built in: dates and network addresses
  fragment('time', {
    on: ['u32', 'u64', 'i32', 'i64'],
    methods: {
      unix(unit = 's') { return this.map(v => new Date(Number(v) * (unit === 'ms' ? 1 : unit === 'us' ? 0.001 : 1000)), d => Math.round(d.getTime() / (unit === 'ms' ? 1 : unit === 'us' ? 0.001 : 1000))).show(d => d.toISOString()).units(`Unix time (${unit})`) },
      dos() { return this.map(v => new Date(Date.UTC(1980 + ((v >>> 25) & 127), ((v >>> 21) & 15) - 1, (v >>> 16) & 31, (v >>> 11) & 31, (v >>> 5) & 63, (v & 31) * 2))).show(d => d.toISOString()).units('MS-DOS date and time') },
    },
  })
  fragment('net', {
    on: ['u32', 'bytes'],
    methods: {
      ipv4() {
        const parse = t => String(t).split('.').map(Number)
        return this.kind === 'bytes' ? this.size(4).map(b => Array.from(b).join('.'), t => Uint8Array.from(parse(t))).units('IPv4 address')
          : this.map(v => [24, 16, 8, 0].map(s => (v >>> s) & 255).join('.'), t => parse(t).reduce((a, x) => a * 256 + x, 0)).units('IPv4 address')
      },
      mac() { return this.size(6).map(b => Array.from(b, x => x.toString(16).padStart(2, '0')).join(':'), t => Uint8Array.from(String(t).split(':').map(x => parseInt(x, 16)))).units('MAC address') },
    },
  })

  // --- the words ------------------------------------------------------------------------------------------------------------
  const fields = f => { if (!isPlainObject(f)) fail('fields({ name: component, … }): a group of fields, to spread into structs: { ...MyFields }.'); checkFields('fields', f); return f }
  function struct(name, f, o) {
    if (typeof name !== 'string') { if (name !== undefined && (isPlainObject(name) || Array.isArray(name) || typeof name === 'function')) { f = name; name = null } else fail("struct('Name', { field: component, … })") }
    return wrap(new Struct(name, f))
  }
  struct.raw = Struct
  const array = (elem, n) => {
    if (!elem || !elem.__fmt_comp) fail(`array(…) of ${describe(elem)}: give it a component, like array(u16.le).`)
    const a = wrap(new Arr(elem))
    return n === undefined ? a : a.count(n)
  }
  const choice = (on, cases, o = {}) => {
    if (typeof on !== 'function' && typeof on !== 'string') fail("choice(r => r.tag, { 1: …, 2: …, default: … }): what to choose by, and the cases.")
    if (!isPlainObject(cases)) fail('choice(on, cases): the cases are an object, { value: component, default: component }.')
    return wrap(new Choice(on, cases, o.name))
  }
  const table = (name, on, o = {}) => { const c = wrap(new Choice(on, o.cases || {}, name)); if (o.default) c._add('default', o.default); return c }
  const bytes = n => wrap(new Bytes(n))
  function str(a, b) {
    if (isPlainObject(a)) return wrap(new Str(undefined, a.encoding || b || 'ascii', a))
    if (typeof a === 'string') return wrap(new Str(undefined, a))
    return wrap(new Str(a, b))
  }
  str.until = (stop, enc) => wrap(new Str(undefined, enc || 'ascii', { until: stop }))
  const cstr = (enc = 'ascii') => wrap(new Str(undefined, enc, { until: 0 }))
  const magic = m => wrap(new Magic(asBytes(m, 'magic')))
  const pad = n => wrap(new Pad(n, false))
  const align = n => wrap(new Pad(n, true))
  const rest = () => wrap(new Bytes(undefined))
  const computed = fn => wrap(new Computed(fn))
  const when = (cond, comp) => wrap(new When(cond, comp))
  const at = (pos, comp) => { if (!comp || !comp.__fmt_comp) fail('at(offset, component): where, then what.'); return wrap(new At(pos, comp)) }
  const ptr = (off, comp) => { if (!off || !(off.__fmt_comp)) fail('ptr(u32.le, what): the offset type, then what it points at.'); return wrap(new Ptr(off, comp)) }
  const sub = n => wrap(new Sub(n))
  const lazy = comp => comp.lazy()
  const union = (name, alts) => wrap(new Union(name, alts))
  const enumOf = (base, map, o) => wrap(new Enum(base, map, false))
  const flagsOf = (base, map) => wrap(new Enum(base, map, true))
  const bits = (base, layout, o) => wrap(new Bits(base, layout, o))
  const bool = wrap(new Bool(ints.u8))
  const expect = (comp, v) => comp.expect(v)
  const varint = wrap(new VarInt(false)), leb128 = varint, sleb128 = wrap(new VarInt(true))
  const inflate = (codec = 'deflate') => wrap(new Inflate(codec))
  function component(name, spec) {
    if (typeof spec.decode !== 'function') fail(`component('${name}', { size, decode(bytes, args), encode(value, args) })`)
    const make = (...args) => {
      const c = wrap(new Custom(name, spec, spec.args ? spec.args(...args) : args))
      return spec.show ? c.show(spec.show) : c
    }
    return make
  }

  const FMT = {
    ...ints, f32, f64, bool, varint, leb128, sleb128, bits, bytes, str, cstr, magic, pad, align, rest,
    struct, fields, array, choice, table, union, at, ptr, sub, lazy, when, computed, enumOf, flagsOf, expect, inflate,
    crc, crc8, crc16, crc32, sum8, sum16, xor8, fletcher16, adler32, ...codecs, aes, transform,
    src, param, fragment, component, decode, encode, roundtrip, toMarkdown, FormatError,
    hex: n => hex(n), toHex, fromHex,
  }
  // internals for the other fmt files
  global.__fmt = { strictly, isRow, toSource, FMT, Comp, Struct, Arr, Choice, Int, Bytes, Str, Sub, At, When, Magic, Enum, Source, Stream, Cursor, Scope, Ctx, Short, read, force, decode, runDecode, handle, leavesOf, treeOf, tileOf, jsonify, preview, hex, toHex, fromHex, asBytes, text, latin1, encodeText, unb64, b64, val, fail, didYouMean, closest, isPlainObject, describe, ALGOS, crcOf, CRCS, docsOf, irOf, depsOf, trace, wrap, isParam, pos, PARAMS, innerOf, fixedOf, query, rowsOf, docOf, Writer, write, encode, concat }
  global.__ninq_modules = global.__ninq_modules || {}
  global.__ninq_modules['ninq/fmt'] = FMT
})(globalThis)
