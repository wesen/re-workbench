// The bench app in the worker (port of server.py: App). Phase 0: runs are replayed from golden recordings of the
// Python original (golden/ws/<name>.json); everything after a run is real: state, reducers, history, undo, blame,
// paged queries. P1 replaces `replay()` with the QuickJS runner; the rest stays.
import { Store, Shapes, type Action, type State } from '../shared/ninq'
import { History, blame, patch } from './history'
import { wire } from './wire'
import { BinqError, type BenchEvent } from './protocol'
import infoJson from '@golden/info.json'

type Golden = { name: string; ms: number; full?: any; wire?: any; docs?: any; blame?: any; history?: any; error?: string }
const GOLDEN = import.meta.glob('@golden/ws/*.json', { import: 'default' }) as Record<string, () => Promise<Golden>>
const goldenOf = (name: string) => GOLDEN[Object.keys(GOLDEN).find(k => k.endsWith(`/ws/${name}.json`)) ?? '']

const BACKGROUND = ['producer', 'server', 'watcher']   // actions from these are logged, but not undone

type Bench = {
  name: string
  golden: Golden
  last: any                      // the last run, values not cut (what Runner.last is in bench.py)
  state: State
  rev: number
  gen: number
  history: History
}

export class App {
  seq = 0
  events: BenchEvent[] = []
  listeners = new Set<(e: BenchEvent) => void>()
  benches = new Map<string, Bench>()
  workspaces: { name: string; title?: string; [k: string]: unknown }[] = (infoJson as any).workspaces
  presets: any[] = (infoJson as any).presets

  // --- events (pushed to the page; GET events?since= for a page that was away) --------------------------------
  event(type: string, data: Record<string, unknown> = {}) {
    const e: BenchEvent = { seq: ++this.seq, type, time: Date.now() / 1000, ...data }
    this.events.push(e)
    if (this.events.length > 500) this.events.splice(0, this.events.length - 500)
    for (const l of this.listeners) l(e)
    return e.seq
  }
  since(seq: number) { return { seq: this.seq, events: this.events.filter(e => e.seq > seq) } }

  info() {
    return {
      workspaces: this.workspaces, presets: this.presets, seq: this.seq,
      agent: { provider: 'none', model: null, ready: false, why: 'The agent arrives in phase 5 (it calls the Messages API from the browser).' },
      config: { mode: 'replay', note: 'Runs are replayed from recordings of the Python original until the engine is ported.' },
    }
  }

  // --- runs -----------------------------------------------------------------------------------------------------
  private async bench(name: string): Promise<Bench> {
    let b = this.benches.get(name)
    if (b) return b
    const load = goldenOf(name)
    if (!load) throw new BinqError(`No workspace '${name}'`, `Workspaces: ${this.workspaces.map(w => w.name).join(', ')}`, 404)
    const golden = await load()
    if (golden.error || !golden.full) throw new BinqError(`The recording of '${name}' failed: ${golden.error}`)
    b = { name, golden, last: golden.full, state: golden.full.state, rev: 0, gen: 0, history: new History() }
    this.benches.set(name, b)
    return b
  }

  /** What a run gives back, with the current state: today a recording, in P1 the QuickJS runner. */
  private replay(b: Bench) {
    return { ...b.golden.full, state: b.state, gen: b.gen, replay: true }
  }

  private out(b: Bench, extra: Record<string, unknown> = {}) {
    return { ...wire(b.last), history: b.history.counts(), rev: b.rev, proposal: null, ...extra }
  }

  async run(name: string, force = false) {
    const b = await this.bench(name)
    if (force) { b.gen++; b.last = this.replay(b) }
    return this.out(b)
  }

  /** the tile ids in the script's order (the run's ids, as runinfo['ids'] in server.py) */
  private ids(b: Bench): string[] { return b.last.ids ?? Object.keys(b.last.tiles || {}) }

  // --- actions --------------------------------------------------------------------------------------------------
  async dispatch(name: string, actions: Action | Action[], by = 'person', client?: string, why?: string) {
    if (!Array.isArray(actions)) actions = [actions]
    if (!actions.length || !actions.every(a => a && typeof a === 'object' && typeof a.type === 'string'))
      throw new BinqError('dispatch() takes an action or a list of them: { type: "nav/goto", fn: "main" }')
    const b = await this.bench(name)
    b.gen++
    const slices = b.last.slices || {}
    const ids = this.ids(b)
    const before = b.state
    let state = before
    const done: Action[] = []
    for (const a of actions) {
      // effects (ui.effect) run script code on the server: they need the runner (P1); reducers alone here
      const { meta, ...plain } = a as any
      state = Store.reduce(state, plain, slices, { ids })
      done.push(a)
    }
    state = { ...state, layout: Store.normalize(state.layout, ids, state.closed || []) }
    const changed = Store.diff(before, state)
    if (!changed.length) return { state, changed: [], rerun: false, reason: [], seq: this.seq, rev: b.rev, history: b.history.counts() }
    why = why || done.map(a => (a as any).meta?.why).find(Boolean)
    if (BACKGROUND.includes(by))
      b.history.record('event', by, { actions: done.map(a => ({ type: a.type })), changed })
    else
      b.history.record('do', by, { actions: done, before, after: state, changed, why: why ?? null })
    return this.afterChange(b, state, changed, by, client)
  }

  async undo(name: string, redo = false, by = 'person', client?: string) {
    const b = await this.bench(name)
    const stack = redo ? b.history.redo : b.history.undo
    if (!stack.length) throw new BinqError(redo ? 'Nothing to redo' : 'Nothing to undo')
    const line = b.history.lines[stack[stack.length - 1]]
    const target = patch(b.state, redo ? line.after : line.before, line.changed || [])
    return this.setState(b, target, by, client, [redo ? 'redo' : 'undo', { of: line.n }])
  }

  async restore(name: string, n: number, by = 'person', client?: string) {
    const b = await this.bench(name)
    const line = b.history.lines[n]
    if (!line || line.after === undefined) throw new BinqError(`There is no step ${n} to go back to`)
    return this.setState(b, line.after, by, client, ['do', { actions: [{ type: 'history/restore', n }] }])
  }

  private setState(b: Bench, target: State, by: string, client: string | undefined, record: ['do' | 'undo' | 'redo', any]) {
    b.gen++
    const ids = this.ids(b)
    const before = b.state
    let state = Store.withInitial({ ...target }, b.last.slices || {})
    state = { ...state, layout: Store.normalize(state.layout, ids, state.closed || []) }
    const changed = Store.diff(before, state)
    const [kind, extra] = record
    if (kind === 'do') b.history.record('do', by, { before, after: state, changed, ...extra })
    else b.history.record(kind, by, { changed, ...extra })
    return this.afterChange(b, state, changed, by, client)
  }

  /** What a change costs: the script runs again (it read what changed), builders run again, or nothing. */
  private afterChange(b: Bench, state: State, changed: string[], by: string, client?: string) {
    b.state = state
    const rev = ++b.rev
    const touched = Store.touches(changed, b.last.reads || [])
    const out: any = { state, changed, rerun: false, reason: touched, rev, history: b.history.counts(), gen: b.gen }
    if (touched.length) {
      out.rerun = 'script'
      b.last = this.replay(b)
      out.bench = this.out(b)
      out.replay = 'The script read what changed; a recording cannot run it again (the runner arrives in P1).'
    } else {
      b.last = { ...b.last, state }
      const readers = Object.values(b.last.tiles || {}).filter((t: any) => t.builder && Store.touches(changed, t.reads || []).length).map((t: any) => t.id)
      if (readers.length) {
        out.rerun = 'tiles'
        out.rebuilt = readers
        out.reason = [...new Set(readers.flatMap((id: string) => Store.touches(changed, b.last.tiles[id].reads || [])))].sort()
        out.replay = 'Builders read what changed; a recording cannot build them again (the runner arrives in P1).'
      }
    }
    out.seq = this.event('state', { name: b.name, by, client, changed, rerun: out.rerun, state, rev, tiles: {}, gen: b.gen })
    return out
  }

  // --- reading ------------------------------------------------------------------------------------------------
  async history(name: string, limit = 50) {
    const b = await this.bench(name)
    return { history: b.history.list(limit), ...b.history.counts() }
  }
  async blame(name: string) { return blame((await this.bench(name)).history) }
  async docs(name: string) { return (await this.bench(name)).golden.docs }
  async state(name: string) { return (await this.bench(name)).state }

  async query(name: string, tid: string, q: any) {
    const b = await this.bench(name)
    const t = b.last.tiles?.[tid]
    if (!t) throw new BinqError(`No tile '${tid}'`, 'Tiles: ' + this.ids(b).join(', '), 404)
    if (t.value === null || t.value === undefined) throw new BinqError(`Tile '${tid}' has no value yet.`)
    q = { ...(q || {}) }
    const count = q.count
    if (count !== undefined && count !== null && (!Number.isInteger(count) || count < 0 || count > 5000)) throw new BinqError('count is 0 to 5000 items.')
    if (q.window && !('opts' in q)) q.opts = Object.fromEntries(Object.entries(t.opts || {}).filter(([k]) => ['start', 'end', 'size', 'label', 'lane'].includes(k)))
    const path = String(q.path ?? '')
    delete q.path
    return Shapes.serve(Shapes.at(t.value, path), q)
  }

  async refresh(name: string, ids: string[]) {
    await this.bench(name)
    return { refreshing: ids, replay: 'Recorded tiles are already worked out.' }
  }
}
