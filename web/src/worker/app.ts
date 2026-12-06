// The bench app in the worker: a port of server.py App. Scripts run in QuickJS (runner.ts); a bench whose tiles
// need engine ops that are not ported yet is replayed from its recording (golden/ws/<name>.json) instead, with
// everything after a run still real: state, reducers, history, undo, blame, paged queries.
import { History, blame, patch } from './history'
import { wire } from './wire'
import { BinqError, type BenchEvent } from './protocol'
import { dumps } from './pyjson'
import { Runner, type Tile } from './runner'
import { NAME as NAME_OK, Workspaces, presets } from './workspaces'
import { MemoryDisk, type Disk } from './disk'
import { REPLAY_HINT } from './engine'
import { Agent } from './agent'
import { LocalRunner, xhrTransport, type Transport } from './local'
import { addTile, body, normalize, readState, removeTile, tools, writeState } from './tools'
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
/** App.mutate's state ops: each one is an action (server.py: mutate's `simple`). */
const SIMPLE: Record<string, (r: any) => Action> = {
  select: r => ({ type: 'selection/set', id: r.id, value: r.value }),
  setParam: r => ({ type: 'params/set', name: r.name, value: r.value }),
  setLayout: r => ({ type: 'layout/set', layout: r.layout }),
  dock: r => ({ type: 'layout/dock', id: r.id, where: r.where, target: r.target ?? null }),
  close: r => ({ type: 'layout/close', id: r.id }),
  openTile: r => ({ type: 'layout/open', id: r.id }),
}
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
  /** where workspaces, their history and the project's slices are kept (REWB-003); none: in memory only */
  disk?: () => Promise<Disk>
  /** how long a producer may run (it holds the worker): PRODUCER_SECONDS */
  producerSeconds?: number
  /** run fn when the requests before it are done, and hold later ones until it is (the worker's chain): the agent's
   *  evals change workspaces, so they take their turn with the page's requests (REWB-006) */
  serial?: <T>(fn: () => Promise<T>) => Promise<T>
  /** how the worker reaches the local runner (REWB-007): synchronous XHR in the browser, something else in tests */
  transport?: Transport
}

/** A producer holds the worker while it runs (nothing is answered meanwhile), so it gets this long (REWB-005). */
export const PRODUCER_SECONDS = 20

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
  /** the host a workspace.run() from a snippet ran in, for the snippet's own host to take over (do_ws 'run') */
  private nestedHost: BenchHost | null = null
  private goldens = new Map<string, Golden | null>()
  private scheduled = false
  /** where what outlives a reload is kept (REWB-003) */
  disk: Disk = new MemoryDisk('No storage was given to this bench.')
  /** the paired local runner (REWB-007), or null: debug() and the other process work need it */
  local: LocalRunner | null = null

  /** POST runner/config (the port's): pair with a runner at url with its token, or forget it (url null). */
  async configureRunner(o: { url?: string | null; token?: string | null }) {
    await this.ready
    if (!o.url) { this.local = null; return this.runnerInfo() }
    if (!o.token) throw new BinqError('Pairing needs the token the runner printed')
    const local = new LocalRunner(String(o.url), String(o.token), this.opts.transport ?? xhrTransport())
    local.connect()                                     // throws with the runner's own message (a wrong token, …)
    this.local = local
    this.event('runner', { what: 'paired' })
    return this.runnerInfo()
  }

  runnerInfo() {
    const l = this.local
    return l ? { paired: true, url: l.url, ...l.hello } : { paired: false }
  }

  /** the bench's agent (REWB-006) */
  agent: Agent = new Agent({
    context: name => this.serial(() => this.context(name)),      // may run the script: it waits its turn too
    workspaceNames: () => this.workspaces.list().map(w => w.name),
    evalIn: (name, code) => this.serial(() => this.agentEval(name, code)),
    evalNow: (name, code) => this.agentEval(name, code),
    event: (type, data) => this.event(type, data),
  })
  /** history lines kept from before this start, by workspace, parsed when the workspace's history is first used */
  private storedHistory = new Map<string, string>()
  ready: Promise<void>

  constructor(public opts: AppOptions = {}) {
    this.budget = opts.budget === undefined ? 1.0 : opts.budget
    this.ready = (async () => {
      await loadQuickJS()
      if (opts.wasm) await loadRewb(opts.wasm)
      await opts.mount?.(this.vfs)
      if (opts.disk) this.disk = await opts.disk()
      await this.loadDisk()
      this.workspaces.seed()
    })()
  }

  // --- what outlives a reload (REWB-003; the original's state folder: workspaces/, .history/, .project.json) ---
  /** Take what the disk keeps, then have every workspace write go to it. Seeding comes after, so a first start
   *  writes the presets to the disk, as `ninq ui --seed all` writes them to the state folder. */
  private async loadDisk() {
    const stored = await this.disk.load()
    for (const [path, f] of stored) {
      const m = /^workspaces\/([^/]+)\.js$/.exec(path)
      if (m && NAME_OK.test(m[1])) this.workspaces.files.set(m[1], { source: f.text, modified: f.mtime })
      const h = /^workspaces\/\.history\/([^/]+)\.jsonl$/.exec(path)
      if (h) this.storedHistory.set(h[1], f.text)
    }
    const project = stored.get('workspaces/.project.json')
    if (project) try { this.project = JSON.parse(project.text) ?? {} } catch { /* as server.py: start without it */ }
    this.workspaces.persist = (name, source) => { if (source !== null) this.disk.write(`workspaces/${name}.js`, source) }
  }

  /** Start over (the New dialog): the disk is cleared; the page reloads, and the next start seeds the presets. */
  async resetStorage() {
    await this.ready
    await this.disk.clear()
    return { cleared: true }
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
      agent: this.agent.describe(),
      runner: this.runnerInfo(),
      storage: { kind: this.disk.kind, ...(this.disk.why ? { why: this.disk.why } : {}) },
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
    if (!h) {
      this.workspaces.read(name)
      h = new History(this.storedHistory.get(name), line => this.disk.append(`workspaces/.history/${name}.jsonl`, JSON.stringify(line) + '\n'))
      this.storedHistory.delete(name)
      this.histories.set(name, h)
    }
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

  /** Run this script on a runner, with the recording standing in when an engine op is missing (as runNow's fallback
   *  does). Synchronous: a snippet calls it through the door, so the recording must already be loaded (App.eval). */
  private runOn(r: Runner, name: string, budget: number | null): { out: any; runner: Runner; replay: boolean } {
    const source = this.workspaces.read(name)
    let out = r.run(source, this.overlay(name), budget, null)
    const missing = new Set([...r.missing, ...(r.host?.engine.missing ?? [])])
    const g = this.goldens.get(name)
    let runner = r, replay = false
    if (missing.size && g?.full && body(g.full.script) === body(source)) {
      r.dispose()
      runner = new ReplayRunner(this, name, g.full, [...missing].sort())
      out = runner.run(source, this.overlay(name))
      this.replays.set(name, [...missing].sort())
      replay = true
    }
    this.runinfo.set(name, pick(out, ['body', 'reads', 'binds', 'slices', 'keys', 'effects', 'ids', 'selectors', 'producers']) as RunInfo)
    return { out: this.result(name, out), runner, replay }
  }

  /** server.py: `App.run(nested=True)`: a Runner of its own, and the bench's own runner is left alone. */
  private runFresh(name: string): { out: any; runner: Runner; replay: boolean } { return this.runOn(new Runner(this, name), name, null) }

  private runNested(name: string): any { return this.runFresh(name).out }

  /** server.py: `info()`'s `run(name, force=True, nested=False)`: the bench's own runner, bumped. */
  private runMainNow(name: string): any {
    const main = this.runner(name)
    const gen = main.bump()
    const made = this.runOn(main, name, this.budget)
    if (made.replay) this.runners.set(name, made.runner)
    made.out.gen = gen
    if (made.out.pending?.length) this.enqueue({ kind: 'tiles', name, ids: made.out.pending, gen })
    return made.out
  }

  /** workspace.run(): server.py's `App.run(name, force=True)`, which runs the bench's own runner (bumped). The snippet
   *  is running in that runner's host, and a QuickJS context cannot be re-entered: so the run happens in a Runner of
   *  its own, and what it leaves behind — its tiles, what it read, its last run, its generation — is handed over.
   *  What that run emptied in the original is the eval's own host (bench.py Runner.reset): its host takes the run's
   *  answer fields over, or, for a bench answered from its recording (no host of its own), the recording's evidence. */
  private runForEval(name: string, host: BenchHost): any {
    const main = this.runner(name)
    main.bump()
    const made = this.runFresh(name)
    made.out.gen = main.gen                     // this run is the bench's own runner's, generation and all
    main.info = made.runner.info
    main.tiles = made.runner.tiles
    main.last = made.out
    if (made.runner.host) this.nestedHost = made.runner.host
    else {
      const tiles = Object.values<any>(made.out.tiles || {})
      host.logs = []; host.changed = []
      host.evidence = tiles.filter(t => t.evidence).map(t => ({
        basis: t.evidence.basis, assumptions: t.evidence.assumes ?? {}, files: {}, unchecked: {}, volatile: !!t.evidence.volatile,
      })) as any
    }
    return made.out
  }

  /** What the last run of this script left (server.py: `self.runner(name).last or self.run(name, nested=True)`). */
  private lastFor(name: string): any { return this.runner(name).last ?? this.runNested(name) }

  /** What the last run of this script read and declared (server.py: info), from a snippet: a fresh Runner. */
  private infoFor(name: string, source: string, nested: boolean): RunInfo {
    const info = this.runinfo.get(name)
    if (info && info.body === body(source)) return info
    if (nested) this.runNested(name)
    else this.runMainNow(name)
    return this.runinfo.get(name)!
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
    await this.golden(name)                  // workspace.tiles()/run() may answer from it, and they cannot wait
    const out = this.runner(name).eval(this.workspaces.read(name), code, this.overlay(name))
    this.event('eval', { name, by: 'person' })
    return out
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> { return this.opts.serial ? this.opts.serial(fn) : fn() }

  /** server.py: App.context. The workspace as the agent's prompt shows it; the port adds the ops it is replayed for. */
  async context(name: string): Promise<Record<string, any>> {
    await this.ready
    let last: any
    try { last = await this.runNow(name) } catch (e) { if (e instanceof BinqError) return { name, problem: e.message }; throw e }
    return {
      name, title: last.title, script: last.script, problem: last.problem ?? null,
      tiles: Object.fromEntries(Object.entries<any>(last.tiles || {}).map(([k, t]) => [k, { kind: t.kind, error: t.error ?? null, preview: preview(t.value) }])),
      selection: last.state?.selection || {}, nav: { fn: last.state?.nav?.fn, address: last.state?.nav?.address },
      params: last.params, slices: Object.keys(last.slices || {}), replayed: this.replays.get(name) ?? [],
    }
  }

  /** agent.py: run_eval's App half. The agent's code runs as POST eval does, and says what it changed. */
  async agentEval(name: string, code: string): Promise<Record<string, any>> {
    await this.ready
    await this.golden(name)
    try {
      return this.runner(name).eval(this.workspaces.read(name), code, this.overlay(name))
    } catch (e) {
      if (e instanceof BinqError) return { error: e.message + (e.hint ? `\n${e.hint}` : '') }
      throw e
    }
  }

  async create(name: string, preset?: string | null, source?: string | null) {
    await this.ready
    return { name: this.createNow(name, preset, source) }
  }

  private createNow(name: string, preset?: string | null, source?: string | null) {
    const made = this.workspaces.create(name, source, preset)
    this.event('workspaces', { name: made })
    return made
  }

  // --- actions --------------------------------------------------------------------------------------------------
  // Every change has one body. The public methods await `ready` and the info first (an HTTP request), and the
  // do_ws handlers call the same bodies as they are: `do_ws` arrives through the QuickJS door while a snippet runs,
  // so it must answer with a value, not a promise (design note: "the door is synchronous").
  async dispatch(name: string, actions: Action | Action[], by = 'person', client?: string, why?: string) {
    await this.ready
    await this.runInfo(name, this.workspaces.read(name))
    return wire(await this.finishChange(name, this.dispatchNow(name, actions, by, client, why, false)))
  }

  private dispatchNow(name: string, actions: Action | Action[], by: string, client: string | undefined, why: string | undefined, nested: boolean): any {
    if (actions && !Array.isArray(actions)) actions = [actions]
    if (!Array.isArray(actions) || !actions.length || !actions.every(a => a && typeof a === 'object' && typeof a.type === 'string'))
      throw new BinqError('dispatch() takes an action or a list of them: { type: "nav/goto", fn: "main" }')
    for (const a of actions) if (a.type === 'feeds/stop') this.stops.add(`${name}\n${a.name}`)
    const runner = this.runner(name)
    if (!nested) runner.bump()                                                  // newer work: older work stops
    let source = this.workspaces.read(name)
    const info = this.infoFor(name, source, nested)
    const before = this.stateNow(name)
    let state = before
    const done: Action[] = []
    for (const a of actions) {
      const todo = info.effects.includes(a.type) ? (nested ? new Runner(this, name) : runner).effect(source, state, a) : [a]
      for (const a2 of todo) {
        const { meta, ...plain } = a2
        state = tools().store('reduce', state, plain, info.slices, { ids: info.ids })
        done.push(a2)
      }
    }
    state.layout = normalize(state.layout, info.ids, state.closed || [])
    const changed: string[] = tools().store('diff', before, state)
    if (!changed.length) {
      if (!nested) this.resume(name)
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
    const out = this.changeCost(name, source, state, changed, info, by, client, nested)
    for (const a of done) {                       // what actions start on the server
      if (a.type === 'feeds/start' && info.producers.includes(a.name as string)) {
        this.stops.delete(`${name}\n${a.name}`)
        this.enqueue({ kind: 'produce', name, feed: a.name as string })
      }
    }
    const shared = changed.filter(c => this.shared(name).includes(c.split('.')[0]))
    if (shared.length) this.propagate(name, shared, by)
    return out
  }

  async undo(name: string, redo = false, by = 'person', client?: string) {
    await this.ready
    await this.runInfo(name, this.workspaces.read(name))
    return wire(await this.finishChange(name, this.undoNow(name, redo, by, client, false)))
  }

  private undoNow(name: string, redo: boolean, by: string, client: string | undefined, nested: boolean): any {
    const hist = this.log(name)
    const stack = redo ? hist.redo : hist.undo
    if (!stack.length) throw new BinqError(redo ? 'Nothing to redo' : 'Nothing to undo')
    const line = hist.lines[stack[stack.length - 1]]
    const target = patch(this.stateNow(name), redo ? line.after : line.before, line.changed || [])
    return this.setStateNow(name, target, by, client, [redo ? 'redo' : 'undo', { of: line.n }], nested)
  }

  async restore(name: string, n: number, by = 'person', client?: string) {
    await this.ready
    await this.runInfo(name, this.workspaces.read(name))
    return wire(await this.finishChange(name, this.restoreNow(name, n, by, client, false)))
  }

  private restoreNow(name: string, n: number, by: string, client: string | undefined, nested: boolean): any {
    const line = this.log(name).lines[n]
    if (!line || line.after === undefined) throw new BinqError(`There is no step ${n} to go back to`)
    return this.setStateNow(name, line.after, by, client, ['do', { actions: [{ type: 'history/restore', n }] }], nested)
  }

  private setStateNow(name: string, target: State, by: string, client: string | undefined, record: ['do' | 'undo' | 'redo', any], nested: boolean): any {
    const runner = this.runner(name)
    if (!nested) runner.bump()
    let source = this.workspaces.read(name)
    const info = this.infoFor(name, source, nested)
    const before = this.stateNow(name)
    const state = tools().store('withInitial', { ...target }, info.slices)
    state.layout = normalize(state.layout, info.ids, state.closed || [])
    const changed: string[] = tools().store('diff', before, state)
    source = this.saveState(name, source, state, info)
    const [kind, extra] = record
    if (kind === 'do') this.log(name).record('do', by, { before, after: state, changed, ...extra })
    else this.log(name).record(kind, by, { changed, ...extra })
    const out = this.changeCost(name, source, state, changed, info, by, client, nested)
    const shared = changed.filter(c => this.shared(name).includes(c.split('.')[0]))
    if (shared.length) this.propagate(name, shared, by)
    return out
  }

  /** The state goes back into the script (.state({...})); slices with persist: false stay in memory. */
  private saveState(name: string, source: string, state: State, info: RunInfo): string {
    const kept = tools().store('persistable', state, info.slices)
    let dirty = false
    for (const k of this.shared(name, info.slices)) {           // the project's, not this script's
      if (k in state && JSON.stringify(this.project[k]) !== JSON.stringify(state[k])) { this.project[k] = state[k]; dirty = true }
      delete kept.kept[k]; delete kept.memory[k]
    }
    if (dirty) this.disk.write('workspaces/.project.json', JSON.stringify(this.project, null, 1))
    this.memory[name] = kept.memory
    const nu = writeState(source, kept.kept)
    if (nu !== source) this.workspaces.write(name, nu)
    return nu
  }

  /** What a change costs: the script runs again (it read what changed), builders run again, or nothing.
   *  server.py: after_change. A nested change (from a snippet) leaves the running benchmark alone: it does not run
   *  the script in the runner the snippet is running in, and it does not bump the generation. */
  private changeCost(name: string, source: string, state: State, changed: string[], info: RunInfo, by: string, client: string | undefined, nested: boolean): any {
    const rev = this.revs[name] = (this.revs[name] ?? 0) + 1
    const touched: string[] = tools().store('touches', changed, info.reads)
    const r = this.runner(name)
    const out: any = { state, changed, rerun: false, reason: touched, rev, history: this.log(name).counts(), by, client }
    if (touched.length) {
      out.rerun = 'script'
      if (nested) r.last = null                                // the page runs it again when it asks
      else {
        out.todo = 'run'                                       // the async face of this change runs it (finishChange)
        return out                                             // and announces it after the run
      }
    } else {
      if (r.last !== null) r.last = { ...r.last, script: source, state }
      const readers = Object.entries(r.info || {}).filter(([, inf]) => inf.builder && tools().store('touches', changed, [...inf.reads].sort()).length).map(([t]) => t)
      if (readers.length && r.last !== null) {
        out.rerun = 'tiles'
        out.reason = [...new Set(readers.flatMap(t => tools().store('touches', changed, [...r.info[t].reads].sort()) as string[]))].sort()
        out.rebuilt = readers
        if (nested || !r.canRefresh(source, state)) {
          this.enqueue({ kind: 'refresh', name, state, changed, gen: nested ? r.gen : r.bump() })
        } else {
          const res = r.refresh(state, changed, this.budget, r.gen)
          out.tiles = res.tiles
          if (res.pending.length) this.enqueue({ kind: 'tiles', name, ids: res.pending, gen: r.gen })
        }
      }
      if (!nested) this.resume(name)
    }
    return this.announce(name, out)
  }

  /** The state event, once the change is done (off the queue when the script runs again). */
  private announce(name: string, out: any): any {
    const r = this.runner(name)
    const { by, client } = out
    delete out.by; delete out.client
    out.gen = r.gen
    if (r.last?.replay && out.rerun) out.replay = 'recorded tiles: not computed again'
    const lines = this.log(name).lines
    out.seq = this.event('state', { name, by, client, changed: out.changed, rerun: out.rerun, state: out.state, rev: out.rev,
      tiles: out.tiles || {}, gen: r.gen, why: lines.length ? lines[lines.length - 1].why ?? null : null })
    return out
  }

  /** The async face: a change whose script has to run again runs it here (server.py: `out['bench'] = run(…, force)`). */
  private async finishChange(name: string, out: any): Promise<any> {
    if (out.todo !== 'run') return out
    delete out.todo
    out.bench = await this.runNow(name, true)
    return this.announce(name, out)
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

  // --- streams: a producer emits into a feed (server.py: emit, run_producer; REWB-005) ------------------------------
  // The producer runs in a job, inside a synchronous QuickJS call, so everything it causes is dispatched nested (no
  // promise can be awaited in the door): the pushes as in the original, and the statuses too (the original dispatches
  // those at the top level). Each state event reaches the page as it happens, so the feed grows on the page while
  // the producer runs; a request the page sends meanwhile waits until it ends.
  emit(name: string, feed: string, items: unknown[]) {
    if (this.stops.has(`${name}\n${feed}`)) throw new BinqError(`The feed ${feed} was stopped`)
    this.dispatchNow(name, [{ type: `${feed}/push`, items }], 'producer', undefined, undefined, true)
    return true
  }

  private runProducer(name: string, feed: string) {
    const key = `${name}\n${feed}`
    const status = (s: string) => this.dispatchNow(name, { type: 'running/set', name: feed, status: s }, 'server', undefined, undefined, true)
    status('running')
    const problem = this.runner(name).produce(this.workspaces.read(name), this.stateNow(name), feed, this.opts.producerSeconds ?? PRODUCER_SECONDS)
    const stopped = this.stops.has(key)
    this.stops.delete(key)
    // a producer is not replayed: an op the browser lacks (debug, for e-stream) is the reason it stopped
    const why = problem?.split('\n')[0].replace(` ${REPLAY_HINT}`, '. A producer cannot be replayed from a recording.')
    status(stopped ? 'stopped' : !problem ? 'done' : 'error: ' + why)
  }

  // --- workspace.* and workspaces.* from eval() -----------------------------------------------------------------
  // bench.py: BenchHost.do_ws. Reached through the QuickJS door while a snippet runs, so everything here is
  // synchronous (see the design note); a change goes through the same bodies the routes use, with nested set.
  ws(name: string, r: any, host: BenchHost): unknown {
    const op = r.op
    if (op === 'name') return name
    if (op === 'script') return this.workspaces.read(name)
    if (op === 'state') return this.stateNow(name)
    if (op === 'layout') return this.stateNow(name).layout ?? null
    if (op === 'history') return this.log(name).list(Number(r.limit || 30))
    if (op === 'blame') return blame(this.log(name), r.paths && r.paths.length ? r.paths : undefined)
    if (op === 'docs') return benchDocs(this.lastFor(name))
    if (op === 'tiles') return this.tileSummaries(name)
    if (op === 'tile') return this.tileValue(name, r.id)
    if (op === 'run') {
      const out = this.runForEval(name, host)
      if (this.nestedHost && this.nestedHost !== host) host.adopt(this.nestedHost)
      this.nestedHost = null
      return { problem: out.problem ?? null,
        errors: Object.fromEntries(Object.entries<any>(out.tiles || {}).filter(([, t]) => t.error).map(([k, t]) => [k, t.error])) }
    }
    let out: any
    if (op === 'dispatch') out = this.dispatchNow(name, r.actions, 'agent', undefined, r.why ?? undefined, true)
    else if (op === 'restore') out = this.restoreNow(name, Number(r.n), 'agent', undefined, true)
    else if (op === 'refresh') out = this.refreshNow(name, r.ids || [], true)
    else if (op === 'undo' || op === 'redo') out = this.undoNow(name, op === 'redo', 'agent', undefined, true)
    else out = this.mutateNow(name, r, 'agent', true)
    host.changed.push(['script', name])
    if (out && out.state && typeof out.state === 'object') {           // what the snippet reads next is the new state
      host.uiState = { ...out.state }
      host.params = { ...(out.state.params || {}) }
      host.uiSelection = { ...(out.state.selection || {}) }
    }
    if (out && 'state' in out) {
      const keep = ['changed', 'rerun', 'reason', 'seq', 'history', 'op']
      out = Object.fromEntries(Object.keys(out).filter(k => keep.includes(k)).map(k => [k, out[k]]))
    }
    return out
  }

  /** bench.py: BenchHost.do_wss. */
  wss(r: any, host: BenchHost): unknown {
    const op = r.op
    if (op === 'list') return this.workspaces.list()
    if (op === 'presets') return presets()
    if (op === 'create') {
      const made = this.createNow(r.name, r.preset ?? null, r.source ?? null)
      const open = r.open ?? true
      if (open) this.event('open', { name: made, by: 'agent' })
      host.changed.push(['create', made])
      return { created: made, opened: !!open }
    }
    if (op === 'open') {
      this.workspaces.read(r.name)
      this.event('open', { name: r.name, by: 'agent' })
      host.changed.push(['open', r.name])
      return { opened: r.name }
    }
    throw new BinqError(`workspaces.${op}() is not known`)
  }

  // --- one change from workspace.* or the old /state API ----------------------------------------------------------
  /** server.py: App.mutate. State changes go through dispatch; the rest edit the script. */
  async mutate(name: string, r: any, actor = 'person') {
    await this.ready
    // a state op becomes a dispatch, which reads what the script reads; a script op does not parse the old script
    if (r.op in SIMPLE) await this.runInfo(name, this.workspaces.read(name))
    return wire(await this.finishChange(name, this.mutateNow(name, r, actor, false)))
  }

  private mutateNow(name: string, r: any, actor: string, nested: boolean): Record<string, any> {
    const op = r.op
    if (op in SIMPLE) return { op, ...this.dispatchNow(name, [SIMPLE[op](r)], actor, undefined, undefined, nested) }
    const was = this.workspaces.read(name)
    let source: string
    if (op === 'write') {
      const problem = tools().check(r.source)
      if (problem && !r.force) throw new BinqError('The new script does not parse: ' + problem, 'Fix it, or write it with { force: true }')
      source = r.source
    } else if (op === 'edit') {
      const count = was.split(r.old).length - 1
      if (count !== 1) throw new BinqError(`workspace.edit(): the text to replace is in the script ${count} times, not once`, 'Give more of the text around it')
      source = was.replace(r.old, r.new)
      const problem = tools().check(source)
      if (problem) throw new BinqError('After that edit the script does not parse: ' + problem)
    } else if (op === 'addTile') source = addTile(was, r.id, r.expr)
    else if (op === 'removeTile') source = removeTile(was, r.id)
    else if (op === 'title') throw new BinqError('Change the title in the script: ui.bench(title, …)')
    else throw new BinqError(`No workspace operation '${op}'`)
    this.workspaces.write(name, source)
    this.log(name).record('script', actor, { op })
    const result: Record<string, any> = { op, seq: this.event('script', { name, by: actor, op }) }
    if (op === 'addTile' && (r.dock || r.near)) {
      try { this.dispatchNow(name, [{ type: 'layout/dock', id: r.id, where: r.dock || 'right', target: r.near ?? null }], actor, undefined, undefined, nested) }
      catch (e) { if (!(e instanceof BinqError)) throw e }            // the tile is there; it was only not docked where asked
    }
    if (op === 'removeTile') {
      try { this.dispatchNow(name, [{ type: 'selection/set', id: r.id, value: null }], actor, undefined, undefined, nested) }
      catch (e) { if (!(e instanceof BinqError)) throw e }
    }
    return result
  }

  // --- what workspace.tiles() and workspace.tile() answer (server.py: tile_summaries, tile_value, preview) ----------
  tileSummaries(name: string) {
    const last = this.lastFor(name)
    const out: Record<string, any> = {}
    for (const [tid, t] of Object.entries<any>(last.tiles || {}))
      out[tid] = { kind: t.kind, title: t.title, error: t.error ?? null, status: t.status, preview: preview(t.value) }
    return { title: last.title, problem: last.problem ?? null, tiles: out, state: last.state }
  }

  tileValue(name: string, tid: string) {
    const last = this.lastFor(name)
    const tiles = last.tiles || {}
    if (!(tid in tiles)) throw new BinqError(`No tile '${tid}'`, 'Tiles: ' + Object.keys(tiles).join(', '))
    const t = tiles[tid]
    return { kind: t.kind ?? null, title: t.title ?? null, value: t.value ?? null, evidence: t.evidence ?? null,
      error: t.error ?? null, status: t.status ?? null, hash: t.hash ?? null, opts: t.opts ?? null }
  }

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

  async blame(name: string, paths?: string[]) { await this.ready; return blame(this.log(name), paths) }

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
    if (this.runner(name).last === null) await this.runNow(name)
    return this.refreshNow(name, ids, false)
  }

  /** server.py: refresh_tiles. From a snippet (nested) the script is not run first and the generation is not bumped. */
  private refreshNow(name: string, ids: string[], nested: boolean) {
    const r = this.runner(name)
    ids = ids.filter(i => i in r.info)
    if (!ids.length) ids = Object.keys(r.info)
    const gen = nested ? r.gen : r.bump()
    for (const tid of ids) if (tid in r.tiles) r.tiles[tid] = { ...r.tiles[tid], status: 'stale' }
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

/** server.py: preview. Enough of a tile's value to tell what it is, in 400 characters. */
export function preview(v: unknown, limit = 400) {
  let text: string
  try { text = dumps(v, { ensureAscii: false }) } catch { text = String(v) }
  if (Array.isArray(v)) text = `${v.length} items: ` + text
  return text.length <= limit ? text : text.slice(0, limit) + '…'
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
