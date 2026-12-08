// The bench worker's side of the local runner (decision D15, REWB-007): a client for rewb-runner, and the engine half
// of debug.py's Session. The runner starts gdb and talks to it; the worker works out what the stops mean for the
// binary (the slide, the static pc, the image). See the REWB-007 design doc, §1 and §3.
//
// The script's door into the worker is synchronous (QuickJS waits for a value, not a promise), so the runner is asked
// with synchronous XMLHttpRequests, which a dedicated worker may make. Tests pass another transport.
import { BinqError } from './protocol'
import { NotPorted, hex } from './engine'
import type { ElfBinary } from './elf'
import { Fn } from './ops_code'

export type Transport = (method: string, url: string, headers: Record<string, string>, body: Uint8Array | string | null) => { status: number; text: string }

/** Synchronous XHR (dedicated workers only). `seconds` bounds each request; gdb's own deadline is shorter. */
export function xhrTransport(seconds = 120): Transport {
  return (method, url, headers, body) => {
    const x = new XMLHttpRequest()
    x.open(method, url, false)
    x.timeout = seconds * 1000                       // allowed for a synchronous request in a worker, not in a page
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v)
    try {
      x.send(body as XMLHttpRequestBodyInit | null)
    } catch (e) {
      throw new BinqError(`The local runner at ${new URL(url).origin} did not answer (${(e as Error)?.message ?? e})`, 'Is rewb-runner still running? Pair the page with it again if it was started anew.')
    }
    return { status: x.status, text: x.responseText }
  }
}

export type Hello = { version: string; platform: string; abilities: string[]; tools: Record<string, string | null> }

/** rewb-runner, paired: its URL and token, and what it said it can do. */
export class LocalRunner {
  hello: Hello | null = null
  /** files sent this session, by the worker's path (POST files answers their SHA-256) */
  private sent = new Map<string, { sha: string; size: number }>()

  constructor(public url: string, private token: string, private transport: Transport) {
    this.url = url.replace(/\/+$/, '')
  }

  private raw(method: string, path: string, body: Uint8Array | string | null, type?: string) {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}` }
    if (type) headers['Content-Type'] = type
    return this.transport(method, `${this.url}/runner/${path}`, headers, body)
  }

  /** One request; the answer has the original door's shape ({ ok, value } or { ok: false, error, hint }). */
  call(method: 'GET' | 'POST', path: string, body?: unknown): any {
    const bytes = body instanceof Uint8Array
    const { status, text } = this.raw(method, path, body === undefined ? null : bytes ? body : JSON.stringify(body),
      body === undefined ? undefined : bytes ? 'application/octet-stream' : 'application/json')
    let out: any
    try { out = JSON.parse(text) } catch {
      throw new BinqError(`The local runner answered ${status} to ${method} ${path} with something other than JSON`, 'Is the URL the runner printed?')
    }
    if (!out.ok) throw new BinqError(String(out.error), out.hint ?? undefined)
    return out.value
  }

  connect(): Hello {
    this.hello = this.call('GET', 'hello') as Hello
    return this.hello
  }

  allows(ability: string) { return !!this.hello?.abilities.includes(ability) }

  /** The file's SHA-256 at the runner, sending the bytes when the runner does not hold them yet. */
  file(path: string, bytes: Uint8Array): string {
    const known = this.sent.get(path)
    if (known && known.size === bytes.length && this.raw('HEAD', `files/${known.sha}`, null).status === 200) return known.sha
    const out = this.call('POST', 'files', bytes)
    this.sent.set(path, { sha: out.sha256, size: bytes.length })
    return out.sha256
  }
}

/** ninqlib/ops_evidence.py: static_base for ELF — where the file's first byte is mapped before the program is moved:
 *  the smallest p_vaddr − p_offset of the LOAD segments. Read from the program headers here, so the Rust crate does
 *  not need a new export for one number. */
export function elfStaticBase(data: Uint8Array): bigint {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length < 64 || v.getUint32(0) !== 0x7f454c46) throw new BinqError('Not an ELF file')
  const is64 = data[4] === 2, le = data[5] === 1
  const u16 = (o: number) => v.getUint16(o, le), u32 = (o: number) => v.getUint32(o, le)
  const u64 = (o: number) => v.getBigUint64(o, le)
  const phoff = is64 ? Number(u64(0x20)) : u32(0x1c)
  const phentsize = u16(is64 ? 0x36 : 0x2a), phnum = u16(is64 ? 0x38 : 0x2c)
  let best: bigint | null = null
  for (let i = 0; i < phnum; i++) {
    const at = phoff + i * phentsize
    if (at + phentsize > data.length || u32(at) !== 1) continue                 // PT_LOAD
    const offset = is64 ? u64(at + 8) : BigInt(u32(at + 4))
    const vaddr = is64 ? u64(at + 16) : BigInt(u32(at + 8))
    const base = vaddr - offset
    if (best === null || base < best) best = base
  }
  return best ?? 0n
}

/** debug.py: ARGS — the registers a call's arguments are passed in. */
export const ARGS: Record<string, string[]> = { x86_64: ['rdi', 'rsi', 'rdx', 'rcx', 'r8', 'r9'], arm64: Array.from({ length: 8 }, (_, i) => `x${i}`) }

/** debug.py: safe — numbers JavaScript cannot hold exactly (2**53 and up) go as hex text. */
export function safe(x: bigint): number | string {
  return x < 2n ** 53n ? Number(x) : hex(x)
}

const big = (x: unknown, what: string): bigint => {
  if (typeof x === 'bigint') return x
  if (typeof x === 'number' && Number.isInteger(x)) return BigInt(x)
  if (typeof x === 'string' && /^(0x[0-9a-f]+|\d+)$/i.test(x)) return BigInt(x)
  throw new BinqError(`${what}: ${JSON.stringify(x)} is not an address`)
}

const basename = (p: string) => p.split('/').pop() ?? p

/** One program under gdb at the runner, as debug.py's Session: the engine half here, the process half there. */
export class Debugger {
  /** the static address of each breakpoint set, by its runtime address */
  breakpoints = new Map<bigint, unknown>()

  constructor(public id: number, private local: LocalRunner, public binary: ElfBinary, public slide: bigint, private runnerPath: string) {}

  private ask(what: string, more: Record<string, unknown> = {}) { return this.local.call('POST', `debug/${this.id}`, { what, ...more }) }

  private register(name: string): bigint { return BigInt(this.ask('register', { name }) as string) }

  /** Session._step: break, continue, regs, arg, read, frames, value. `evaluate` works a plan out in the engine. */
  step(r: any, evaluate: (plan: any) => unknown): unknown {
    const what = r.what
    if (what === 'break') {
      const x = evaluate(r.plan)
      const at: string[] = []
      for (const item of Array.isArray(x) ? x : [x]) {
        // debug.py: a match (Hit) stops at its event, a function (Fn) at its start, anything else is an address.
        // Matches need event patterns (bin.calls, match.py), which the browser version does not have yet.
        if (item && typeof item === 'object' && !(item instanceof Fn)) throw new NotPorted('debug.breakAt', 'breakAt() on code matches needs event patterns (bin.calls), which the browser version does not have yet; a function or an address works')
        const address = item instanceof Fn ? BigInt(item.address) : big(item, 'breakAt()')
        this.ask('break', { address: hex(address + this.slide) })
        this.breakpoints.set(address + this.slide, null)
        at.push(hex(address))
      }
      if (!at.length) throw new BinqError('breakAt(): nothing to stop at (no matches)')
      return { at }
    }
    if (what === 'continue') return this.resume(r.seconds)
    const arch = this.binary.arch
    if (what === 'regs') return Object.fromEntries(ARGS[arch].map(n => [n, safe(this.register(n))]))
    if (what === 'arg') {
      const name = ARGS[arch]?.[r.n]
      if (!name) throw new BinqError(`arg(${r.n}): ${arch} passes ${ARGS[arch]?.length ?? 0} arguments in registers`)
      return safe(this.register(name))
    }
    if (what === 'read') return this.ask('read', { address: hex(big(r.address, 'read()')), size: Number(r.size) })
    if (what === 'frames') return this.ask('frames')
    if (what === 'value') throw new NotPorted('debug.value', 'value() reads a code match\'s holes, which needs the code index the browser version does not have yet; arg(n) and read() work')
    throw new BinqError(`debug: no step '${what}'`)
  }

  /** GdbSession.resume: the runner's raw stop, in the original's terms (static pc, image). gdb's function name stands
   *  in for the index's until the browser has one (they agree for a program with its symbols). */
  private resume(seconds?: number) {
    const s = this.ask('continue', seconds ? { seconds } : {}) as { reason: string; addr?: string | null; signal?: string; from?: string; func?: string; code?: number }
    if (s.reason === 'exited') return { reason: 'exited', code: s.code ?? 0, pc: null, fn: null }
    const out: Record<string, unknown> = { reason: s.reason, basis: 'observed' }
    if (s.signal) out.signal = s.signal
    const pc = s.addr ? BigInt(s.addr) : null
    if (s.from && s.from !== this.runnerPath) return { ...out, pc: pc === null ? null : hex(pc), image: basename(s.from), fn: s.func ?? null }
    return { ...out, pc: pc === null ? null : hex(pc - this.slide), image: basename(this.binary.path), fn: s.func ?? null }
  }

  stop() { try { this.ask('stop') } catch { /* the runner ended it already */ } }
}
