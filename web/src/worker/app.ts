// The bench app in the worker: a port of server.py App. Scripts run in QuickJS (runner.ts); a bench whose tiles
// need engine ops that are not ported yet is replayed from its recording (golden/ws/<name>.json) instead, with
// everything after a run still real: state, reducers, history, undo, blame, paged queries.
import { History, blame, patch } from './history'
import { wire } from './wire'
import { BinqError, type BenchEvent } from './protocol'
import { Runner, type Tile } from './runner'
import { Workspaces, presets } from './workspaces'
import { body, normalize, readState, tools, writeState } from './tools'
import { loadQuickJS } from './qjs'
import { loadRewb } from './rewb'
import { STATE, Vfs } from './vfs'
import type { BenchHost, HostApp } from './host'

type State = Record<string, any>
type Action = { type: string; meta?: any; [k: string]: unknown }
export type Golden = { name: string; ms: number; full?: any; wire?: any; docs?: any; blame?: any; history?: any; error?: string }
type RunInfo = { body: string; reads: string[]; binds: string[]; slices: Record<string, any>; keys: Record<string, any>; effects: string[]; ids: string[]; selectors: any[]; producers: string[] }
type Job =
  | { kind: 'tiles'; name: string; ids: string[]; gen: number }
  | { kind: 'refresh'; name: string; state: State; changed: string[]; gen: number }
  | { kind: 'prefetch'; name: string; state: State; changed: string[]; gen: number }
  | { kind: 'produce'; name: string; feed: string }

const BACKGROUND = ['producer', 'server', 'watcher']   // actions from these are logged, but not undone
const pick = (o: any, keys: string[]) => Object.fromEntries(keys.map(k => [k, o[k]]))

export interface AppOptions {
  /** fill the file system (the bundle: demos, toy driver, fixtures) */
  mount?: (vfs: Vfs) => Promise<void>
  /** a recording of the original, for benches that cannot be computed here yet */
  golden?: (name: string) => Promise<Golden | null>
  /** seconds a request works on tiles before the job queue takes over (server.py: --budget) */
  budget?: number | null
  /** run queued jobs (the worker: a macrotask each, so requests come first); tests drain() by hand */
  schedule?: (run: () => void) => void
  /** the Rust module's bytes (rust/rewb-wasm: codecs; later the object and disassembly layer) */
  wasm?: () => Promise<BufferSource>
}

/** A bench replayed from its recording: the runs are the recording, with the state as it is now. */
class ReplayRunner extends Runner {
  constructor(app: HostApp, name: string, public golden: any, public missingOps: string[]) { super(app, name) }

  run(source: string, memory: State | null = null) {
    const g = this.golden
    const [saved] = readState(source)
    const state = tools().store('withInitial', { ...saved, ...(memory || {}) }, g.slices || {})
    state.layout = normalize(state.layout, g.ids, state.closed || [])
    this.info = {}
    for (const tid of g.ids as string[]) {
      const t = g.tiles[tid] || {}
      this.info[tid] = { builder: !!t.builder, spec: t, reads: new Set(t.reads || []), keys: new Set(), tags: t.tags || [] }
    }
    this.tiles = g.tiles
    this.scriptReads = new Set(g.reads)
    this.context = { body: body(source), values: {} }
    this.last = { ...g, script: source, state, gen: this.gen, pending: [], replay: { missing: this.missingOps } }
    return this.last
  }

  refresh(state: State, changed: string[]) {
    const dirty = Object.entries(this.info).filter(([, inf]) => inf.builder && tools().store('touches', changed, [...inf.reads].sort()).length).map(([t]) => t)
    if (this.last) this.last = { ...this.last, state }
    return { tiles: {}, rebuilt: dirty, pending: [] }
  }

  canRefresh(source: string) { return !!this.last && this.context?.body === body(source) }
  finish() { /* recorded tiles are worked out already */ }
  prefetch() { /* nothing to warm */ }
}

export class App implements HostApp {
  seq = 0
  events: BenchEvent[] = []
  listeners = new Set<(e: BenchEvent) => void>()
  vfs = new Vfs()
  config = { allow: [] as string[], state: STATE, toy: null as string | null }
  workspaces = new Workspaces()
  runners = new Map<string, Runner>()
  runinfo = new Map<string, RunInfo>()
  memory: Record<string, State> = {}           // name → slices kept in memory only (persist: false)
  histories = new Map<string, History>()
  revs: Record<string, number> = {}
  stops = new Set<string>()                    // `${workspace}\n${feed}`: producers asked to stop
  project: State = {}                          // slices every bench shares (scope 'project')
  jobs: Job[] = []
  budget: number | null
  /** workspaces that are replayed (engine ops missing) → those ops */
  replays = new Map<string, string[]>()
  private goldens = new Map<string, Golden | null>()
  private scheduled = false
  ready: Promise<void>

  constructor(public opts: AppOptions = {}) {
    this.budget = opts.budget === undefined ? 1.0 : opts.budget
    this.ready = (async () => {
      await loadQuickJS()
      if (opts.wasm) await loadRewb(opts.wasm)
      await opts.mount?.(this.vfs)
      this.workspaces.seed()
    })()
  }

  // --- events (pushed to the page; GET events?since= for a page that was away) --------------------------------
  event(type: string, data: Record<string, unknown> = {}) {
    const e: BenchEvent = { seq: ++this.seq, type, time: Date.now() / 1000, ...data }
    this.events.push(e)
    if (this.events.length > 500) this.events.splice(0, this.events.length - 500)
    for (const l of this.listeners) l(wire(e))
    return e.seq
  }
  since(seq: number) { return wire({ seq: this.seq, events: this.events.filter(e => e.seq > seq) }) }

  info() {
    return {
      workspaces: this.workspaces.list(), presets: presets(), seq: this.seq,
      agent: { provider: 'none', model: null, ready: false, why: 'The agent arrives in phase 5 (it calls the Messages API from the browser).' },
      config: { toy: this.config.toy, allow: this.config.allow, mode: 'live',
        replays: Object.fromEntries(this.replays) },
    }
  }

  // --- the job queue: pending tiles, refreshes, prefetch, producers (newest work for a bench wins) --------------
  enqueue(job: Job) {
    if (job.kind !== 'produce') this.jobs = this.jobs.filter(j => !(j.name === job.name && j.kind === job.kind))
    this.jobs.push(job)
    if (!this.scheduled && this.opts.schedule) {
      this.scheduled = true
      this.opts.schedule(() => { this.scheduled = false; this.step() })
    }
  }

  /** One job (a 'tiles' job: one tile, the rest queued again), then the next one is scheduled. */
  step(): boolean {
    const job = this.jobs.find(j => j.kind !== 'prefetch') ?? this.jobs[0]     // prefetch last
    if (!job) return false
    this.jobs.splice(this.jobs.indexOf(job), 1)
    try {
      this.doJob(job)
    } catch (e) {
      console.error('ninq job', job.kind, job.name, e)
    }
    if (this.jobs.length && this.opts.schedule && !this.scheduled) {
      this.scheduled = true
      this.opts.schedule(() => { this.scheduled = false; this.step() })
    }
    return true
  }

  /** Run every queued job now (tests; the worker schedules them). */
  drain(most = 10000) { while (most-- > 0 && this.step()) { /* next */ } }

  private doJob(job: Job) {
    const name = job.name
    const r = this.runner(name)
    if (job.kind === 'tiles') {
      const [first, ...rest] = job.ids
      if (first === undefined || r.gen !== job.gen) return
      r.finish([first], job.gen, tiles => this.event('tiles', { name, gen: job.gen, tiles }))
      if (rest.length && r.gen === job.gen) {
        const queued = this.jobs.find(j => j.name === name && j.kind === 'tiles')
        if (!queued) this.enqueue({ ...job, ids: rest })
      }
    } else if (job.kind === 'refresh') {
      if (r.gen !== job.gen) return
      if (!r.canRefresh(this.workspaces.read(name), job.state)) {
        r.last = null
        this.event('state', { name, by: 'server', client: null, changed: job.changed, rerun: 'script', state: job.state, rev: this.revs[name] ?? 0 })
        return
      }
      const out = r.refresh(job.state, job.changed, null, job.gen)
      if (Object.keys(out.tiles).length) this.event('tiles', { name, gen: job.gen, tiles: out.tiles })
      if (out.pending.length) this.enqueue({ kind: 'tiles', name, ids: out.pending, gen: job.gen })
    } else if (job.kind === 'prefetch') {
      r.prefetch(job.state, job.changed, job.gen)
    } else if (job.kind === 'produce') {
      this.runProducer(name, job.feed)
    }
  }

  // --- workspaces -----------------------------------------------------------------------------------------------
  runner(name: string): Runner {
    let r = this.runners.get(name)
    if (!r) { r = new Runner(this, name); this.runners.set(name, r) }
    return r
  }

  log(name: string): History {
    let h = this.histories.get(name)
    if (!h) { this.workspaces.read(name); h = new History(); this.histories.set(name, h) }
    return h
  }

  shared(name: string, slices?: Record<string, any>): string[] {
    slices = slices ?? this.runinfo.get(name)?.slices ?? {}
    return Object.entries<any>(slices).filter(([, v]) => v?.scope === 'project').map(([k]) => k)
  }

  overlay(name: string, slices?: Record<string, any>): State {
    const out: State = { ...(this.memory[name] || {}) }
    for (const k of this.shared(name, slices)) if (k in this.project) out[k] = this.project[k]
    return out
  }

  private async golden(name: string): Promise<Golden | null> {
    if (!this.goldens.has(name)) {
      let g = (await this.opts.golden?.(name)) ?? null
      if (g?.full) g = JSON.parse(JSON.stringify(g).replaceAll('<state>', STATE))
      this.goldens.set(name, g)
    }
    return this.goldens.get(name)!
  }

  /** Can this bench be computed here? If its tiles need ops that are not ported, and the script is the one that was
   *  recorded, it is replayed from the recording. A run that is asked for again (the script changed, or the state did:
   *  `force`) tries it live first — the ops it lacked may have been ported since, or the file it read may not be the
   *  machine's any more — and `fallback()` replays it again if they are still missing. */
  private async choose(name: string, source: string, r: Runner, force: boolean): Promise<Runner> {
    if (r instanceof ReplayRunner && (force || r.context?.body !== body(source))) {
      r.dispose()
      r = new Runner(this, name)
      this.runners.set(name, r)
      this.replays.delete(name)
    }
    return r
  }

  private async fallback(name: string, source: string, r: Runner): Promise<Runner | null> {
    const missing = new Set([...r.missing, ...(r.host?.engine.missing ?? [])])
    if (!missing.size) return null
    const g = await this.golden(name)
    if (!g?.full || body(g.full.script) !== body(source)) return null
    r.dispose()
    const rr = new ReplayRunner(this, name, g.full, [...missing].sort())
    rr.gen = r.gen
    this.runners.set(name, rr)
    this.replays.set(name, [...missing].sort())
    return rr
  }

  private result(name: string, out: any) {
    return { ...out, history: this.log(name).counts(), rev: this.revs[name] ?? 0, proposal: null }
  }

  async run(name: string, force = false) {
    await this.ready
    return wire(await this.runNow(name, force))
  }

  private async runNow(name: string, force = false): Promise<any> {
    const source = this.workspaces.read(name)
    let r = await this.choose(name, source, this.runner(name), force)
    if (r.last && r.last.script === source && !force) return this.result(name, r.last)
    const gen = r.bump()
    let out = r.run(source, this.overlay(name), this.budget, gen)
    const rr = await this.fallback(name, source, r)
    if (rr) { r = rr; out = r.run(source, this.overlay(name), this.budget, gen) }
    const shared = this.shared(name, out.slices)
    if (shared.length && shared.some(k => k in this.project && JSON.stringify(out.state[k]) !== JSON.stringify(this.project[k])))
      out = r.run(source, this.overlay(name, out.slices), this.budget, gen)       // first run: now with the shared values
    if (out.pending?.length) this.enqueue({ kind: 'tiles', name, ids: out.pending, gen })
    this.runinfo.set(name, pick(out, ['body', 'reads', 'binds', 'slices', 'keys', 'effects', 'ids', 'selectors', 'producers']) as RunInfo)
    return this.result(name, out)
  }

  /** A dispatch makes newer work (bump): tiles of the last run still being worked out are worked out under it. */
  private resume(name: string) {
    const r = this.runner(name)
    if (r.last === null) return
    const stuck = Object.entries(r.tiles || {}).filter(([t, x]) => ['loading', 'stale'].includes(x.status) && t in r.info).map(([t]) => t)
    const queued = this.jobs.find(j => j.name === name && j.kind === 'tiles' && j.gen === r.gen) as Extract<Job, { kind: 'tiles' }> | undefined
    const ids = [...new Set([...stuck, ...(queued?.ids ?? [])])].sort()
    if (ids.length) this.enqueue({ kind: 'tiles', name, ids, gen: r.gen })
  }

  /** What the last run of this script read and declared; runs it if the script (not its state) changed. */
  private async runInfo(name: string, source: string): Promise<RunInfo> {
    let info = this.runinfo.get(name)
    if (!info || info.body !== body(source)) {
      await this.runNow(name, true)
      info = this.runinfo.get(name)!
    }
    return info
  }

  stateNow(name: string): State {
    const source = this.workspaces.read(name)
    const info = this.runinfo.get(name)
    const [saved] = readState(source)
    const state = tools().store('withInitial', { ...saved, ...this.overlay(name) }, info?.slices || {})
    if (info?.ids) state.layout = normalize(state.layout, info.ids, state.closed || [])
    return state
  }

  /** POST /ws/<name>/eval: run a snippet against the workspace, after its script (server.py: the eval branch).
   *  The answer is Runner.eval's, unchanged: what the code gave back, its logs, what it changed, and its evidence. */
  async eval(name: string, code: string): Promise<Record<string, any>> {
    await this.ready
    const out = this.runner(name).eval(this.workspaces.read(name), code, this.overlay(name))
    this.event('eval', { name, by: 'person' })
    return out
  }

  async create(name: string, preset?: string | null, source?: string | null) {
    await this.ready
    const made = this.workspaces.create(name, source, preset)
    this.event('workspaces', { name: made })
    return { name: made }
  }

  // --- actions --------------------------------------------------------------------------------------------------
  async dispatch(name: string, actions: Action | Action[], by = 'person', client?: string, why?: string) {
    await this.ready
    if (actions && !Array.isArray(actions)) actions = [actions]
    if (!Array.isArray(actions) || !actions.length || !actions.every(a => a && typeof a === 'object' && typeof a.type === 'string'))
      throw new BinqError('dispatch() takes an action or a list of them: { type: "nav/goto", fn: "main" }')
    for (const a of actions) if (a.type === 'feeds/stop') this.stops.add(`${name}\n${a.name}`)
    const runner = this.runner(name)
    runner.bump()                                                               // newer work: older work stops
    let source = this.workspaces.read(name)
    const info = await this.runInfo(name, source)
    const before = this.stateNow(name)
    let state = before
    const done: Action[] = []
    for (const a of actions) {
      const todo = info.effects.includes(a.type) ? this.runner(name).effect(source, state, a) : [a]
      for (const a2 of todo) {
        const { meta, ...plain } = a2
        state = tools().store('reduce', state, plain, info.slices, { ids: info.ids })
        done.push(a2)
      }
    }
    state.layout = normalize(state.layout, info.ids, state.closed || [])
    const changed: string[] = tools().store('diff', before, state)
    if (!changed.length) {
      this.resume(name)
      return { state, changed: [], rerun: false, reason: [], seq: this.seq, rev: this.revs[name] ?? 0, history: this.log(name).counts() }
    }
    source = this.saveState(name, source, state, info)
    why = why || done.map(a => a.meta?.why).find(Boolean)
    if (BACKGROUND.includes(by)) {                // a stream, a status: kept short in the log, and not undone
      this.log(name).record('event', by, {
        actions: done.map(a => ({ type: a.type, ...(Array.isArray(a.items) ? { items: (a.items as unknown[]).length } : pick(a, ['name', 'status', 'path'].filter(k => k in a))) })),
        changed,
      })
    } else {
      this.log(name).record('do', by, { actions: done, before, after: state, changed, why: why ?? null })
    }
    const out = await this.afterChange(name, source, state, changed, info, by, client)
    for (const a of done) {                       // what actions start on the server
      if (a.type === 'feeds/start' && info.producers.includes(a.name as string)) {
        this.stops.delete(`${name}\n${a.name}`)
        this.enqueue({ kind: 'produce', name, feed: a.name as string })
      }
    }
    const shared = changed.filter(c => this.shared(name).includes(c.split('.')[0]))
    if (shared.length) this.propagate(name, shared, by)
    return wire(out)
  }

  async undo(name: string, redo = false, by = 'person', client?: string) {
    await this.ready
    const hist = this.log(name)
    const stack = redo ? hist.redo : hist.undo
    if (!stack.length) throw new BinqError(redo ? 'Nothing to redo' : 'Nothing to undo')
    const line = hist.lines[stack[stack.length - 1]]
    const target = patch(this.stateNow(name), redo ? line.after : line.before, line.changed || [])
    return this.setState(name, target, by, client, [redo ? 'redo' : 'undo', { of: line.n }])
  }

  async restore(name: string, n: number, by = 'person', client?: string) {
    await this.ready
    const line = this.log(name).lines[n]
    if (!line || line.after === undefined) throw new BinqError(`There is no step ${n} to go back to`)
    return this.setState(name, line.after, by, client, ['do', { actions: [{ type: 'history/restore', n }] }])
  }

  private async setState(name: string, target: State, by: string, client: string | undefined, record: ['do' | 'undo' | 'redo', any]) {
    this.runner(name).bump()
    let source = this.workspaces.read(name)
    const info = await this.runInfo(name, source)
    const before = this.stateNow(name)
    const state = tools().store('withInitial', { ...target }, info.slices)
    state.layout = normalize(state.layout, info.ids, state.closed || [])
    const changed: string[] = tools().store('diff', before, state)
    source = this.saveState(name, source, state, info)
    const [kind, extra] = record
    if (kind === 'do') this.log(name).record('do', by, { before, after: state, changed, ...extra })
    else this.log(name).record(kind, by, { changed, ...extra })
    const out = await this.afterChange(name, source, state, changed, info, by, client)
    const shared = changed.filter(c => this.shared(name).includes(c.split('.')[0]))
    if (shared.length) this.propagate(name, shared, by)
    return wire(out)
  }

  /** The state goes back into the script (.state({...})); slices with persist: false stay in memory. */
  private saveState(name: string, source: string, state: State, info: RunInfo): string {
    const kept = tools().store('persistable', state, info.slices)
    for (const k of this.shared(name, info.slices)) {           // the project's, not this script's
      if (k in state) this.project[k] = state[k]
      delete kept.kept[k]; delete kept.memory[k]
    }
    this.memory[name] = kept.memory
    const nu = writeState(source, kept.kept)
    if (nu !== source) this.workspaces.write(name, nu)
    return nu
  }

  /** What a change costs: the script runs again (it read what changed), builders run again, or nothing. */
  private async afterChange(name: string, source: string, state: State, changed: string[], info: RunInfo, by: string, client?: string) {
    const rev = this.revs[name] = (this.revs[name] ?? 0) + 1
    const touched: string[] = tools().store('touches', changed, info.reads)
    let r = this.runner(name)
    const out: any = { state, changed, rerun: false, reason: touched, rev, history: this.log(name).counts(), gen: r.gen }
    if (touched.length) {
      out.rerun = 'script'
      out.bench = await this.runNow(name, true)
      r = this.runner(name)
    } else {
      if (r.last !== null) r.last = { ...r.last, script: source, state }
      const readers = Object.entries(r.info || {}).filter(([, inf]) => inf.builder && tools().store('touches', changed, [...inf.reads].sort()).length).map(([t]) => t)
      if (readers.length && r.last !== null) {
        out.rerun = 'tiles'
        out.reason = [...new Set(readers.flatMap(t => tools().store('touches', changed, [...r.info[t].reads].sort()) as string[]))].sort()
        out.rebuilt = readers
        if (!r.canRefresh(source, state)) {
          this.enqueue({ kind: 'refresh', name, state, changed, gen: r.bump() })
        } else {
          const res = r.refresh(state, changed, this.budget, r.gen)
          out.tiles = res.tiles
          if (res.pending.length) this.enqueue({ kind: 'tiles', name, ids: res.pending, gen: r.gen })
        }
      }
      this.resume(name)
    }
    out.gen = r.gen
    if (r.last?.replay && out.rerun) out.replay = 'recorded tiles: not computed again'
    const lines = this.log(name).lines
    out.seq = this.event('state', { name, by, client, changed, rerun: out.rerun, state, rev, tiles: out.tiles || {}, gen: r.gen,
      why: lines.length ? lines[lines.length - 1].why ?? null : null })
    return out
  }

  /** Shared slices changed in one bench: every other bench that declares them sees it. */
  private propagate(name: string, changed: string[], by: string) {
    for (const [other, inf] of this.runinfo) {
      if (other === name) continue
      const mine = changed.filter(c => this.shared(other, inf.slices).includes(c.split('.')[0]))
      if (!mine.length) continue
      const state = this.stateNow(other)
      const rev = this.revs[other] = (this.revs[other] ?? 0) + 1
      const r = this.runner(other)
      let rerun: false | 'script' | 'tiles' = false
      if (r.last !== null) r.last = { ...r.last, state }
      if (tools().store('touches', mine, inf.reads).length) {
        r.last = null; rerun = 'script'
      } else if (Object.values(r.info || {}).some(i => i.builder && tools().store('touches', mine, [...i.reads].sort()).length)) {
        rerun = 'tiles'
        this.enqueue({ kind: 'refresh', name: other, state, changed: mine, gen: r.bump() })
      }
      this.event('state', { name: other, by: `${by} in ${name}`, client: null, changed: mine, rerun, state, rev, tiles: {} })
    }
  }

  // --- streams: a producer emits into a feed ----------------------------------------------------------------------
  emit(name: string, feed: string, items: unknown[]) {
    if (this.stops.has(`${name}\n${feed}`)) throw new BinqError(`The feed ${feed} was stopped`)
    throw new BinqError('Producers arrive with the job queue in a later phase (they emit while the bench answers requests).')
  }

  private runProducer(_name: string, _feed: string) { /* later phase: needs an async host */ }

  // --- workspace.* from eval(): later phases -------------------------------------------------------------------------
  ws(_name: string, r: any, _host: BenchHost): unknown { throw new BinqError(`workspace.${r.what ?? r.op ?? ''} arrives in a later phase`) }
  wss(r: any, _host: BenchHost): unknown { throw new BinqError(`workspace.${r.what ?? r.op ?? ''} arrives in a later phase`) }

  readLib(path: string): string | null {
    const prefix = `${STATE}/workspaces/`
    return path.startsWith(prefix) ? this.workspaces.libs.get(path.slice(prefix.length).replace(/^lib\//, '')) ?? null : null
  }

  // --- reading ------------------------------------------------------------------------------------------------------
  private async lastRun(name: string): Promise<any> {
    await this.ready
    return this.runner(name).last ?? (await this.runNow(name))
  }

  async history(name: string, limit = 50) {
    await this.ready
    const h = this.log(name)
    return { history: h.list(limit), ...h.counts() }
  }

  async blame(name: string) { await this.ready; return blame(this.log(name)) }

  async state(name: string) {
    await this.ready
    return { state: this.stateNow(name), seq: this.seq, history: this.log(name).counts() }
  }

  async docs(name: string) { return benchDocs(await this.lastRun(name)) }

  async query(name: string, tid: string, q: any) {
    const last = await this.lastRun(name)
    const t: Tile | undefined = last.tiles?.[tid]
    if (!t) throw new BinqError(`No tile '${tid}'`, 'Tiles: ' + Object.keys(last.tiles || {}).join(', '), 404)
    if (t.value === null || t.value === undefined) throw new BinqError(`Tile '${tid}' has no value yet.`)
    q = { ...(q || {}) }
    const count = q.count
    if (count !== undefined && count !== null && (!Number.isInteger(count) || count < 0 || count > 5000)) throw new BinqError('count is 0 to 5000 items.')
    if (q.window && !('opts' in q)) q.opts = Object.fromEntries(Object.entries(t.opts || {}).filter(([k]) => ['start', 'end', 'size', 'label', 'lane'].includes(k)))
    const path = String(q.path ?? '')
    delete q.path
    return tools().shapes('serve', [path, q], { key: `${name}/${tid}/${t.hash}`, value: t.value })
  }

  async refresh(name: string, ids: string[]) {
    await this.ready
    const r = this.runner(name)
    if (r.last === null) await this.runNow(name)
    const live = this.runner(name)
    ids = ids.filter(i => i in live.info)
    if (!ids.length) ids = Object.keys(live.info)
    const gen = live.bump()
    for (const tid of ids) if (tid in live.tiles) live.tiles[tid] = { ...live.tiles[tid], status: 'stale' }
    this.enqueue({ kind: 'tiles', name, ids, gen })
    return { refreshing: ids, gen }
  }

  async prefetch(name: string, actions: Action[]) {
    await this.ready
    const r = this.runner(name)
    const info = this.runinfo.get(name)
    if (r.last === null || !info) return { prefetch: false, why: 'the bench has not run' }
    const before = this.stateNow(name)
    let state = before
    try {
      for (const a of actions) state = tools().store('reduce', state, a, info.slices, { ids: info.ids })
    } catch (e) {
      if (e instanceof BinqError) return { prefetch: false, why: e.message }
      throw e
    }
    const changed: string[] = tools().store('diff', before, state)
    if (!changed.length) return { prefetch: false, why: 'nothing would change' }
    if (tools().store('touches', changed, info.reads).length)
      return { prefetch: false, why: 'the script itself reads it: write the tiles as builders (s => tile) to prefetch' }
    this.enqueue({ kind: 'prefetch', name, state, changed, gen: r.gen })
    return { prefetch: true, changed }
  }

  /** PUT /ws/<name>/script: the source as written by the person (the bench runs again). */
  async writeScript(name: string, source: string) {
    await this.ready
    this.workspaces.read(name)
    this.workspaces.write(name, source)
    this.log(name).record('script', 'person', { op: 'write' })
    this.event('script', { name, by: 'person' })
    return { ...(await this.run(name, true)), seq: this.seq }
  }
}

/** server.py: bench_docs. Every word of the bench with its doc, and what refers to what. */
export function benchDocs(last: any) {
  const docs = last.docs || {}
  const d = (what: string, key: string) => (docs[what] || {})[key] || {}
  const tiles: Record<string, any> = last.tiles || {}
  const keys: Record<string, any[]> = last.keys || {}
  const touches = (path: string, reads: Iterable<string>) => [...reads].some(r => r === path || r.startsWith(path + '.') || path.startsWith(r + '.'))
  const readers = (path: string) => {
    const out: string[] = []
    for (const [tid, t] of Object.entries(tiles)) {
      const reads = new Set<string>(t.reads || [])
      if (t.bound) reads.add(t.bound)
      const sync = (t.opts || {}).sync
      if (sync) reads.add(sync === true ? 'nav' : sync)
      if (touches(path, reads)) out.push(`Tiles.${tid}`)
    }
    if (touches(path, last.reads || [])) out.push('Tiles.(the script)')
    return out
  }
  const keyOf = (typ: string) => Object.entries(keys).filter(([, acts]) => acts.some(a => a?.type === typ)).map(([k]) => k)
  const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort()
  const types: any[] = []
  const b = d('bench', last.title)
  types.push({ name: 'Tiles', kind: 'bench', summary: b.summary || `The tiles of ${last.title}.`, details: b.details ?? null, size: 'varies', fields:
    Object.entries(tiles).map(([tid, t]) => {
      const doc = (t.opts || {}).doc
      const reads = [...(t.reads || []), ...(t.bound ? [t.bound] : [])] as string[]
      return { name: tid, anchor: `Tiles.${tid}`, type: `ui.${t.kind}`, offset: null, size: 'varies',
        summary: doc && typeof doc === 'object' && !Array.isArray(doc) ? doc.summary ?? null : doc ?? null,
        readsTo: sorted(reads.map(r => !r.startsWith('derived.') && !r.startsWith('tiles.') ? r.split('.')[0] : r.split('.').slice(0, 2).join('.'))),
        details: t.builder ? 'built alone when what it reads changes' : t.bound ? 'drawn by the page from the state' : 'built by the script' }
    }) })
  const slices: Record<string, any> = { ...(last.slices || {}) }
  if (!('nav' in slices)) slices.nav = { cursor: true }
  for (const [k, v] of Object.entries<any>(slices)) {
    const kind = v.cursor ? 'cursor' : v.feed ? 'feed' : 'slice'
    const reducers = kind === 'cursor' ? ['goto', 'back', 'forward'] : kind === 'feed' ? ['push', 'clear'] : Object.keys(v.reducers || {}).sort()
    types.push({ name: k, kind, summary: d('slice', k).summary || `A ${kind} of the bench.`, details: d('slice', k).details ?? null,
      size: 'varies', usedBy: readers(k), spec: v.scope === 'project' ? 'shared by every bench of the project' : null,
      fields: reducers.map(r => ({ name: `${k}/${r}`, anchor: `${k}.${k}/${r}`, type: 'action', offset: null, size: 'varies',
        summary: d('action', `${k}/${r}`).summary || (d('effect', `${k}/${r}`).summary && `effect: ${d('effect', `${k}/${r}`).summary}`) || null,
        keysTo: keyOf(`${k}/${r}`) })) })
  }
  for (const x of last.selectors || []) {
    types.push({ name: `derived.${x.name}`, kind: 'selector', summary: d('selector', x.name).summary || 'A selector: worked out from the state, in the page and on the server.',
      size: 'varies', usedBy: readers(`derived.${x.name}`), fields: [] })
  }
  if (Object.keys(keys).length) {
    types.push({ name: 'Keys', kind: 'keys', summary: 'Keyboard shortcuts of this bench.', size: 'varies', fields:
      Object.entries(keys).map(([combo, acts]) => ({ name: combo, anchor: `Keys.${combo}`, type: 'key', offset: null, size: 'varies',
        summary: d('key', combo).summary ?? null, readsTo: sorted(acts.map(a => String(a?.type ?? '').split('/')[0])) })) })
  }
  const params: any[] = last.params || []
  if (params.length) {
    types.push({ name: 'Parameters', kind: 'params', summary: 'Controls the script reads.', size: 'varies', fields: params.map(p => ({
      name: p.name, anchor: `Parameters.${p.name}`, type: p.kind ?? null, offset: null, size: 'varies',
      summary: p.doc && typeof p.doc === 'object' ? p.doc.summary ?? null : p.doc ?? null, units: null,
      values: (p.choices || []).length ? p.choices.map((c: unknown) => ({ name: String(c), value: c })) : null, readBy: readers(`params.${p.name}`) })) })
  }
  for (const kind of ['effect', 'producer']) {
    for (const [k, v] of Object.entries<any>(docs[kind] || {})) {
      if (kind === 'effect' && types.some(t => t.name === k.split('/')[0])) continue
      types.push({ name: `${kind}: ${k}`, kind, summary: v?.summary ?? null, size: 'varies', fields: [] })
    }
  }
  return { root: last.title, types, refs: [], index: types.map(t => ({ term: t.name, anchor: t.name, kind: t.kind })) }
}
