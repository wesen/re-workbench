// Port of server.py: wire(), trim_tile(), trim_tree(), tree_size(). What the page gets: big tile values cut
// (rows past ROWS, trees past NODES); the page asks for the rest with tiles/<id>/query (served by shapes.js).
import { Shapes } from '../shared/ninq'

export const ROWS = 2000, PAGE = 500, CHILDREN = 300, NODES = 20000
const TAIL = ['log']                              // widgets that start at the end of their rows

const isObj = (x: unknown): x is Record<string, any> => x !== null && typeof x === 'object' && !Array.isArray(x)

function trimTree(node: any, at: string, budget: [number]): any {
  const out = { ...node }
  const kids = node.children
  if (Array.isArray(kids)) {
    const keep = Math.min(kids.length, CHILDREN, Math.max(budget[0], 0))
    budget[0] -= keep
    const pre = at ? at + '.' : ''
    out.children = kids.slice(0, keep).map((k: any, i: number) => isObj(k) ? trimTree(k, `${pre}children.${i}`, budget) : k)
    if (keep < kids.length) { out.__more = kids.length; out.__at = `${pre}children` }
  }
  return out
}

function treeSize(node: any, most: number) {
  let n = 0
  const todo = [node]
  while (todo.length && n <= most) {
    const x = todo.pop()
    n++
    if (isObj(x) && Array.isArray(x.children)) todo.push(...x.children)
  }
  return n
}

export function trimTile(t: any) {
  const v = t.value
  if (Array.isArray(v) && v.length > ROWS) {
    const tail = TAIL.includes(t.kind)
    const out: any = { ...t, value: tail ? v.slice(-PAGE) : v.slice(0, PAGE), page: { total: v.length, sent: PAGE, from: tail ? v.length - PAGE : 0 } }
    if (t.kind === 'ranges' || t.kind === 'timeline') {
      try {
        const opts = Object.fromEntries(Object.entries(t.opts || {}).filter(([k]) => ['start', 'end', 'size', 'label', 'lane'].includes(k)))
        out.overview = Shapes.serve(v, { overview: true, opts })
      } catch { /* as server.py: no overview */ }
    }
    return out
  }
  if (isObj(v) && Array.isArray(v.children) && treeSize(v, NODES + CHILDREN) > NODES) return { ...t, value: trimTree(v, '', [NODES]) }
  return t
}

export function wire(x: any, depth = 0): any {
  if (depth > 6) return x
  if (isObj(x)) {
    if ('hash' in x && 'kind' in x && 'value' in x && 'id' in x) return trimTile(x)
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, wire(v, depth + 1)]))
  }
  if (Array.isArray(x) && x.length < 200) return x.map(v => wire(v, depth + 1))
  return x
}
