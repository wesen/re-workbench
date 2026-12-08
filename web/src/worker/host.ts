// One script run in QuickJS, and the door it talks through: binqlib/host.py (Host), ninqlib/host.py (NinqHost) and
// ninqlib/bench.py (BenchHost) as one class. Every ability a script has comes from a do_* handler here.
import { BinqError } from './protocol'
import { Engine, Evidence, NotPorted, type EngineHost, type OpenedFile, type Plan } from './engine'
import './ops_ui'                                  // registers bin.sections/bin.bytes (ops_ui.ts) and bin.open (elf.ts)
import './ops_code'                                // registers bin.fn(s)/bin.at, fn.il/info/cfg/context/callers/callees, graph.edges
import { Js, JSException, MEMORY, STACK } from './qjs'
import { JS, SCRIPT_LIBS } from './sources'
import { fmtCodec, FMT_MAX, fromB64, toB64 } from './codec'
import { PyFloat } from './pyjson'
import { STATE, normalizePath, onMachine, type Vfs } from './vfs'
import { ElfBinary, ElfFile } from './elf'
import { Debugger, elfStaticBase, type LocalRunner } from './local'

export const OFFSET = 100000
const NAV_INITIAL = { fn: null, address: null, back: [], forward: [] }
const ABILITIES = ['oracle', 'printer-status', 'print', 'write-db', 'install', 'sign', 'debug', 'ask']

/** The script line in a QuickJS stack, or null if it can't be trusted (binqlib/host.py: first_line). */
export function firstLine(stack: string): number | null {
  let before: string | undefined
  for (const frame of stack.split('\n')) {
    const m = frame.match(/^\s*at (?:(\S+) \()?<input>(?::(\d+))?/)
    if (!m) continue
    const line = Number(m[2] || 0) - OFFSET
    if (line > 0) return ['get', 'set', 'toPrimitive', 'iterator'].includes(before ?? '') ? null : line
    before = m[1]
  }
  return null
}

/** What the bench host needs from the app (server.py App) for workspace.* and producers. */
export interface HostApp {
  vfs: Vfs
  config: { allow: string[]; state: string }
  ws?(name: string, r: any, host: BenchHost): unknown
  wss?(r: any, host: BenchHost): unknown
  emit?(name: string, feed: string, items: unknown[]): unknown
  afterApply?(name: string, paths: Set<string>): unknown
  readLib?(path: string): string | null
  /** the paired local runner (REWB-007), for what a browser cannot run */
  local?: LocalRunner | null
}

export class BenchHost implements EngineHost {
  // binq Host
  params: Record<string, any> = {}
  allow: Set<string>
  reports: unknown[] = []
  declared: any[] = []
  logs: string[] = []
  evidence: Evidence[] = []
  notes: string[] = []
  earlier: Record<string, string> = {}
  engine = new Engine()
  lastKeys = new Set<string>()
  // ninq
  apply = false
  reportEvidence: any[] = []
  kept: Record<string, unknown> = {}
  // bench
  uiSelection: Record<string, any> = {}
  uiState: Record<string, any> = {}
  bench: any = null
  evalValue: unknown = null
  changed: [string, string][] = []
  reads = new Set<string>()
  slices: Record<string, any> = {}
  keys: Record<string, any> = {}
  effects: string[] = []
  selectors: { name: string; src: string }[] = []
  producers: string[] = []
  docs: Record<string, Record<string, unknown>> = {}
  runner: { valueNow(id: string): unknown } | null = null
  js: Js | null = null
  /** the script's path (workspaces/<name>.js below the state folder), for require() */
  script: string

  constructor(public app: HostApp, public wsName: string) {
    this.allow = new Set(app.config.allow)
    this.script = `${app.config.state}/workspaces/${wsName}.js`
    this.engine.host = this                        // engine.py: Engine(host) — paths, permissions, live lambdas
  }

  // --- what the engine asks of its host (EngineHost) --------------------------------------------------------
  resolve(path: string) { return this.vfs.resolve(path) }
  mayRead(path: string) { return this.vfs.mayRead(path) }
  isFile(path: string) { return this.vfs.isFile(path) }
  readFile(path: string) { return this.vfs.read(path) }

  get vfs() { return this.app.vfs }

  need(ability: string) {
    if (!ABILITIES.includes(ability)) throw new BinqError(`ninq has no ability '${ability}'`)
    if (!this.allow.has(ability)) throw new BinqError(`'${ability}' is not allowed.`, `Use --allow ${ability}`)
  }

  // --- the one door between JavaScript and the worker ------------------------------------------------------
  door(text: string): string {
    try {
      const r = JSON.parse(text)
      const fn = (this as any)['do_' + r.do]
      if (typeof fn !== 'function') throw new TypeError(`'BenchHost' object has no attribute 'do_${r.do}'`)
      return JSON.stringify({ ok: true, value: big(fn.call(this, r)) })
    } catch (e: any) {
      if (e instanceof NotPorted) this.engine.missing.add(e.op)         // the runner falls back to the recording
      if (e instanceof BinqError) return JSON.stringify({ ok: false, error: e.message, hint: e.hint ?? null })
      if (e instanceof RangeError) return JSON.stringify({ ok: false, error: 'This is nested too deeply' })
      return JSON.stringify({ ok: false, error: `binq problem: ${e?.name ?? 'Error'}: ${e?.message ?? e}` })
    }
  }

  callLive(index: number, item: unknown): unknown {
    const reply = JSON.parse(this.js!.call('__live', index, JSON.stringify(big(item))))
    if (!reply.ok) throw new BinqError('In a live lambda: ' + reply.error)
    return reply.value
  }

  workOut(r: { plan: Plan }): unknown {
    const e = this.engine
    const outer = { nodes: e.nodes, stack: e.stack, bound: e.bound }     // a live lambda may run another plan meanwhile
    e.bound = {}
    try {
      const [value, evidence] = e.run(r.plan)
      this.evidence.push(evidence)
      return value
    } finally {
      Object.assign(e, outer)
    }
  }

  do_run(r: any) {
    const value = this.workOut(r)
    Object.assign(this.earlier, this.evidence[this.evidence.length - 1].unchecked)
    return value
  }

  do_fingerprint(_r: any): never { throw new NotPorted('fingerprint') }

  do_report(r: any) {
    const value = this.workOut(r)
    this.reports.push(value)
    const ev = this.evidence[this.evidence.length - 1]
    this.reportEvidence.push({ report: this.reports.length, name: r.name ?? null, basis: ev.basis, assumes: sortKeys(ev.assumptions),
      unchecked: Object.keys(ev.unchecked).sort(), files: Object.keys(ev.files).map(f => f.split('/').pop()).sort(), volatile: ev.volatile })
    for (const line of Object.keys(ev.unchecked)) this.notes.push(`Report ${this.reports.length} relies on ${line}`)
    for (const line of Object.keys(this.earlier)) if (!(line in ev.unchecked)) this.notes.push(`Report ${this.reports.length} may rely on ${line}`)
    if (r.keep) {
      if (!r.name) throw new BinqError('report(x, {keep: true}) needs a name too.', "For example: {name: 'answers', keep: true}")
      this.kept[r.name] = value
    }
    return value
  }

  do_log(r: any) { this.logs.push(r.text); return null }

  /** binq's param(), with ninq's text choices and the bench's reads. */
  do_param(r: any): unknown {
    this.reads.add(`params.${r.name}`)
    return this.param(r)
  }

  private param(r: any): unknown {
    const kind = r.kind, name = r.name, options = r.options || {}
    if (kind === 'choice') {                                   // a choice like '13.51' stays text when the choices are text
      const value = name in this.params ? this.params[name] : options.value
      if (typeof value === 'string' && (options.choices || []).includes(value)) {
        this.declared.push({ name, kind: 'choice', ...options })
        return value
      }
    }
    this.declared.push({ name, kind, ...options })
    let value = name in this.params ? this.params[name] : options.value
    if ((value === null || value === undefined) && kind === 'choice') value = options.choices[0]
    if (value === null || value === undefined) throw new BinqError(`The parameter '${name}' needs a value.`, `Use --param ${name}=...`)
    if (typeof value === 'string' && ['slider', 'toggle', 'choice'].includes(kind)) {
      if (kind === 'slider' && value.toLowerCase().startsWith('0x')) value = parseInt(value, 16)
      else { try { value = JSON.parse(value) } catch { /* stays text */ } }
    }
    if (kind === 'slider') {
      if (typeof value !== 'number') throw new BinqError(`${name} = ${pyRepr(value)} is not a number.`)
      const low = options.min ?? value, high = options.max ?? value
      if (!(low <= value && value <= high)) throw new BinqError(`${name} = ${value} is outside ${low}..${high}.`)
      const step = options.step
      if (step && Math.abs(Math.round((value - low) / step) * step - (value - low)) > 1e-9) throw new BinqError(`${name} = ${value} is not a step of ${step} from ${low}.`)
    } else if (kind === 'choice' && !options.choices.includes(value)) {
      throw new BinqError(`${name} = ${value} isn't one of ${options.choices.map(String).join(', ')}.`)
    } else if (kind === 'toggle' && typeof value !== 'boolean') {
      throw new BinqError(`${name} must be true or false.`)
    } else if (kind === 'file') {
      return String(value)
    }
    return value
  }

  do_require(r: any) {
    const root = this.script.slice(0, this.script.lastIndexOf('/'))
    const base = r.from ? r.from.slice(0, r.from.lastIndexOf('/')) : root
    let path = normalizePath(r.path, base)
    if (!path.endsWith('.js')) path += '.js'
    if (!path.startsWith(root + '/')) throw new BinqError(`require('${r.path}') is outside the script's folder`)
    const text = this.app.readLib?.(path)
    if (text == null) throw new BinqError(`require('${r.path}') was not found`, `Looked for ${path}`)
    return { path, text }
  }

  do_write(_r: any): never { throw new NotPorted('write') }

  do_session(r: any) {
    if (r.what === 'sleep') return null
    throw new BinqError('There is no printer in the browser.', 'printer.* needs the original ninq on a machine with the printer.')
  }

  // --- ui words: the bench's state and store --------------------------------------------------------------
  do_ui_bench(r: any) { this.bench = r.bench; return true }
  do_ui_selected(r: any) { return r.id == null ? this.uiSelection : this.uiSelection[r.id] ?? null }

  do_ui_state(_r: any) {
    const state: Record<string, any> = { ...this.uiState }
    for (const [name, sl] of Object.entries<any>(this.slices)) if (!(name in state)) state[name] = sl.initial ?? null
    if (!('nav' in state)) state.nav = { ...NAV_INITIAL }
    return state
  }

  do_ui_slice(r: any) { this.slices[r.name] = r.slice; Object.assign(this.keys, r.keys || {}); return true }
  do_ui_keys(r: any) { Object.assign(this.keys, r.keys || {}); return true }
  do_ui_select(r: any) { this.selectors.push({ name: r.name, src: r.src }); return true }
  do_ui_producer(r: any) { this.producers.push(r.name); return true }
  do_ui_effect(r: any) { if (!this.effects.includes(r.type)) this.effects.push(r.type); return true }

  do_ui_tile_value(r: any) {
    if (!this.runner) throw new BinqError('s.tiles works in the tiles of a bench (s => tile), once the script has made them')
    return this.runner.valueNow(r.id)
  }

  do_ui_emit(r: any) {
    if (!this.app.emit) throw new BinqError('A producer emits into a bench: it runs in ninq ui')
    return this.app.emit(this.wsName, r.feed, r.items)
  }

  do_ui_doc(r: any) { (this.docs[r.what] ??= {})[r.name] = r.doc; return true }

  do_ui_fixture(r: any) {
    const folder = `${STATE}/ui/fixtures`
    const path = `${folder}/${r.name}`
    if (/[*?[]/.test(r.name) && this.vfs.isDir(path.slice(0, path.lastIndexOf('/')))) return path     // a pattern, for src.glob()
    if (!this.vfs.isFile(path) && !this.vfs.isDir(path)) {
      const names = [...new Set(this.vfs.glob(`${folder}/*`).map(p => p.split('/').pop()!))].sort()
      throw new BinqError(`No fixture '${r.name}'`, 'Fixtures: ' + names.join(', '))
    }
    return path
  }

  // --- ninq/fmt: bytes for the decoder, and codecs ---------------------------------------------------------
  /** A file of the recording machine (/bin/ls): not here, so the bench is replayed. */
  machine(path: string) {
    if (!this.vfs.isFile(path) && !this.vfs.isDir(path) && onMachine(path))
      throw new NotPorted(`file:${normalizePath(path)}`, `${path} is a file of the machine the recordings were made on; the browser has no copy of it`)
  }

  do_fmt_read(r: any) {
    const path = this.vfs.resolve(r.path)
    this.machine(path)
    const real = this.vfs.mayRead(path)
    if (!this.vfs.isFile(real)) throw new BinqError(`${r.path} is not a file`)
    const data = this.vfs.read(real)
    const st = this.vfs.stat(real)!
    const start = Number(r.from || 0)
    const n = r.size == null ? data.length - start : Number(r.size)
    if (n > FMT_MAX) throw new BinqError(`${r.path} is ${data.length} bytes; ninq/fmt reads at most ${FMT_MAX >> 20} MB at once`, 'Read a part: src.file(path, { from, size }).')
    return { b64: toB64(data.subarray(start, start + Math.max(0, n))), name: real.split('/').pop(), size: data.length, path: real, mtime: st.mtime }
  }

  do_fmt_glob(r: any) {
    const pattern = this.vfs.resolve(r.pattern)
    this.machine(pattern.slice(0, pattern.search(/[*?[]/)).replace(/\/[^/]*$/, '') || '/')
    if (!/[*?[]/.test(pattern)) throw new BinqError(`src.glob('${r.pattern}'): the pattern has no * or ?`, 'For one file, use src.file(path).')
    const out: string[] = []
    for (const p of this.vfs.glob(pattern)) {
      const real = this.vfs.mayRead(p)
      if (this.vfs.isFile(real)) out.push(real)
    }
    if (out.length > 10000) throw new BinqError(`src.glob('${r.pattern}') names ${out.length} files; the most is 10000`)
    return out
  }

  do_fmt_codec(r: any) {
    const out = fmtCodec(r.codec, r.mode, fromB64(r.b64), !!r.stream)
    return out.used !== undefined ? { b64: toB64(out.data), used: out.used } : { b64: toB64(out.data) }
  }

  do_fmt_param(r: any) { return this.param(r) }        // declared without making the script depend on it

  // --- in a bench: workspace.*, eval(), apply() ------------------------------------------------------------
  do_ws(r: any) {
    if (!this.app.ws) throw new BinqError('workspace.* works in a bench (ninq ui), in eval()')
    return this.app.ws(this.wsName, r, this)
  }

  do_wss(r: any) {
    if (!this.app.wss) throw new BinqError('workspace.* works in a bench (ninq ui), in eval()')
    return this.app.wss(r, this)
  }

  do_apply_now(_r: any): never { throw new NotPorted('apply') }

  do_eval_result(r: any) {
    if ('tile' in r) this.evalValue = { widget: r.tile.kind, value: 'plan' in r.tile ? this.workOut({ plan: r.tile.plan }) : null }
    else if ('plan' in r) this.evalValue = this.workOut({ plan: r.plan })
    else this.evalValue = r.value ?? null
    return true
  }

  // later phases: kept answers across runs, C types, code idioms, edit() sessions, debug()
  do_previous(_r: any): never { throw new NotPorted('previous') }
  do_fragment_extra(_r: any): never { throw new NotPorted('fragment') }
  do_types_declare(_r: any): never { throw new NotPorted('types.declare') }
  do_edit_begin(_r: any): never { throw new NotPorted('edit') }
  do_edit_apply(_r: any): never { throw new NotPorted('edit') }
  do_edit_end(_r: any): never { throw new NotPorted('edit') }
  // --- debug(): the program runs under gdb at the local runner (REWB-007); without one, the bench is replayed -------
  debuggers = new Map<number, Debugger>()

  /** debug.py: start — the target plan gives the program; the runner starts it and says where it was mapped. */
  do_debug_start(r: any) {
    const local = this.app.local
    if (!local) throw new NotPorted('debug', 'debug() runs the program, which a browser cannot do: it needs the local runner (rewb-runner --allow debug), paired with this page')
    if (!local.allows('debug')) throw new BinqError("'debug' is not allowed by the local runner.", 'Start it with --allow debug')
    const target = this.evaluate(r.target)
    const b = target instanceof ElfFile ? target.arch() : target
    if (!(b instanceof ElfBinary)) throw new BinqError('debug() needs a program: bin(path)')
    const options = r.options || {}
    const args = (options.args || []).map((a: unknown) => {
      if (typeof a === 'string' && a.startsWith('epson:')) throw new BinqError('debug(): epson: files are on the machine the recordings were made on, not here')
      return String(a)
    })
    if (options.stdout) throw new BinqError('debug(): the runner keeps the program\'s output itself; stdout is not an option in the browser version')
    let stdin = null
    if (options.stdin) {
      const path = this.mayRead(this.resolve(String(options.stdin)))
      stdin = { sha256: local.file(path, this.readFile(path)) }
    }
    const data = this.readFile(b.path)
    const out = local.call('POST', 'debug/start', { file: { sha256: local.file(b.path, data) }, args, stdin, env: options.env || {} })
    const slide = out.base ? BigInt(out.base) - elfStaticBase(data) : 0n
    const d = new Debugger(out.id, local, b, slide, out.path)
    this.debuggers.set(d.id, d)
    return d.id
  }

  do_debug(r: any) {
    const d = this.debuggers.get(r.id)
    if (!d) throw new BinqError(`No debug session ${r.id}`)
    if (r.what === 'stop') { d.stop(); this.debuggers.delete(r.id); return null }
    return d.step(r, plan => this.evaluate(plan))
  }

  /** A plan's value as the engine holds it (not its printed form): debug.py's Session.evaluate. */
  private evaluate(plan: Plan): unknown {
    const e = this.engine
    e.nodes = plan.nodes
    e.stack = [new Evidence()]
    return e.value(plan.root)
  }

  // --- running ------------------------------------------------------------------------------------------
  /** When set (ms since the epoch), the run is interrupted after it: a producer's time limit (REWB-005). */
  deadline: number | null = null

  context(): Js {
    this.js?.dispose()
    const js = new Js({ memory: MEMORY, stack: STACK })
    js.runtime.setInterruptHandler(() => this.deadline !== null && Date.now() > this.deadline)
    js.addCallable('__host', (text: string) => this.door(text))
    js.exec('globalThis.__keep_internals = true')
    js.exec(JS.prelude)
    js.pin('__live')                                           // the prelude's, kept here before it is hidden
    js.exec('delete globalThis.__live')
    for (const src of SCRIPT_LIBS) js.exec(src)
    this.js = js
    return js
  }

  /** Run source. Returns null, or an error message for the person (NinqHost.execute). */
  execute(source: string, name = 'script.js'): string | null {
    const js = this.context()
    let code: string
    try {
      code = js.call('__ninq_rewrite', source)
    } catch (e) {
      if (e instanceof JSException) return `ninq could not read the script: ${e.text.split('\n')[0]}`
      throw e
    }
    const wrapper = '\n'.repeat(OFFSET) + '(async () => {' + code + '\n})().then(() => { globalThis.__done = "ok" }, e => { globalThis.__done = "error"; globalThis.__error = String(e && e.message || e); globalThis.__stack = String(e && e.stack || "") })'
    try {
      js.exec(wrapper)
    } catch (e) {
      if (!(e instanceof JSException)) throw e
      const line = firstLine(e.text)
      return e.text.split('\n')[0] + (line ? `\n  at ${name}:${line}` : '')
    }
    js.runJobs()
    const done = js.get('__done')
    if (done === 'ok') return null
    if (done !== 'error') return `${name}: the script waits for something that never happens`
    const line = firstLine(js.get('__stack') || '')
    return js.get('__error') + (line ? `\n  at ${name}:${line}` : '')
  }

  /** bench.py: Runner.reset() runs on the eval's own host when workspace.run() runs the script there. That run happens
   *  in a Runner of its own here (a QuickJS context cannot be re-entered), so its host's answer fields take over. */
  adopt(other: BenchHost) {
    this.logs = [...other.logs]
    this.changed = other.changed.map(c => [...c] as [string, string])
    this.evidence = [...other.evidence]
    this.notes = [...other.notes]
    this.reports = [...other.reports]
    this.reportEvidence = [...other.reportEvidence]
    this.earlier = { ...other.earlier }
    this.declared = [...other.declared]
    this.reads = new Set(other.reads)
    this.slices = { ...other.slices }
    this.keys = { ...other.keys }
    this.effects = [...other.effects]
    this.selectors = [...other.selectors]
    this.producers = [...other.producers]
    this.docs = { ...other.docs }
    this.bench = other.bench
    this.uiState = { ...other.uiState }
    this.params = { ...other.params }
    this.uiSelection = { ...other.uiSelection }
  }

  dispose() { this.engine.closeFiles(); this.js?.dispose(); this.js = null }
}

function big(v: unknown): unknown {
  if (v instanceof PyFloat) return v.value                       // a Python float is a number to the script
  if (typeof v === 'bigint') return Math.abs(Number(v)) > 2 ** 53 - 1 ? { $big: v.toString() } : Number(v)
  if (Array.isArray(v)) return v.map(big)
  if (v && typeof v === 'object' && !(v instanceof Uint8Array)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, big(x)]))
  return v
}

function sortKeys<T>(o: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

function pyRepr(v: unknown) { return typeof v === 'string' ? `'${v}'` : JSON.stringify(v) }
