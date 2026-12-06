// REWB-007: the worker with the real local runner. The runner (runner/, Go) is built and started here; the worker
// reaches it through a synchronous transport, as in the browser (there: synchronous XHR; here: curl, because node has
// no synchronous HTTP). debug() on demo:proto then gives the stops the original's e-debugger run recorded, with the
// breakpoint given as an address (a code-match breakpoint needs the engine's index, not in the browser yet).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testApp } from './live-helpers'
import { elfStaticBase, type Transport } from '../worker/local'
import type { App } from '../worker/app'

const REPO = new URL('../../../', import.meta.url).pathname
const has = (tool: string) => { try { execFileSync('sh', ['-c', `command -v ${tool}`]); return true } catch { return false } }
const ready = process.platform === 'linux' && process.arch === 'x64' && has('go') && has('gdb') && has('curl')

const curl: Transport = (method, url, headers, body) => {
  const args = ['-s', '-S', '-w', '\n%{http_code}', url]
  if (method === 'HEAD') args.push('-I', '-o', '/dev/null')
  else args.push('-X', method)
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`)
  if (body !== null) args.push('--data-binary', '@-')
  const out = execFileSync('curl', args, { input: body === null ? undefined : Buffer.from(body as any), maxBuffer: 64 << 20 }).toString()
  const i = out.lastIndexOf('\n')
  return { status: Number(out.slice(i + 1)), text: out.slice(0, i) }
}

const DEBUG = `
const proto = bin('demo:proto')
return debug(proto, { stdin: ui.fixture('proto-frames.bin') }, d => {
  d.breakAt(0x138c)
  const out = []
  for (let i = 0; i < 10; i++) {
    const s = d.continue()
    if (s.reason !== 'breakpoint') { out.push({ stop: s.reason, code: s.code ?? null }); break }
    const cmd = s.arg(0), n = s.arg(2)
    out.push({ stop: 'dispatch', at: s.pc, cmd: '0x' + cmd.toString(16), n, payload: n ? s.read(s.arg(1), n) : '' })
  }
  return out
})`

let app: App
let dir = '', url = '', token = ''
let proc: ChildProcess | null = null

describe.skipIf(!ready)('the worker with the local runner', () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rewb-runner-'))
    execFileSync('go', ['build', '-o', join(dir, 'rewb-runner'), './cmd/rewb-runner'], { cwd: REPO + 'runner' })
    proc = spawn(join(dir, 'rewb-runner'), ['--port', '0', '--allow', 'debug', '--state', join(dir, 'state')])
    let out = ''
    await new Promise<void>((resolve, reject) => {
      proc!.stdout!.on('data', b => { out += b; if (/token: +\S+/.test(out)) resolve() })
      proc!.on('exit', code => reject(new Error(`the runner exited (${code}): ${out}`)))
      setTimeout(() => reject(new Error('the runner printed no token: ' + out)), 20000)
    })
    url = out.match(/on (http:\/\/127\.0\.0\.1:\d+)/)![1]
    token = out.match(/token: +(\S+)/)![1]
    app = testApp({ transport: curl })
    await app.ready
    await app.run('files'); app.drain()
  }, 120000)

  afterAll(() => { proc?.kill(); if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('without a runner, debug() says what it needs (and the bench would be replayed)', async () => {
    const out = await app.eval('files', DEBUG)
    expect(String(out.error)).toContain('local runner')
  }, 60000)

  it('refuses a wrong token with the runner\'s own words', async () => {
    await expect(app.configureRunner({ url, token: 'wrong' })).rejects.toThrow(/token is missing or wrong/)
    expect(app.runnerInfo()).toEqual({ paired: false })
  })

  it('pairs, and says what the runner may do', async () => {
    const info = await app.configureRunner({ url, token })
    expect(info).toMatchObject({ paired: true, url, abilities: ['debug'], platform: 'linux/amd64' })
    expect(app.info().runner).toMatchObject({ paired: true })
  })

  it('debug() under the runner gives the stops of the original\'s e-debugger run', async () => {
    const rec = JSON.parse(readFileSync(new URL('../../../golden/ws/debugger.json', import.meta.url), 'utf8'))
    const out = await app.eval('files', DEBUG)
    expect(out.error).toBeUndefined()
    expect(out.value).toEqual(rec.full.tiles.stops.value)
  }, 60000)

  it('breakAt() takes a function (bin.fn, REWB-004) and stops at its start; a code match is not here yet', async () => {
    const out = await app.eval('files', `
const proto = bin('demo:proto')
return debug(proto, { stdin: ui.fixture('proto-frames.bin') }, d => {
  const set = d.breakAt(proto.fn('dispatch'))
  const s = d.continue()
  return { set, reason: s.reason, pc: s.pc, fn: s.fn, cmd: s.arg(0) }
})`)
    expect(out.error).toBeUndefined()
    // the first frame the program reads is command 0x1 (golden/ws/debugger.json); dispatch's first argument
    expect(out.value).toMatchObject({ reason: 'breakpoint', fn: 'dispatch', cmd: 1 })
    expect(out.value.set.at).toEqual([out.value.pc])
    const match = await app.eval('files', `
const proto = bin('demo:proto')
return debug(proto, {}, d => d.breakAt(proto.fn('frame_done').calls(code.call('dispatch', $.cmd, $.payload, $.n))))`)
    expect(String(match.error)).toMatch(/^'fn\.calls' is not in the browser version yet/)   // event patterns (match.py)
  }, 60000)

  it('reads the static base from the program headers (a PIE starts at 0)', () => {
    const data = new Uint8Array(readFileSync(new URL('../../../golden/bundle/state/demos/fe9684b7c5a7/proto', import.meta.url)))
    expect(elfStaticBase(data)).toBe(0n)
  })
})
