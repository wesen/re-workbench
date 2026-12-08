// The plan engine (binqlib/engine.py), as far as P1 and cosplay-F need it: Evidence, the values and rows ops every
// plan uses (property reads, comparisons, map/where/first), and an op table that later phases fill.
// The bench's own ops (bin.sections, bin.bytes: ninqlib/ops_ui.py) are in ops_ui.ts; opening files in elf.ts.
// An op this port does not have throws NotPorted, and the runner then knows that this bench cannot be computed in
// the browser yet (and the app replays its recording instead).
import { BinqError } from './protocol'
import { PyFloat, dumps } from './pyjson'
import { closest } from './closest'

export const BASES = ['stated', 'observed', 'tested', 'static', 'proved'] as const
export type Basis = (typeof BASES)[number]

export class Evidence {
  files: Record<string, string> = {}
  assumptions: Record<string, string> = {}
  warnings: string[] = []
  basis: Basis = 'static'
  unchecked: Record<string, string> = {}     // unchecked calls the answer relies on → text
  volatile = false                            // might come out differently next time

  merge(o: Evidence) {
    Object.assign(this.files, o.files)
    Object.assign(this.assumptions, o.assumptions)
    Object.assign(this.unchecked, o.unchecked)
    this.volatile ||= o.volatile
    for (const w of o.warnings) if (!this.warnings.includes(w)) this.warnings.push(w)
    this.lower(o.basis)
  }

  lower(basis: Basis) { if (BASES.indexOf(basis) < BASES.indexOf(this.basis)) this.basis = basis }
}

/** An op the port does not have yet: not the script's fault, and not an answer. */
/** NotPorted's hint: tiles that need the op are replayed from the recording. */
export const REPLAY_HINT = 'The bench shows the recorded answer until this part of the engine is ported.'

export class NotPorted extends BinqError {
  constructor(public op: string, message?: string) {
    super(message ?? `'${op}' is not in the browser version yet`, REPLAY_HINT)
  }
}

/** A file a plan opened (elf.ts: ElfFile), kept by path as engine.py: g.files keeps it, and closed with the host. */
export interface OpenedFile { close(): void }

/** What the engine needs of a host: engine.py's `self.host` (permissions, paths) and its live-lambda call. */
export interface EngineHost {
  /** epson.resolve + the worker's VFS: 'demo:x', 'epson:x', '~' */
  resolve(path: string): string
  /** throw NotPorted for a file of the machine the recordings were made on (host.ts: machine) */
  machine(path: string): void
  /** host.may_read: the real path, or a refusal */
  mayRead(path: string): string
  isFile(path: string): boolean
  readFile(path: string): Uint8Array
  /** host.call_live: run a live() lambda in the script's own context */
  callLive(index: number, item: unknown): unknown
}

export type Arg = { k: string; [x: string]: any }
type Node = { op: string; kind?: string; args: Record<string, Arg> }
export type Plan = { nodes: Node[]; root: Arg }
export type Op = (g: Engine, args: Record<string, Arg>) => unknown

/** Operations by name (engine.py: OPS). */
export const OPS: Record<string, Op> = {}
export const op = (name: string, fn: Op) => { OPS[name] = fn }

export class Engine {
  nodes: Node[] = []
  stack: Evidence[] = [new Evidence()]
  bound: Record<string, unknown> = {}
  check: (() => void) | null = null
  host: EngineHost | null = null
  /** files a plan opened, by resolved path (engine.py: g.files) */
  files = new Map<string, OpenedFile>()
  /** the ops a plan needed that are not here, for the runner's fallback */
  missing = new Set<string>()

  run(plan: Plan): [unknown, Evidence] {
    this.nodes = plan.nodes
    this.stack = [new Evidence()]
    const value = this.value(plan.root)
    return [this.json(value), this.stack[0]]
  }

  value(a: Arg): unknown {
    switch (a.k) {
      case 'ref': return this.node(a.id)
      case 'lit': {
        const v = a.v
        if (v && typeof v === 'object' && '$big' in v) return BigInt(v.$big)
        if (v && typeof v === 'object' && '$bytes' in v) return fromHex(v.$bytes)
        return v
      }
      case 'arr': return (a.v as Arg[]).map(x => this.value(x))
      case 'obj': return Object.fromEntries(Object.entries(a.v as Record<string, Arg>).map(([k, x]) => [k, this.value(x)]))
      case 'pattern': return this.pattern(a.v)
    }
    return a                                    // a lambda or a live lambda: apply() wants the arg itself
  }

  pattern(p: any): any {
    if (Array.isArray(p)) return p.map(x => this.pattern(x))
    if (p && typeof p === 'object') {
      if ('$big' in p) return BigInt(p.$big)
      return Object.fromEntries(Object.entries(p).map(([k, x]) => [k, this.pattern(x)]))
    }
    return p
  }

  /** Run a recorded or live lambda on one item (engine.py: apply). */
  apply(fn: Arg, item: unknown): unknown {
    if (fn.k === 'live') {
      this.stack[this.stack.length - 1].lower('static')
      return this.host!.callLive(fn.id, this.json(item))
    }
    const old = this.bound[fn.id]
    this.bound[fn.id] = item
    try {
      return this.value(fn.body)
    } finally {
      if (old === undefined) delete this.bound[fn.id]
      else this.bound[fn.id] = old
    }
  }

  node(i: number): unknown {
    const n = this.nodes[i]
    this.check?.()
    if (n.op === 'bound') return this.bound[n.args.id.v]
    const fn = OPS[n.op]
    if (!fn) { this.missing.add(n.op); throw new NotPorted(n.op) }
    this.stack.push(new Evidence())
    let ev: Evidence
    try {
      return fn(this, n.args)
    } finally {
      ev = this.stack.pop()!
      this.stack[this.stack.length - 1].merge(ev)
    }
  }

  /** engine.py: uses — the file the answer came from, and what it assumed. (`engine.py` also keeps the file's
   *  SHA-256 here; only fingerprint() and why() print it, and both are later phases.) */
  uses(b: { file: { path: string }; arch: string }, ...assumptions: string[]) {
    this.evidence.files[`${b.file.path}#${b.arch}`] = b.file.path
    for (const a of assumptions) this.evidence.assumptions[a] = ASSUMPTIONS[a]
  }

  get evidence(): Evidence { return this.stack[this.stack.length - 1] }

  /** engine.py: json — the value a plan's answer is printed as (a tile's value, a door reply). */
  json(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(x => this.json(x))
    if (v && typeof v === 'object') {
      if (v instanceof PyFloat) return v
      if (v instanceof Uint8Array) return hexBytes(v)
      if (typeof (v as any).json === 'function') return this.json((v as any).json())   // a function (ops_code.ts: Fn)
      const proto = Object.getPrototypeOf(v)
      if (proto === Object.prototype || proto === null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.json(x)]))
    }
    if (v === null || ['boolean', 'number', 'string', 'bigint'].includes(typeof v)) return v
    throw new BinqError(`A ${(v as any)?.constructor?.name ?? typeof v} has no printed form`, 'Ask it for something, for example .info()')
  }

  /** Let go of the files this engine opened (a BenchHost going away takes its engine with it). */
  closeFiles() {
    for (const f of this.files.values()) f.close()
    this.files.clear()
  }
}

/** engine.py: ASSUMPTIONS — the ones the ops here can name (the analysis's, ops_code.ts: CODE). */
export const ASSUMPTIONS: Record<string, string> = {
  A1: 'Calls keep the registers that the platform rules say they keep',
  A2: 'A call writes only to stack variables whose address was given away',
  A3: "A function's code lies between its symbol and the next function",
  A4: 'Read-only data does not change while running',
  A5: 'Paths after a thrown error are not followed',
  A6: 'Functions known to never return never return',
  A11: 'A call does not write through a const pointer',
  A12: 'A call given the address of a plain number writes only that number, and only during that call',
  A13: 'An index stays inside its array',
  A14: 'A call given the address of a variable changes only that variable; an address given to a call is the start of a variable',
}

// --- values (engine.py: plain, prop and the value.* ops) ---------------------------------------------------------

/** A code value as a number or text, when it is one. */
export function plain(v: unknown): any {
  return v instanceof PyFloat ? v.value : v
}

/** A value's Python type name, for the original's messages ("Expected rows, found dict"). */
export function pythonType(v: unknown): string {
  if (v === null || v === undefined) return 'NoneType'
  if (Array.isArray(v)) return 'list'
  if (v instanceof PyFloat) return 'float'
  if (v instanceof Uint8Array) return 'bytes'
  switch (typeof v) {
    case 'boolean': return 'bool'
    case 'number': return Number.isInteger(v) ? 'int' : 'float'
    case 'string': return 'str'
    default: {
      const proto = Object.getPrototypeOf(v)
      return proto === Object.prototype || proto === null ? 'dict' : (v as any)?.constructor?.name ?? 'object'
    }
  }
}

/** engine.py: need_rows */
export function needRows(v: unknown): any[] {
  if (!Array.isArray(v)) throw new BinqError(`Expected rows, found ${pythonType(v)}`)
  return v
}

/** engine.py: prop — a column of a row, an object or a function. */
export function prop(g: Engine, of: any, name: string): unknown {
  if (of && typeof of === 'object' && !Array.isArray(of) && !(of instanceof Uint8Array)) {
    if (name in of) return of[name]
    const near = closest(String(name), Object.keys(of).map(String))
    throw new BinqError(`There is no '${name}' here`, near.length ? 'Did you mean ' + near.join(' or ') + '?' : 'It has: ' + Object.keys(of).map(String).join(', '))
  }
  throw new BinqError(`'${name}' can't be read from ${pythonType(of)}`)
}

op('value.prop', (g, a) => prop(g, g.value(a.of), String(g.value(a.name))))

/** Python's `==`: deep for lists and dicts. */
function pyEquals(x: any, y: any): boolean {
  if (x === y) return true
  if (x instanceof PyFloat || y instanceof PyFloat) return plain(x) === plain(y)
  if (Array.isArray(x) && Array.isArray(y)) return x.length === y.length && x.every((v, i) => pyEquals(v, y[i]))
  if (x && y && typeof x === 'object' && typeof y === 'object' && !(x instanceof Uint8Array) && !(y instanceof Uint8Array)) {
    const kx = Object.keys(x), ky = Object.keys(y)
    return kx.length === ky.length && kx.every(k => k in y && pyEquals(x[k], y[k]))
  }
  return false
}

function binaryOp(name: string, fn: (x: any, y: any) => unknown) {
  op('value.' + name, (g, a) => {
    const x = plain(g.value(a.of)), y = plain((g.value(a.args) as unknown[])[0])
    try {
      return fn(x, y)
    } catch (e: any) {
      throw new BinqError(`${dumps(g.json(x)).slice(0, 60)}.${name}(${dumps(g.json(y)).slice(0, 60)}) can't be computed: ${e?.message ?? e}`)
    }
  })
}

binaryOp('eq', pyEquals)
binaryOp('ne', (x, y) => !pyEquals(x, y))
binaryOp('lt', (x, y) => x < y)
binaryOp('ge', (x, y) => x >= y)
binaryOp('gt', (x, y) => x > y)
binaryOp('le', (x, y) => x <= y)

// --- rows (engine.py: the rows.* ops a bench reads sections with) --------------------------------------------------

op('rows.map', (g, a) => needRows(g.value(a.of)).map(r => g.apply(a.fn, r)))

function truth(g: Engine, fn: Arg, row: unknown): boolean {
  const v = plain(g.apply(fn, row))
  if (v instanceof Unknown) throw new BinqError(`A condition could not be decided: ${v.why}`)
  return !!v
}

op('rows.where', (g, a) => needRows(g.value(a.of)).filter(r => truth(g, a.fn, r)))

op('rows.first', (g, a) => {
  const rows = needRows(g.value(a.of))
  if (!rows.length) throw new BinqError('Expected at least 1 row, found 0')
  return rows[0]
})

/** Something that could not be worked out (engine.py: Unknown): no op here makes one yet. */
export class Unknown {
  constructor(public why: string) {}
}

/** Newer work made this answer unneeded (a bench moved on); not an error. */
export class Cancelled extends Error {}

// --- small helpers ----------------------------------------------------------------------------------------------

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16)
  return out
}

export function hexBytes(data: Uint8Array): string {
  let out = ''
  for (const b of data) out += b.toString(16).padStart(2, '0')
  return out
}

/** Python's hex(n): 0x10b0, -0x1. */
export function hex(address: number | bigint): string {
  if (typeof address === 'bigint') return address < 0n ? '-0x' + (-address).toString(16) : '0x' + address.toString(16)
  return address < 0 ? '-0x' + (-address).toString(16) : '0x' + address.toString(16)
}
