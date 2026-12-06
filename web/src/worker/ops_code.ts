// The ops about code (REWB-004): functions of a binary (engine.py: bin.fn, bin.fns, bin.at, Fn and its columns, with
// ninqlib/ops.py's extra columns), and what the analysis says about one (fn.info, fn.il, fn.cfg, fn.context,
// fn.callers, fn.callees, graph.edges). The analysis itself is Rust (rust/rewb-wasm/src/listing.rs, asked through
// rewbAsk): it answers with the value and with what the original's op tells the engine (the assumptions of
// g.uses, warnings, unchecked calls), which is put into the evidence here. x86-64 ELF only; an arm64 file's code
// is NotPorted, and its bench is replayed.
import { BinqError } from './protocol'
import { Engine, NotPorted, Unknown, op, plain, prop, pythonType, hex, type Arg } from './engine'
import { ElfBinary, ElfFile, basename } from './elf'
import { closest } from './closest'
import { rewbAsk } from './rewb'

/** engine.py: Fn — one function of a binary, printed as {name, address}. */
export class Fn {
  constructor(public binary: ElfBinary, public address: number) {}

  get name(): string { return table(this.binary).names.get(this.address) ?? `sub_${this.address.toString(16)}` }

  json() { return { name: this.name, address: hex(this.address) } }
}

// --- a binary's functions (elf.py: functions, function_names, function_end) ---------------------------------------

type Table = { functions: number[]; names: Map<number, string>; ends: Map<number, number>; textEnd: number }
const TABLES = new WeakMap<ElfFile, Table>()

function table(b: ElfBinary): Table {
  let t = TABLES.get(b.file)
  if (!t) {
    const v = ask(null, b, { op: 'functions' }) as { functions: [number, string | null, number][]; others: [number, string][]; text_end: number }
    t = { functions: v.functions.map(f => f[0]), names: new Map(), ends: new Map(), textEnd: v.text_end }
    for (const [start, name, end] of v.functions) { if (name !== null) t.names.set(start, name); t.ends.set(start, end) }
    for (const [address, name] of v.others) t.names.set(address, name)
    TABLES.set(b.file, t)
  }
  return t
}

/** Binary.function_end */
function functionEnd(b: ElfBinary, start: number): number {
  const t = table(b)
  const known = t.ends.get(start)
  if (known !== undefined) return known
  const next = t.functions.find(f => f > start)
  return Math.min(next ?? t.textEnd, t.textEnd)
}

/** Ask the Rust side; an answer's evidence goes to the engine as the original's op would have put it there. */
function ask(g: Engine | null, b: ElfBinary, request: object): unknown {
  const r = rewbAsk(b.file.handle, request)
  if ('notPorted' in r) throw new NotPorted(`code analysis (${b.arch})`, r.notPorted)
  if ('error' in r) throw new BinqError(r.error)
  if (!g) return r.value
  const { value, uses, warnings, unchecked } = r.value as { value: unknown; uses: string[] | null; warnings: string[]; unchecked: string[] }
  if (uses) g.uses(b, ...uses)
  for (const w of warnings) if (!g.evidence.warnings.includes(w)) g.evidence.warnings.push(w)
  for (const t of unchecked) g.evidence.unchecked[t] = t
  return value
}

// --- names (macho.py: split_name, name_matches, Binary.find_functions, Binary.function) -----------------------------

/** 'A::b(int) const' -> ['A::b', 'int']. Operators and templates are kept whole. */
export function splitName(readable: string): [string, string | null] {
  let depth = 0, start = -1
  const chars = Array.from(readable)                   // code points, as Python indexes a str
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    if (c === '<') depth += 1
    else if (c === '>') depth -= 1
    else if (c === '(' && depth <= 0 && !chars.slice(i, i + 10).join('').startsWith('(anonymous')) { start = i; break }
  }
  if (start < 0) return [readable, null]
  let end = chars.lastIndexOf(')')
  if (end < 0) end = chars.length - 1                 // Python's rfind: -1, a slice end one before the last
  return [chars.slice(0, start).join(''), chars.slice(start + 1, Math.max(end, start + 1)).join('')]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\\-/]/g, '\\$&')

/** Does a short name or wildcard pattern match a readable name? */
export function nameMatches(pattern: string, readable: string): boolean {
  const [base, types] = splitName(readable)
  const [want, wantTypes] = splitName(pattern)
  if (wantTypes !== null && wantTypes.replace(/\s+/g, '') !== (types ?? '').replace(/\s+/g, '')) return false
  if (base === want) return true
  if (want.includes('*')) return new RegExp('^(?:.*::)?' + escape(want).replace(/\\\*/g, '.*') + '$').test(base)
  return base.endsWith('::' + want)
}

function namedFunctions(b: ElfBinary): [number, string][] {
  return [...table(b).names.entries()]
}

function findFunctions(b: ElfBinary, pattern: string): number[] {
  let found = namedFunctions(b).filter(([, n]) => nameMatches(pattern, n)).map(([a]) => a).sort((x, y) => x - y)
  if (!pattern.includes('*')) {
    const want = splitName(pattern)[0]
    const exact = found.filter(a => splitName(table(b).names.get(a)!)[0] === want)
    if (exact.length) found = exact
  }
  return found
}

function functionAt(b: ElfBinary, pattern: string): number {
  const found = findFunctions(b, pattern)
  if (found.length === 1) return found[0]
  const names = table(b).names
  if (!found.length) {
    const short: Record<string, string> = {}
    for (const n of names.values()) short[last(splitName(n)[0])] = n
    const near = closest(last(splitName(pattern)[0]), Object.keys(short)).map(k => short[k])
    throw new BinqError(`No function matches '${pattern}' in ${basename(b.file.path)}`, near.length ? 'Closest: ' + near.join(', ') : undefined)
  }
  const choose = [...new Set(found.map(a => names.get(a)!))].sort().slice(0, 8)
  throw new BinqError(`'${pattern}' matches ${found.length} functions`, 'Choose one: ' + choose.join('; '))
}

const last = (name: string) => name.split('::').pop()!

// --- getting at functions ---------------------------------------------------------------------------------------------

/** engine.py: binary — the processor version behind a bin(...). */
function binaryOf(g: Engine, a: Record<string, Arg>, key = 'of'): ElfBinary { return asBinary(g.value(a[key])) }

function asBinary(b: unknown): ElfBinary {
  if (b instanceof ElfFile) {
    if (b.slices.length !== 1) throw new BinqError('Choose a processor first:', b.slices.map(x => `.arch('${x}')`).join(' or '))
    return b.arch()
  }
  if (b instanceof ElfBinary) return b
  throw new BinqError(`Expected a binary, found ${pythonType(b)}`)
}

function fnOf(g: Engine, a: Record<string, Arg>, message?: string): Fn {
  const f = g.value(a.of)
  if (f instanceof Fn) return f
  throw new BinqError(message ?? `Expected a function, found ${pythonType(f)}`)
}

/** engine.py: get_fn */
function getFn(g: Engine, b: ElfBinary, name: string): Fn {
  g.uses(b, 'A3')
  const found = findFunctions(b, name)
  const names = table(b).names
  if (found.length > 1 && new Set(found.map(f => names.get(f))).size === 1) {
    g.evidence.warnings.push(`${found.length} copies of '${names.get(found[0])}'; the largest was used`)
    let best = found[0]
    for (const f of found) if (functionEnd(b, f) - f > functionEnd(b, best) - best) best = f
    return new Fn(b, best)
  }
  return new Fn(b, functionAt(b, name))
}

op('bin.fn', (g, a) => getFn(g, binaryOf(g, a), String(g.value(a.name))))

op('bin.fns', (g, a) => {
  const b = binaryOf(g, a)
  g.uses(b, 'A3')
  return findFunctions(b, String(g.value(a.glob))).map(f => new Fn(b, f))
})

op('bin.at', (g, a) => {
  const b = binaryOf(g, a)
  let where: any = g.value(a.address)
  if (typeof where === 'string') where = pyInt(where)
  if (typeof where === 'bigint') where = Number(where)
  const t = table(b)
  let i = -1
  for (let k = 0; k < t.functions.length && t.functions[k] <= where; k++) i = k
  if (i < 0 || where >= t.textEnd) throw new BinqError(`${hex(where)} is not inside a function`)
  g.uses(b, 'A3')
  return new Fn(b, t.functions[i])
})

/** int(text, 0) */
function pyInt(text: string): number {
  const s = text.trim().replace(/_/g, '').toLowerCase()
  const neg = s.startsWith('-')
  const body = s.replace(/^[-+]/, '')
  const n = body.startsWith('0x') ? parseInt(body.slice(2), 16) : body.startsWith('0o') ? parseInt(body.slice(2), 8)
    : body.startsWith('0b') ? parseInt(body.slice(2), 2) : /^[1-9]\d*$|^0+$/.test(body) ? parseInt(body, 10) : NaN
  if (Number.isNaN(n)) throw new BinqError(`invalid literal for int() with base 0: '${text}'`)
  return neg ? -n : n
}

// --- a function's columns (engine.py: prop for Fn, with ninqlib/ops.py's _prop_more) ------------------------------------

function fnColumn(f: Fn, name: string): unknown {
  if (name === 'size') return functionEnd(f.binary, f.address) - f.address
  if (name === 'short') return last(splitName(f.name)[0])
  if (name === 'binary') return basename(f.binary.file.path)
  if (name === 'class') { const base = splitName(f.name)[0]; const i = base.lastIndexOf('::'); return i >= 0 && i > 0 ? base.slice(0, i) : null }
  if (name === 'name' || name === 'address') return f.json()[name]
  throw new BinqError(`A function has no column '${name}'`)
}

op('value.prop', (g, a) => {
  const of = g.value(a.of)
  const name = String(g.value(a.name))
  return of instanceof Fn ? fnColumn(of, name) : prop(g, of, name)
})

// --- ninqlib/ops.py's && || ?? and ?: on plan values (benches that follow a cursor use them) ---------------------------

/** ops.py: truthy — Python's truth of a plain value. */
function truthy(x: unknown): boolean | Unknown {
  const v = plain(x)
  if (v instanceof Unknown) return v
  if (v === null || v === undefined || v === false || v === 0 || v === 0n || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (v instanceof Uint8Array) return v.length > 0
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.keys(v).length > 0
  return true
}

op('value.logic', (g, a) => {
  const how = g.value(a.op), x = g.value(a.of)
  const t = truthy(x)
  if (t instanceof Unknown) return t
  if (how === '&&') return t ? g.value(a.other) : plain(x)
  if (how === '||') return t ? plain(x) : g.value(a.other)
  const v = plain(x)
  return v === null || v === undefined ? g.value(a.other) : v
})

op('value.choose', (g, a) => {
  const t = truthy(g.value(a.of))
  if (t instanceof Unknown) return t
  return g.value(t ? a.yes : a.no)
})

/** engine.py: value.rows — a list as it is, a dict as {key, value} rows. */
op('value.rows', (g, a) => {
  const v = g.value(a.of)
  if (Array.isArray(v)) return v
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.entries(v).map(([key, value]) => ({ key, value }))
  throw new BinqError(`'${pythonType(v)}' object has no attribute 'items'`)
})

// --- what the analysis says ----------------------------------------------------------------------------------------------

const LEVELS = ['asm', 'llil', 'mlil', 'hlil']

const pyRepr = (v: unknown) => typeof v === 'string' ? (v.includes("'") && !v.includes('"') ? `"${v}"` : `'${v}'`) : v === null || v === undefined ? 'None' : String(v)

op('fn.info', (g, a) => { const f = fnOf(g, a); return ask(g, f.binary, { op: 'info', fn: f.address }) })

op('fn.il', (g, a) => {
  const f = fnOf(g, a)
  const level = g.value(a.level)
  if (typeof level !== 'string' || !LEVELS.includes(level)) throw new BinqError(`No IL level ${pyRepr(level)}`, "Levels: 'asm', 'llil', 'mlil', 'hlil'")
  return ask(g, f.binary, { op: 'il', fn: f.address, level })
})

op('fn.cfg', (g, a) => { const f = fnOf(g, a, 'cfg() works on a function'); return ask(g, f.binary, { op: 'cfg', fn: f.address }) })
op('fn.context', (g, a) => { const f = fnOf(g, a, 'context() works on a function'); return ask(g, f.binary, { op: 'context', fn: f.address }) })
op('fn.callers', (g, a) => { const f = fnOf(g, a); return ask(g, f.binary, { op: 'callers', fn: f.address }) })
op('fn.callees', (g, a) => { const f = fnOf(g, a); return ask(g, f.binary, { op: 'callees', fn: f.address }) })

/** ops.py: graph_of — the call graph's binary (a project's graph is not ported). */
function graphBinary(g: Engine, a: Record<string, Arg>, name: string): ElfBinary {
  const target = g.value(a.of)
  if (!(target instanceof ElfFile) && !(target instanceof ElfBinary)) throw new NotPorted(name, "A project's call graph is not in the browser version yet")
  return asBinary(target)
}

op('graph.edges', (g, a) => { const b = graphBinary(g, a, 'graph.edges'); return ask(g, b, { op: 'edges' }) })

/** ops.py: selects — does a function (one node of the graph) match a from() or to() selection? */
function selects(g: Engine, sel: any, address: number, name: string, b: ElfBinary): boolean {
  if (sel === null || sel === undefined) return true
  if ('name' in sel) {
    let want = String(sel.name)
    const m = /^([^:]+):(?!:)(.+)$/s.exec(want)                 // 'file:name' (but not 'Class::method')
    if (m) {
      if (basename(b.file.path) !== m[1]) return false
      want = m[2]
    }
    return nameMatches(want, name)
  }
  return truthy(g.apply(sel.fn, new Fn(b, address))) === true
}

/** ops.py: graph.paths — call paths, shortest first, from the functions `from` selects to those `to` selects. */
op('graph.paths', (g, a) => {
  const b = graphBinary(g, a, 'graph.paths')
  const { nodes, edges } = ask(g, b, { op: 'graph' }) as { nodes: [number, string][]; edges: [number, number, number][] }
  const start = g.value(a.from), end = g.value(a.to)
  const limit = Number(g.value(a.max)), depth = Number(g.value(a.depth))
  const names = new Map(nodes)
  const out: string[][] = []
  const next = new Map<number, number[]>()
  for (const [f, t] of edges) { if (!next.has(f)) next.set(f, []); next.get(f)!.push(t) }
  const sources = nodes.filter(([k, n]) => selects(g, start, k, n, b)).map(([k]) => k)
  const targets = new Set(nodes.filter(([k, n]) => selects(g, end, k, n, b)).map(([k]) => k))
  for (const s of sources) {
    const queue: [number, number[]][] = [[s, [s]]]
    const seen = new Set([s])
    while (queue.length && out.length < limit) {
      const [k, path] = queue.shift()!
      if (targets.has(k) && path.length > 1) { out.push(path.map(x => names.get(x)!)); continue }
      if (path.length > depth) continue
      for (const t of next.get(k) ?? []) {
        if (!seen.has(t)) { seen.add(t); queue.push([t, [...path, t]]) }
      }
    }
    if (out.length >= limit) break
  }
  return out
})
