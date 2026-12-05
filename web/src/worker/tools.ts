// bench.py's script tooling: acorn, rewrite.js, store.js and shapes.js in a small QuickJS context of their own (D11:
// script reducers never run as plain worker JavaScript), and the helpers that read and write a script's saved state.
import { BinqError } from './protocol'
import { Js, JSException, MEMORY, STACK } from './qjs'
import { pyNumber } from './pyjson'
import { TOOL_LIBS } from './sources'

const firstLine = (e: unknown) => (e instanceof JSException ? e.text : String(e)).split('\n')[0].replace(/^Error: /, '')

export class Tools {
  js: Js
  constructor() {
    this.js = new Js({ memory: MEMORY, stack: STACK })
    for (const src of TOOL_LIBS) this.js.exec(src)
  }

  /** js/shapes.js: shapes('auto', value). With key, the value is kept in the context by key, args[0] a path in it. */
  shapes(name: string, args: unknown[], keep?: { key: string; value: unknown }): any {
    try {
      if (!keep) return JSON.parse(this.js.call('__ninq_shapes.call', name, JSON.stringify(args)))
      if (!this.js.call('__ninq_shapes.has', keep.key)) this.js.call('__ninq_shapes.keep', keep.key, JSON.stringify(keep.value))
      return JSON.parse(this.js.call('__ninq_shapes.on', keep.key, name, JSON.stringify(args)))
    } catch (e) {
      if (e instanceof JSException) throw new BinqError(firstLine(e))
      throw e
    }
  }

  /** js/store.js: store('reduce', state, action, slices, ctx) and so on. */
  store(name: string, ...args: unknown[]): any {
    try {
      return JSON.parse(this.js.call('__ninq_store.call', name, JSON.stringify(args)))
    } catch (e) {
      if (e instanceof JSException) throw new BinqError(firstLine(e))
      throw e
    }
  }

  bench(source: string): any {
    try {
      return JSON.parse(this.js.call('__ninq_tools.findBench', source))
    } catch (e) {
      if (e instanceof JSException) throw new BinqError('The script does not parse: ' + e.text.split('\n')[0])
      throw e
    }
  }

  evalBody(code: string): string {
    try {
      return this.js.call('__ninq_tools.evalBody', code)
    } catch (e) {
      if (e instanceof JSException) throw new BinqError('The code does not parse: ' + e.text.split('\n')[0])
      throw e
    }
  }

  check(source: string): string { return this.js.call('__ninq_tools.check', source) }
  pure(source: string): { shipped: string; problems: string[] } { return JSON.parse(this.js.call('__ninq_tools.pure', source)) }
}

let TOOLS: Tools | null = null
/** The one Tools context (QuickJS must be loaded: loadQuickJS()). */
export function tools(): Tools { return (TOOLS ??= new Tools()) }

// --- the saved state in a script ------------------------------------------------------------------------------
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

const key = (k: string) => (IDENT.test(k) ? k : JSON.stringify(k))

function flat(v: unknown): string {
  if (isObj(v)) { const ks = Object.keys(v); return ks.length ? '{ ' + ks.map(k => `${key(k)}: ${flat(v[k])}`).join(', ') + ' }' : '{}' }
  if (Array.isArray(v)) return '[' + v.map(flat).join(', ') + ']'
  if (typeof v === 'string') return "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'"
  if (typeof v === 'number') return pyNumber(v)
  if (v === true) return 'true'
  if (v === false) return 'false'
  return 'null'
}

/** Data as a JavaScript literal: short parts on one line, unquoted keys where they are names. */
export function jsLiteral(v: unknown, indent = 0, width = 100): string {
  const f = flat(v)
  if (f.length + indent <= width) return f
  const pad = ' '.repeat(indent), inner = ' '.repeat(indent + 2)
  if (isObj(v)) return '{\n' + Object.keys(v).map(k => `${inner}${key(k)}: ${jsLiteral(v[k], indent + 2, width)}`).join(',\n') + `,\n${pad}}`
  if (Array.isArray(v)) return '[\n' + v.map(x => `${inner}${jsLiteral(x, indent + 2, width)}`).join(',\n') + `,\n${pad}]`
  return f
}

export function readState(source: string): [Record<string, any>, any] {
  const info = tools().bench(source)
  if (!info.found) return [{}, info]
  return [{ ...((info.state || {}).value || {}) }, info]
}

const WS = ' \t\r\n'

/** The script without its .state({...}): what a run depends on besides the state. */
export function body(source: string, info?: any): string {
  info = info ?? tools().bench(source)
  const st = info.found ? info.state : null
  if (!st) return source
  let a = st.start >= 7 ? source.lastIndexOf('.state(', st.start - 7) : -1     // rfind('.state(', 0, start)
  let b = st.end
  while (b < source.length && WS.includes(source[b])) b++
  if (a < 0 || b >= source.length || source[b] !== ')') return source.slice(0, st.start) + source.slice(st.end)
  while (a > 0 && WS.includes(source[a - 1])) a--
  return source.slice(0, a) + source.slice(b + 1)
}

/** The script with its bench's .state({...}) set to state (added after the bench if it has none). */
export function writeState(source: string, state: Record<string, any>): string {
  const info = tools().bench(source)
  if (!info.found) throw new BinqError('This workspace has no ui.bench(…) to keep its state in')
  const empty = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length)
  const clean = Object.fromEntries(Object.entries(state).filter(([, v]) => !empty(v)))
  if (info.state) {
    const s = info.state.start, e = info.state.end
    const lineStart = source.lastIndexOf('\n', s - 1) + 1
    const head = source.slice(lineStart, s)
    const indent = head.length - head.replace(/^\s+/, '').length
    return source.slice(0, s) + jsLiteral(clean, indent) + source.slice(e)
  }
  const end = info.chainEnd
  return source.slice(0, end) + '\n  .state(' + jsLiteral(clean, 2) + ')' + source.slice(end)
}

/** Declare `const id = expr` above the bench and add id to its tiles. */
export function addTile(source: string, id: string, expr: string): string {
  if (!IDENT.test(id)) throw new BinqError(`A tile id is a name: '${id}' isn't one`)
  const info = tools().bench(source)
  if (!info.found) throw new BinqError('This workspace has no ui.bench(title, tiles)')
  if (!info.tiles) throw new BinqError('The bench has no tiles object to add to: write ui.bench(title, { … })')
  if (info.tiles.items.some((t: any) => t.key === id)) throw new BinqError(`There is already a tile '${id}'`)
  const last = info.tiles.lastEnd
  const e = expr.trim().replace(/;+$/, '')
  if (info.form === 'function') {
    if (last) return source.slice(0, last) + `, ${id}: ${e}` + source.slice(last)
    return source.slice(0, info.tiles.start) + '{ ' + `${id}: ${e}` + ' }' + source.slice(info.tiles.end)
  }
  const declared = (info.declared || []).includes(id)
  if (last) source = source.slice(0, last) + `, ${id}` + source.slice(last)
  else source = source.slice(0, info.tiles.start) + '{ ' + id + ' }' + source.slice(info.tiles.end)
  if (!declared) source = source.slice(0, info.statementStart) + `const ${id} = ${e}\n` + source.slice(info.statementStart)
  return source
}

export function removeTile(source: string, id: string): string {
  const items = ((tools().bench(source).tiles || {}).items || []) as { key: string; start: number; end: number }[]
  const i = items.findIndex(t => t.key === id)
  if (i < 0) throw new BinqError(`The bench has no tile '${id}'`)
  const t = items[i]
  if (items.length === 1) return source.slice(0, t.start) + source.slice(t.end)
  if (i + 1 < items.length) return source.slice(0, t.start) + source.slice(items[i + 1].start)
  return source.slice(0, items[i - 1].end) + source.slice(t.end)
}

/** The title and description in a script's first comment lines. */
export function header(source: string): [string, string] {
  const lines: string[] = []
  for (const line of source.split(/\r?\n/)) {
    if (!line.startsWith('//')) break
    lines.push(line.slice(2).trim())
  }
  return [lines[0] ?? '', lines.slice(1).filter(Boolean).join(' ').trim()]
}

export const normalize = (node: unknown, ids: string[], closed: string[] = []) => tools().store('normalize', node, ids, closed)

/** What a builder read, shortened: another tile's value counts as a whole; many parts of one thing are that thing. */
export function compact(reads: string[], most = 8): Set<string> {
  let out = new Set<string>()
  for (const r of reads) {
    const parts = r.split('.')
    out.add(parts[0] === 'tiles' ? parts.slice(0, 2).join('.') : r)
  }
  for (;;) {
    const by = new Map<string, string[]>()
    for (const r of out) if (r.includes('.')) {
      const k = r.slice(0, r.lastIndexOf('.'))
      by.set(k, [...(by.get(k) || []), r])
    }
    const big = [...by].filter(([, v]) => v.length > most)
    if (!big.length) return out
    for (const [k, v] of big) { out = new Set([...out].filter(x => !v.includes(x))); out.add(k) }
  }
}

/** Enough of a value to tell its shape: the first items of lists, the keys of objects. */
export function sample(value: unknown, depth = 0): unknown {
  if (depth > 4) return null
  if (Array.isArray(value)) return value.slice(0, 50).map(x => sample(x, depth + 1))
  if (isObj(value)) return Object.fromEntries(Object.entries(value).slice(0, 200).map(([k, v]) => [k, sample(v, depth + 1)]))
  return value
}

/** The widget a value is shown with when the script says ui.auto() (js/shapes.js decides). */
export const autoKind = (value: unknown): string => tools().shapes('auto', [sample(value)])
