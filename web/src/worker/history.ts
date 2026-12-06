// Port of server.py: History, patch(), related(), blame(). The lines are kept on the App's disk (REWB-003).

export type Line = {
  n: number
  kind: 'do' | 'undo' | 'redo' | 'script' | 'event'
  by: string
  time: number
  actions?: any[]
  before?: any
  after?: any
  changed?: string[]
  why?: string | null
  op?: string
  of?: number
}

export class History {
  lines: Line[] = []
  undo: number[] = []
  redo: number[] = []

  /** `stored`: the lines kept from before (a .jsonl text), replayed so the undo and redo stacks come back as they
   *  were; a line that does not parse is skipped (server.py: History.__init__). `sink` is told about every new line
   *  (REWB-003: the disk appends it to workspaces/.history/<name>.jsonl). */
  constructor(stored?: string, private sink?: (line: Line) => void) {
    for (const text of (stored ?? '').split('\n')) {
      if (!text.trim()) continue
      let line: any
      try { line = JSON.parse(text) } catch { continue }
      if (line && typeof line === 'object' && typeof line.kind === 'string') this.add(line, false)
    }
  }

  private add(line: Omit<Line, 'n'>, write = true): Line {
    const l = { ...line, n: this.lines.length } as Line
    this.lines.push(l)
    if (l.kind === 'do') { this.undo.push(l.n); this.redo.length = 0 }
    else if (l.kind === 'undo' && this.undo.length) this.redo.push(this.undo.pop()!)
    else if (l.kind === 'redo' && this.redo.length) this.undo.push(this.redo.pop()!)
    if (write) this.sink?.(l)
    return l
  }

  record(kind: Line['kind'], by: string, data: Partial<Line> = {}): Line {
    return this.add({ kind, by, time: Date.now() / 1000, ...data })
  }

  counts() { return { undo: this.undo.length, redo: this.redo.length } }

  list(limit = 50) {
    const out: any[] = []
    for (const line of this.lines.slice(-limit).reverse()) {
      const item: any = {}
      for (const k of ['n', 'kind', 'by', 'time', 'actions', 'op', 'of', 'changed', 'why'] as const)
        if (line[k] !== undefined && line[k] !== null) item[k] = line[k]
      item.undone = line.kind === 'do' && this.redo.includes(line.n)
      out.push(item)
    }
    return out
  }
}

/** One path is the other, or inside it. */
export const related = (a: string, b: string) =>
  a === b || a === '' || b === '' || a.startsWith(b + '.') || b.startsWith(a + '.')

const MISSING = Symbol('missing')
function getPath(obj: any, path: string): any {
  for (const k of path ? path.split('.') : []) {
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj) || !(k in obj)) return MISSING
    obj = obj[k]
  }
  return obj
}
const clone = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)))

/** state, with the value of each path taken from source (or removed where source has none): undo of one step. */
export function patch(state: any, source: any, paths: string[]) {
  const out = clone(state)
  for (const path of paths) {
    const keys = path.split('.')
    const value = getPath(source, path)
    let node: any = out
    for (const k of keys.slice(0, -1)) {
      if (node[k] === null || typeof node[k] !== 'object' || Array.isArray(node[k])) {
        if (value === MISSING) { node = null; break }
        node[k] = {}
      }
      node = node[k]
    }
    if (node === null) continue
    const last = keys[keys.length - 1]
    if (value === MISSING) delete node[last]
    else node[last] = clone(value)
  }
  return out
}

export function blame(hist: History, paths?: string[]) {
  if (!paths || !paths.length)
    paths = [...new Set(hist.lines.flatMap(l => (l.changed || []).map(c => c.split('.').slice(0, 2).join('.'))))].sort()
  const out: Record<string, any> = {}
  for (const p of paths) {
    for (const line of [...hist.lines].reverse()) {
      if (!['do', 'undo', 'redo', 'event'].includes(line.kind) || !(line.changed || []).some(c => related(c, p))) continue
      const types = (line.actions || []).map(a => a.type)
      out[p] = { n: line.n, kind: line.kind, by: line.by, time: line.time, why: line.why ?? null,
        types: types.length ? types : line.of !== undefined ? [`${line.kind} #${line.of}`] : [] }
      break
    }
  }
  return out
}
