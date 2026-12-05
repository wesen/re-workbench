// JSON text exactly as Python's json.dumps writes it, and SHA-1, so that what the original hashed (a tile's
// [kind, opts, value, error, context, evidence]) hashes the same here, and saved state is written the same way.
// A number Python holds as a float has to say so: see PyFloat, below.
//
// Numbers: the original's values came from JavaScript as JSON text, so an integral number up to 1e21 was a Python
// int (written as digits) and anything else a Python float (written with repr(): '0.5', '1e-05', '1e+21').

const ESC: Record<string, string> = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' }

export function pyString(s: string, ensureAscii = true): string {
  let out = '"'
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    const c = s.charCodeAt(i)
    if (ESC[ch]) out += ESC[ch]
    else if (c < 0x20 || (ensureAscii && c > 0x7e)) out += '\\u' + c.toString(16).padStart(4, '0')
    else out += ch
  }
  return out + '"'
}

/** repr() of a Python float with this value. */
export function pyFloat(x: number): string {
  if (Number.isNaN(x)) return 'NaN'
  if (!Number.isFinite(x)) return x > 0 ? 'Infinity' : '-Infinity'
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0'
  const [mant, expText] = x.toExponential().split('e')       // shortest digits that round-trip, as repr() uses
  const exp = Number(expText)
  const neg = mant.startsWith('-')
  const digits = mant.replace('-', '').replace('.', '')
  if (exp < -4 || exp >= 16) {
    const m = digits.length > 1 ? digits[0] + '.' + digits.slice(1) : digits
    return (neg ? '-' : '') + m + 'e' + (exp < 0 ? '-' : '+') + String(Math.abs(exp)).padStart(2, '0')
  }
  let text: string
  if (exp >= 0) {
    const int = digits.slice(0, exp + 1).padEnd(exp + 1, '0')
    const frac = digits.slice(exp + 1)
    text = int + '.' + (frac || '0')
  } else {
    text = '0.' + '0'.repeat(-exp - 1) + digits
  }
  return (neg ? '-' : '') + text
}

export function pyNumber(x: number): string {
  if (Number.isInteger(x) && Math.abs(x) < 1e21) return String(x)       // JSON digits: a Python int
  return pyFloat(x)
}

type Opts = { sortKeys?: boolean; ensureAscii?: boolean }

/** A number the original has as a Python float: `ops_ui.py: entropy` returns `round(…, 3)`, which is one even when
 *  it is whole (0.0, not 0). A tile's hash is the SHA-1 of the tile's json text, and Python writes that float `0.0`
 *  where JavaScript would write `0` — so the value has to know. Ops that return a float return this; `dumps` writes
 *  it as repr() does. Tiles hold plain numbers: `Runner.evaluate` hashes first, then `plainNumbers()` takes it out
 *  (`wire()` would turn a Number object into `{}`). `valueOf()` is what makes `PyFloat(0) === 0`-style comparisons,
 *  sorting and arithmetic behave; `engine.plain()` unwraps it where the original's own value is wanted. */
export class PyFloat {
  constructor(public value: number) { Object.freeze(this) }
  toJSON() { return this.value }                                   // the door (QuickJS) and the page see a number
  valueOf() { return this.value }
}

/** The same value with every PyFloat replaced by its number: what a tile, a wire answer or saved state holds. */
export function plainNumbers(v: unknown): unknown {
  if (v instanceof PyFloat) return v.value
  if (Array.isArray(v)) return v.map(plainNumbers)
  if (v && typeof v === 'object' && !(v instanceof Uint8Array)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainNumbers(x)]))
  return v
}

/** json.dumps(v, sort_keys=…, ensure_ascii=…, default=str) with the default separators ', ' and ': '. */
export function dumps(v: unknown, opts: Opts = {}): string {
  const ea = opts.ensureAscii ?? true
  const go = (x: any): string => {
    if (x === null || x === undefined) return 'null'
    if (x === true) return 'true'
    if (x === false) return 'false'
    if (x instanceof PyFloat) return pyFloat(x.value)
    if (typeof x === 'number') return pyNumber(x)
    if (typeof x === 'bigint') return x.toString()
    if (typeof x === 'string') return pyString(x, ea)
    if (Array.isArray(x)) return '[' + x.map(go).join(', ') + ']'
    if (typeof x === 'object') {
      let keys = Object.keys(x)
      if (opts.sortKeys) keys = keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      return '{' + keys.map(k => pyString(k, ea) + ': ' + go(x[k])).join(', ') + '}'
    }
    return pyString(String(x), ea)                                      // default=str
  }
  return go(v)
}

// --- SHA-1 (synchronous; crypto.subtle is async) ---------------------------------------------------------------
export function sha1Hex(text: string): string {
  const bytes = new TextEncoder().encode(text)
  const ml = bytes.length
  const words = new Uint32Array((((ml + 8) >> 6) + 1) * 16)
  for (let i = 0; i < ml; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8)
  words[ml >> 2] |= 0x80 << (24 - (ml % 4) * 8)
  words[words.length - 1] = ml * 8
  words[words.length - 2] = Math.floor((ml * 8) / 0x100000000)
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0
  const w = new Uint32Array(80)
  for (let b = 0; b < words.length; b += 16) {
    for (let t = 0; t < 16; t++) w[t] = words[b + t]
    for (let t = 16; t < 80; t++) { const x = w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16]; w[t] = (x << 1) | (x >>> 31) }
    let a = h0, bb = h1, c = h2, d = h3, e = h4
    for (let t = 0; t < 80; t++) {
      const f = t < 20 ? (bb & c) | (~bb & d) : t < 40 ? bb ^ c ^ d : t < 60 ? (bb & c) | (bb & d) | (c & d) : bb ^ c ^ d
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6
      const tmp = (((a << 5) | (a >>> 27)) + f + e + k + w[t]) >>> 0
      e = d; d = c; c = (bb << 30) | (bb >>> 2); bb = a; a = tmp
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + bb) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0
  }
  return [h0, h1, h2, h3, h4].map(x => x.toString(16).padStart(8, '0')).join('')
}
