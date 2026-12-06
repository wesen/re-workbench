// ninqlib/bench.py: Runner. Runs one workspace's script (quick: it only builds plans and decodes with ninq/fmt),
// builds the builder tiles (s => tile) one by one recording what each read, and works out each tile. Tiles that
// do not fit in the time budget are left pending for the app's job queue; an action that changes only what some
// builders read builds those tiles alone again (refresh), without running the script.
import { BinqError } from './protocol'
import { BenchHost, type HostApp } from './host'
import { Cancelled, NotPorted } from './engine'
import { JSException } from './qjs'
import { autoKind, body, compact, normalize, readState, tools } from './tools'
import { dumps, plainNumbers, sha1Hex } from './pyjson'

const now = () => performance.now() / 1000
const basename = (p: string) => p.split('/').pop() ?? p

type Info = { builder: boolean; spec: any; reads: Set<string>; keys: Set<string>; tags: string[] }
export type Tile = Record<string, any>

export class Runner {
  host: BenchHost | null = null
  stale = false
  last: any = null
  gen = 0                                   // bumped by every request for this bench; older work stops when it sees it
  info: Record<string, Info> = {}
  tiles: Record<string, Tile> = {}
  scriptReads: Set<string> | null = new Set()
  context: { body: string; values: Record<string, unknown> } | null = null
  computing: string[] = []
  /** engine ops the last run needed that the browser does not have yet */
  missing = new Set<string>()

  constructor(public app: HostApp, public name: string) {}

  newHost(): BenchHost {
    const h = new BenchHost(this.app, this.name)
    h.runner = this
    return h
  }

  reset() {
    const h = this.host!
    h.reports = []; h.declared = []; h.notes = []; h.reportEvidence = []; h.logs = []
    h.evidence = []; h.earlier = {}; h.bench = null; h.evalValue = null; h.changed = []
    h.kept = {}
    h.reads = new Set(); h.slices = {}; h.keys = {}; h.effects = []; h.selectors = []; h.producers = []
    h.docs = {}
  }

  /** The state ui.state(), ui.selected() and param.*() see, for the script and for builders. */
  setState(state: Record<string, any>) {
    const h = this.host!
    h.uiState = { ...state }
    h.params = { ...(state.params || {}) }
    h.uiSelection = { ...(state.selection || {}) }
    try { h.js?.exec('__ninq_reset_state()') } catch { /* no context yet */ }
  }

  execute(source: string, state: Record<string, any>, extra?: string): [string | null, number] {
    if (!this.host || this.stale) { this.host?.dispose(); this.host = this.newHost(); this.stale = false }
    this.reset()
    const h = this.host
    h.deadline = this.limit !== null ? Date.now() + this.limit * 1000 : null
    h.uiState = { ...state }
    h.params = { ...(state.params || {}) }
    h.uiSelection = { ...(state.selection || {}) }
    this.context = null                            // a new JS context: the builders now belong to this run
    let code = source
    if (extra !== undefined) {
      const inner = tools().evalBody(extra)
      code = source + '\n;__ninq_eval_result(await (async () => {\n' + inner + '\n})())\n'
    }
    const start = now()
    const check = h.engine.check
    h.engine.check = null
    let problem: string | null
    try {
      problem = h.execute(code, `${this.name}.js`)
    } finally {
      h.engine.check = check
    }
    if (extra !== undefined && this.scriptReads !== null) {
      // an effect, a producer or eval() ran the script again in a new context: its builders are the same ones if
      // the script saw the same values (refresh() checks that), so tiles can still be built alone
      const full = tools().store('withInitial', state, h.slices)
      this.context = { body: body(source), values: Object.fromEntries([...this.scriptReads].map(p => [p, tools().store('get', full, p)])) }
    }
    if (problem && extra !== undefined) {
      const m = problem.match(/at \S+?:(\d+)$/)
      const n = source.split('\n').length + 1
      if (m && Number(m[1]) > n) problem = problem.replace(/at \S+?:(\d+)$/, `at eval:${Number(m[1]) - n}`)
    }
    return [problem, now() - start]
  }

  bump() { return ++this.gen }

  /** Work under gen: it stops (Cancelled) as soon as a newer request bumps the generation. */
  watching(gen: number | null) {
    this.host!.engine.check = gen !== null ? () => { if (this.gen !== gen) throw new Cancelled() } : null
  }

  // --- a run ------------------------------------------------------------------------------------------------
  run(source: string, memory: Record<string, any> | null = null, budget: number | null = null, gen: number | null = null) {
    const [saved, info] = readState(source)
    const state = { ...saved, ...(memory || {}) }
    this.missing = new Set()
    this.host?.engine.missing.clear()                // what this run needs, not what an earlier eval asked for
    const [problem, took] = this.execute(source, state)
    const h = this.host!
    const bench = h.bench || { title: this.name, tiles: {}, state: {} }
    try {
      this.scriptReads = new Set([...JSON.parse(h.js!.eval('__ninq_ui_reads()')), ...h.reads])
    } catch {
      this.scriptReads = new Set(h.reads)
    }
    const full = tools().store('withInitial', state, h.slices)
    this.context = { body: body(source, info), values: Object.fromEntries([...this.scriptReads].map(p => [p, tools().store('get', full, p)])) }
    this.info = {}
    for (const [tid, t] of Object.entries<any>(bench.tiles || {})) {
      const builder = t.kind === 'builder'
      this.info[tid] = { builder, spec: builder ? null : t, reads: new Set(), keys: new Set(), tags: [] }
    }
    this.tiles = {}
    this.setState(full)
    const pending = this.work(Object.keys(this.info), budget, gen)
    const params = h.declared.map(p => ({ ...p, value: (p.name in h.params ? h.params[p.name] : p.value) ?? null }))
    full.layout = normalize(full.layout, Object.keys(this.info), full.closed || [])
    const out: any = {
      name: this.name, title: bench.title || this.name, script: source, problem,
      state: full, tiles: this.tiles, params, logs: [...h.logs],
      notes: [...h.notes], ms: Math.round(took * 1000), hasBench: !!info.found,
      reads: [...this.scriptReads].sort(), binds: [...this.binds()].sort(), slices: h.slices, keys: h.keys,
      effects: [...h.effects], selectors: [...h.selectors], producers: [...h.producers],
      ids: Object.keys(this.info), body: this.context.body, look: (bench.options || {}).look || {},
      pending, gen: this.gen, docs: { ...h.docs },
    }
    out.store = this.manifest(out)
    this.last = out
    return out
  }

  binds(): Set<string> {
    const out = new Set<string>()
    for (const t of Object.values(this.tiles)) {
      for (const b of tools().store('binds', t.opts || {})) out.add(b)
      if (t.bound) out.add(t.bound)
      const sync = (t.opts || {}).sync
      if (sync) out.add(sync === true ? 'nav' : sync)
    }
    return out
  }

  /** What runs where: the page only ever gets pure code (reducers, selectors) and data (templates). */
  manifest(out: any) {
    const tiles: Record<string, any> = {}
    for (const [tid, inf] of Object.entries(this.info)) {
      const t = this.tiles[tid] || {}
      tiles[tid] = {
        built: inf.builder ? 'builder (alone, when its reads change)' : 'by the script',
        computed: t.bound ? 'page (bound to the state)' : 'server',
        reads: [...inf.reads].sort(), tags: inf.tags,
      }
    }
    const documented = (kind: string, name: string) => {
      const d = ((out.docs || {})[kind] || {})[name]
      return d ? { doc: d } : {}
    }
    return {
      script: { runs: 'server', reads: out.reads },
      slices: Object.fromEntries(Object.entries<any>(out.slices).map(([k, v]) => [k, {
        runs: 'page + server', kind: v.cursor ? 'cursor' : v.feed ? 'feed' : 'slice',
        reducers: Object.keys(v.reducers || {}).sort(), persist: v.persist ?? true, scope: v.scope ?? 'bench', ...documented('slice', k),
      }])),
      selectors: Object.fromEntries(out.selectors.map((x: any) => [x.name, { runs: 'page + server', ...documented('selector', x.name) }])),
      effects: Object.fromEntries(out.effects.map((x: string) => [x, { runs: 'server' }])),
      producers: Object.fromEntries(out.producers.map((x: string) => [x, { runs: 'server (worker)' }])),
      keys: Object.fromEntries(Object.keys(out.keys).map(k => [k, { runs: 'page (recorded templates)' }])),
      tiles,
    }
  }

  /** Build and work out these tiles, and the tiles that read them (s.tiles.X) when their values change.
   *  Returns the ids left pending: out of time, or cancelled. */
  work(ids: string[], budget: number | null = null, gen: number | null = null): string[] {
    const deadline = budget === null ? null : now() + budget
    const todo = [...ids], pending: string[] = []
    while (todo.length) {
      const tid = todo.shift()!
      if (pending.includes(tid) || !(tid in this.info)) continue
      if ((deadline !== null && now() > deadline) || (gen !== null && this.gen !== gen)) { pending.push(tid); continue }
      const old = this.tiles[tid]
      try {
        this.watching(gen)
        this.compute(tid)
      } catch (e) {
        if (e instanceof Cancelled) { pending.push(tid); continue }
        throw e
      } finally {
        this.host!.engine.check = null
      }
      const nu = this.tiles[tid]
      if (!old || old.hash !== nu.hash) {                       // its readers are out of date
        for (const [other, inf] of Object.entries(this.info))
          if (other !== tid && !todo.includes(other) && tools().store('touches', [`tiles.${tid}`], [...inf.reads].sort()).length)
            todo.push(other)
      }
    }
    for (const tid of pending) {
      const t = this.tiles[tid]
      this.tiles[tid] = { ...(t || this.skeleton(tid)), status: t && t.status !== 'loading' ? 'stale' : 'loading' }
    }
    return pending
  }

  skeleton(tid: string): Tile {
    const spec = this.info[tid].spec || {}
    const opts = spec.opts || {}
    return { id: tid, kind: spec.kind && spec.kind !== 'builder' ? spec.kind : 'auto', title: opts.title || tid,
      opts, value: null, evidence: null, error: null, hash: null, status: 'loading', ms: 0 }
  }

  /** A builder tile, built again with the state as it is now: its spec and what it read. */
  build(tid: string) {
    const inf = this.info[tid]
    const h = this.host!
    const check = h.engine.check
    h.engine.check = null                                     // builders and s.tiles work aren't cancelled
    let out: any
    try {
      out = JSON.parse(h.js!.call('__ninq_build', tid))
    } finally {
      h.engine.check = check
    }
    inf.reads = compact(out.reads || [])
    inf.spec = 'error' in out ? { kind: 'auto', opts: {}, error: out.error } : out.tile
  }

  compute(tid: string) {
    if (this.computing.includes(tid)) {
      const cycle = [...this.computing.slice(this.computing.indexOf(tid)), tid]
      throw new BinqError('These tiles read each other: ' + cycle.join(' → '))
    }
    this.computing.push(tid)
    try {
      const inf = this.info[tid]
      if (inf.builder) this.build(tid)
      const spec = inf.spec
      let t: Tile
      if (spec.error) {
        t = { ...this.skeleton(tid), status: 'done', error: spec.error, value: null }
        t.hash = sha1Hex(spec.error).slice(0, 16)
      } else {
        t = this.evaluate(tid, spec)
      }
      inf.tags = t.tags || []
      t.builder = inf.builder
      if (inf.builder) t.reads = [...inf.reads].sort()
      this.tiles[tid] = t
    } finally {
      this.computing.pop()
    }
  }

  /** s.tiles.X in a builder: X's value, worked out now if it isn't yet. */
  valueNow(tid: string): unknown {
    if (!(tid in this.info)) throw new BinqError(`s.tiles.${tid}: there is no tile '${tid}'`, 'Tiles: ' + Object.keys(this.info).join(', '))
    let t = this.tiles[tid]
    if (!t || ['loading', 'stale'].includes(t.status) || this.computing.includes(tid)) {
      const h = this.host!
      const check = h.engine.check
      h.engine.check = null
      try { this.compute(tid) } finally { h.engine.check = check }
      t = this.tiles[tid]
    }
    if (t.error) throw new BinqError(`s.tiles.${tid} has no value: ${String(t.error).split('\n')[0]}`)
    return t.value
  }

  /** Only builder tiles whose reads changed are built and worked out again (and the tiles that read them). */
  refresh(state: Record<string, any>, changed: string[], budget: number | null = null, gen: number | null = null) {
    this.setState(state)
    const dirty = Object.entries(this.info).filter(([, inf]) => inf.builder && tools().store('touches', changed, [...inf.reads].sort()).length).map(([tid]) => tid)
    const before = Object.fromEntries(Object.keys(this.info).map(tid => [tid, this.tiles[tid]?.hash]))
    const pending = this.work(dirty, budget, gen)
    const touched = Object.keys(this.info).filter(tid => before[tid] !== this.tiles[tid]?.hash || pending.includes(tid))
    if (this.last) {
      this.last = { ...this.last, tiles: this.tiles, state, pending, gen: this.gen, binds: [...this.binds()].sort() }
      this.last.store = this.manifest(this.last)
    }
    return { tiles: Object.fromEntries(touched.map(tid => [tid, this.tiles[tid]])), rebuilt: dirty, pending }
  }

  /** Is the live JS context still this script, with the values its own reads saw? */
  canRefresh(source: string, state: Record<string, any>): boolean {
    if (!this.host || this.stale || !this.context || !this.last) return false
    if (this.context.body !== body(source)) return false
    return Object.entries(this.context.values).every(([p, v]) => JSON.stringify(tools().store('get', state, p)) === JSON.stringify(v))
  }

  /** The job queue: work out pending tiles under gen, sending each one when it is done. */
  finish(ids: string[], gen: number, emit: (tiles: Record<string, Tile>) => void) {
    if (this.gen !== gen || !this.last) return
    for (const tid of ids) {
      if (this.gen !== gen) return
      const before = Object.fromEntries(Object.keys(this.info).map(t => [t, this.tiles[t]?.hash]))
      const left = this.work([tid], null, gen)
      const done = Object.fromEntries(Object.keys(this.info).filter(t => before[t] !== this.tiles[t]?.hash && !left.includes(t)).map(t => [t, this.tiles[t]]))
      if (Object.keys(done).length) emit(done)
      if (left.length) return
    }
    if (this.last) this.last = { ...this.last, tiles: this.tiles, pending: Object.entries(this.tiles).filter(([, x]) => ['loading', 'stale'].includes(x.status)).map(([t]) => t) }
  }

  /** Warm the memo for a state the page may ask for next (a hovered call). Nothing of this run is kept. */
  prefetch(state: Record<string, any>, changed: string[], gen: number) {
    if (this.gen !== gen || !this.last) return
    const live = { ...this.host!.uiState }
    const saved: [Record<string, Tile>, Record<string, Info>] = [{ ...this.tiles },
      Object.fromEntries(Object.entries(this.info).map(([k, v]) => [k, { ...v, reads: new Set(v.reads), keys: new Set(v.keys) }]))]
    try {
      this.setState(state)
      const dirty = Object.entries(this.info).filter(([, inf]) => inf.builder && tools().store('touches', changed, [...inf.reads].sort()).length).map(([tid]) => tid)
      this.work(dirty, null, gen)
    } catch (e) {
      if (!(e instanceof BinqError)) throw e
    } finally {
      [this.tiles, this.info] = saved
      this.setState(live)
    }
  }

  evaluate(tid: string, t: any): Tile {
    const h = this.host!
    const opts = t.opts || {}
    const out: Tile = { id: tid, kind: t.kind, title: opts.title || tid, opts, value: null, evidence: null, error: null, status: 'done' }
    const started = now()
    const files = new Set<string>()
    if (t.context) {
      try { out.context = h.workOut({ plan: t.context }) } catch (e) { this.note(e); out.context = null }
    }
    try {
      if ('bound' in t) {
        out.bound = t.bound                                     // drawn by the page from the state
        if (out.kind === 'auto') out.kind = 'table'
      } else if (t.kind === 'controls') {
        out.value = h.declared.map(p => ({ ...p, value: (p.name in h.params ? h.params[p.name] : p.value) ?? null }))
      } else if (t.kind === 'tray') {
        const items: any[] = []
        for (const plan of t.plans || []) {
          try {
            items.push({ value: h.workOut({ plan }) })
            for (const f of Object.keys(h.evidence[h.evidence.length - 1].files)) files.add(f)
          } catch (e) {
            if (!(e instanceof BinqError)) throw e
            this.note(e)
            items.push({ error: e.message })
          }
        }
        out.value = items
      } else if (t.kind === 'gallery' && 'tiles' in t) {         // tiles in miniature: each worked out on its own
        out.value = t.tiles.map((sub: any, i: number) => {
          const one = this.evaluate(`${tid}[${i}]`, sub)
          for (const p of one.paths || []) files.add(p)
          return Object.fromEntries(['title', 'kind', 'opts', 'value', 'error', 'evidence', 'context'].map(k => [k, one[k] ?? null]))
        })
      } else if ('value' in t) {                                 // worked out in the script already (ninq/fmt decodes there)
        out.value = t.value
        for (const f of t.files || []) files.add(f)
        if (t.issues !== undefined && t.issues !== null)
          out.evidence = { basis: 'decoded', issues: t.issues, files: [...new Set<string>((t.files || []).map(basename))].sort() }
      } else if ('plan' in t) {
        out.value = h.workOut({ plan: t.plan })
        const ev = h.evidence[h.evidence.length - 1]
        if (ev) {
          for (const f of Object.keys(ev.files)) files.add(f)
          out.evidence = { basis: ev.basis, assumes: Object.fromEntries(Object.entries(ev.assumptions).sort()),
            files: [...new Set(Object.keys(ev.files).map(f => basename(f.split('#')[0])))].sort(),
            unchecked: Object.keys(ev.unchecked).sort().slice(0, 5), volatile: ev.volatile }
        }
      }
    } catch (e: any) {
      this.note(e)
      out.error = e instanceof BinqError ? e.message : `${e?.name ?? 'Error'}: ${e?.message ?? e}`
    }
    out.ms = Math.round((now() - started) * 1000)
    if (out.kind === 'auto') out.kind = autoKind(out.value)
    out.paths = [...new Set([...files].map(f => f.split('#')[0]))].sort()
    out.tags = [...new Set([...out.paths.map((x: string) => `file:${basename(x)}`), ...(opts.provides || [])])].sort()
    const what = dumps([out.kind, out.opts, out.value, out.error, out.context ?? null, out.evidence], { sortKeys: true })
    out.hash = sha1Hex(what).slice(0, 16)                         // the page redraws a tile only when this changes
    // …and only now do the numbers a Python float was say so: the hash needed `0.0` where JavaScript writes `0`,
    // the tile the page and the tests see holds numbers (wire() would turn a Number object into {})
    out.value = plainNumbers(out.value) as any
    return out
  }

  private note(e: unknown) { if (e instanceof NotPorted) this.missing.add(e.op) }

  /** Run the effect the script declared for action.type: the actions it returns. */
  effect(source: string, state: Record<string, any>, action: any): any[] {
    const [problem] = this.execute(source, state, `return __ninq_effect(${JSON.stringify(action)})`)
    if (problem) throw new BinqError(`The effect for ${action.type} failed: ${problem}`)
    const out = this.host!.evalValue
    return Array.isArray(out) ? out : []
  }

  /** Run a feed's producer (ui.producer) on this host; emit() dispatches into the feed as it goes. The worker cannot
   *  answer anything while it runs, so it gets `seconds` (REWB-005): QuickJS's interrupt handler ends it after that. */
  produce(source: string, state: Record<string, any>, feed: string, seconds: number | null = null): string | null {
    this.limit = seconds
    const late = `the producer ran longer than ${seconds} s, so it was stopped (the bench answers nothing while a producer runs)`
    try {
      const problem = this.execute(source, state, `return __ninq_produce(${JSON.stringify(feed)})`)[0]
      // QuickJS's interrupt is an error the script's promise rejects with ('interrupted'), or one that escapes the jobs
      if (problem && /^(InternalError: )?interrupted\b/.test(problem)) { this.stale = true; return late }
      return problem
    } catch (e) {
      if (!(e instanceof JSException) || !/interrupted/i.test(e.text)) throw e
      this.stale = true                              // the next run starts from a new host
      return late
    } finally {
      this.limit = null
      if (this.host) this.host.deadline = null
    }
  }
  /** seconds the current execute() may take (a producer's), or null */
  private limit: number | null = null

  /** bench.py: Runner.eval. The code runs after the workspace's script, in the same JS context, so it sees the
   *  script's top-level names; do_eval_result keeps its value for this answer. The bench's tiles are not worked out,
   *  and its last run is left alone. */
  eval(source: string, code: string, memory: Record<string, any> | null = null): Record<string, any> {
    // An op the snippet needs and the worker lacks says nothing about the bench: keep it out of what App.fallback reads.
    const missing = new Set(this.missing), engineMissing = new Set(this.host?.engine.missing ?? [])
    try { return this.evalNow(source, code, memory) } finally {
      this.missing = missing
      if (this.host) this.host.engine.missing = engineMissing
    }
  }

  private evalNow(source: string, code: string, memory: Record<string, any> | null): Record<string, any> {
    const [saved] = readState(source)
    const state = { ...saved, ...(memory || {}) }
    let [problem, took] = this.execute(source, state, code)
    let h = this.host!                              // (apply() inside the code may mark the runner stale; this host stays ours)
    if (problem && h.evalValue === null && !problem.includes('eval:')) {
      // the workspace script failed before the code ran: run the code alone, with no bench script at all
      const [problem2, took2] = this.execute("import { ui } from 'ninq/ui'\n", {}, code)
      took = took2
      h = this.host!
      if (problem2) return { error: problem2, scriptProblem: problem, logs: [...h.logs] }
      return { value: h.evalValue, logs: [...h.logs], note: 'The workspace script failed, so this ran without it: ' + problem,
        changed: h.changed, ms: Math.round(took * 1000) }
    }
    if (problem) return { error: problem, logs: [...h.logs], changed: h.changed }
    const ev = h.evidence.length ? h.evidence[h.evidence.length - 1] : null
    return { value: h.evalValue, logs: [...h.logs], changed: h.changed, ms: Math.round(took * 1000),
      evidence: ev ? { basis: ev.basis, assumes: Object.keys(ev.assumptions).sort() } : null }
  }

  forget() { /* the engine has no memo yet */ }

  invalidate() { this.stale = true; this.last = null }

  dispose() { this.host?.dispose(); this.host = null }
}
