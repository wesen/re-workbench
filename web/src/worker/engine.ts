// The plan engine (binqlib/engine.py), as far as P1 needs it: Evidence, and an op table that later phases fill.
// No analysis op is ported yet, so evaluating a plan stops at its first op with NotPorted; the runner then knows
// that this bench cannot be computed in the browser yet (and the app replays its recording instead).
import { BinqError } from './protocol'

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
export class NotPorted extends BinqError {
  constructor(public op: string, message?: string) {
    super(message ?? `'${op}' is not in the browser version yet`, 'The bench shows the recorded answer until this part of the engine is ported.')
  }
}

type Arg = { k: string; [x: string]: any }
type Node = { op: string; kind?: string; args: Record<string, Arg> }
export type Plan = { nodes: Node[]; root: Arg }
export type Op = (g: Engine, args: Record<string, Arg>) => unknown

/** Operations by name (engine.py: OPS); filled by later phases. */
export const OPS: Record<string, Op> = {}

export class Engine {
  nodes: Node[] = []
  stack: Evidence[] = [new Evidence()]
  bound: Record<string, unknown> = {}
  check: (() => void) | null = null
  /** the ops a plan needed that are not here, for the runner's fallback */
  missing = new Set<string>()

  run(plan: Plan): [unknown, Evidence] {
    this.nodes = plan.nodes
    this.stack = [new Evidence()]
    const value = this.value(plan.root)
    return [value, this.stack[0]]
  }

  value(a: Arg): unknown {
    switch (a.k) {
      case 'lit': return a.v
      case 'ref': return this.node(a.id)
      case 'arr': return (a.v as Arg[]).map(x => this.value(x))
      case 'obj': return Object.fromEntries(Object.entries(a.v as Record<string, Arg>).map(([k, x]) => [k, this.value(x)]))
      default: throw new NotPorted(`plan argument '${a.k}'`)
    }
  }

  node(i: number): unknown {
    const n = this.nodes[i]
    this.check?.()
    if (n.op === 'bound') return this.bound[n.args.id.v]
    const op = OPS[n.op]
    if (!op) { this.missing.add(n.op); throw new NotPorted(n.op) }
    this.stack.push(new Evidence())
    let ev: Evidence
    try {
      return op(this, n.args)
    } finally {
      ev = this.stack.pop()!
      this.stack[this.stack.length - 1].merge(ev)
    }
  }
}

/** Newer work made this answer unneeded (a bench moved on); not an error. */
export class Cancelled extends Error {}
