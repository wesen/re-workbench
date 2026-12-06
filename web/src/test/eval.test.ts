// P1: eval() in the worker: POST ws/<name>/eval runs a snippet after the workspace's script (bench.py: Runner.eval).
// The answer's shape is the original's: value, logs, changed, evidence, and for a failure error; a snippet whose
// workspace script failed runs alone (note), or fails with the script problem too (scriptProblem).
import { beforeAll, describe, expect, it } from 'vitest'
import { testApp } from './live-helpers'
import { BinqError } from '../worker/protocol'
import { route } from '../worker/router'
import type { App } from '../worker/app'

let app: App
const ok = (r: Record<string, any>) => Object.keys(r).sort()
const ANSWER = ['changed', 'evidence', 'logs', 'ms', 'value']

beforeAll(async () => {
  app = testApp()
  await app.ready
  for (const name of ['firmware', 'files', 'scan', 'state']) { await app.run(name); app.drain() }
}, 300000)

describe('eval() after the workspace script', () => {
  it('gives the value of the last expression', async () => {
    const out = await app.eval('firmware', 'at.value * 2')
    expect(out.value).toBe(4240 * 2)
    expect(ok(out)).toEqual(ANSWER)
    expect(out.logs).toEqual([])
    expect(out.changed).toEqual([])
    expect(out.evidence).toBeNull()
    expect(typeof out.ms).toBe('number')
  })

  it('sees the script\'s top-level names, both consts and imports', async () => {
    expect((await app.eval('firmware', 'return image.segments.length')).value).toBe(3)
    expect((await app.eval('firmware', 'return typeof src.file')).value).toBe('function')
    // a name the script declared with const, and a parameter it declared with param.*()
    expect((await app.eval('files', 'return which.value')).value).toBe('logo.png')
    expect((await app.eval('scan', 'return scan.signatures().length')).value).toBe(19)
  })

  it('runs the bench\'s own slice state', async () => {
    const out = await app.eval('state', 'return Object.keys(ui.state()).sort()')
    expect(out.value).toEqual(['events', 'layout', 'nav', 'settings', 'tasks'])
    expect((await app.eval('state', 'return ui.state().tasks[0].title')).value).toBe('Decode the ESC/P-R header')
  })

  it('collects what the code logs', async () => {
    const out = await app.eval('firmware', 'log("first", { n: 2 }); log(3); return at.value')
    expect(out.value).toBe(4240)
    expect(out.logs).toEqual(['first {"n":2}', '3'])
  })

  it('answers with evidence when the code works something out', async () => {
    const out = await app.eval('firmware', 'report({ n: 1 }); return 2')
    expect(out.value).toBe(2)
    expect(out.evidence).toEqual({ basis: 'static', assumes: [] })
  })

  it('runs a workspace that has not run yet', async () => {
    const out = await app.eval('capture', 'return typeof src.file')      // never run in this test file
    expect(out.value).toBe('function')
    expect(out.evidence).toBeNull()
  })

  it('returns an undefined value as null', async () => {
    expect((await app.eval('firmware', 'return undefined')).value).toBeNull()
    expect((await app.eval('firmware', 'return null')).value).toBeNull()
    expect((await app.eval('firmware', 'const x = 1')).value).toBeNull()
  })
})

describe('eval() that fails', () => {
  it('reports the error, with the snippet\'s line', async () => {
    const out = await app.eval('firmware', 'throw new Error("boom")')
    expect(out.error).toBe('boom\n  at eval:1')
    expect(ok(out)).toEqual(['changed', 'error', 'logs'])
    expect(out.logs).toEqual([])
    expect(out.changed).toEqual([])
    expect('value' in out).toBe(false)
  })

  it('keeps what the code logged before it failed', async () => {
    const out = await app.eval('firmware', 'log("before"); throw new Error("after")')
    expect(out.logs).toEqual(['before'])
    expect(out.error).toBe('after\n  at eval:1')
  })

  it('throws when the code is not JavaScript', async () => {
    await expect(app.eval('firmware', 'let =')).rejects.toThrow(/^The code does not parse: /)
  })

  it('throws for a workspace that is not there', async () => {
    await expect(app.eval('no-such-bench', 'return 1')).rejects.toThrow(BinqError)
    await expect(app.eval('no-such-bench', 'return 1')).rejects.toThrow("There is no workspace 'no-such-bench'")
  })
})

describe('eval() on a bench that needs the engine', () => {
  it('still answers, and says the script did not run', async () => {
    await app.run('strings'); app.drain()
    expect(app.replays.has('strings')).toBe(true)                        // replayed: the engine has no rows.sort yet
    const out = await app.eval('strings', 'return 1 + 1')
    expect(out.value).toBe(2)
    expect(out.note).toMatch(/^The workspace script failed, so this ran without it: /)
  })
})

describe('eval() when the workspace script fails', () => {
  beforeAll(async () => {
    await app.create('broken-bench', null, null)
    app.workspaces.write('broken-bench', "import { ui } from 'ninq/ui'\nthrow new Error('bad script')\nexport default ui.bench('x', {})\n")
  })

  it('runs the code alone and says so', async () => {
    const out = await app.eval('broken-bench', 'log("hi"); return 1 + 1')
    expect(out.value).toBe(2)
    expect(out.logs).toEqual(['hi'])
    expect(out.note).toBe('The workspace script failed, so this ran without it: bad script\n  at broken-bench.js:2')
    expect(ok(out)).toEqual(['changed', 'logs', 'ms', 'note', 'value'])   // the original's note answer has no evidence
  })

  it('gives both problems when the code fails too', async () => {
    const out = await app.eval('broken-bench', 'throw new Error("boom")')
    expect(out.error).toBe('boom\n  at broken-bench.js:2')
    expect(out.scriptProblem).toBe('bad script\n  at broken-bench.js:2')
    expect(ok(out)).toEqual(['error', 'logs', 'scriptProblem'])
  })
})

describe('the eval event and the route', () => {
  it('emits eval {name, by: person}', async () => {
    await app.eval('firmware', 'return 1')
    const e = app.events[app.events.length - 1]
    expect(e.type).toBe('eval')
    expect(e.name).toBe('firmware')
    expect(e.by).toBe('person')
  })

  it('does not keep the eval in the workspace\'s last run', async () => {
    const before = app.runners.get('firmware')!.last
    await app.eval('firmware', 'return 99')
    expect(app.runners.get('firmware')!.last).toBe(before)
    const again = await app.run('firmware')
    expect(again.problem).toBeNull()
  })

  it('does not make a live bench replayed when the snippet needs an op the worker lacks', async () => {
    // (found by the blind judge of cosplay round 1: the snippet's missing op stayed in the host's engine.missing, and
    // the next forced run switched firmware to its recording.) Any op the worker does not have will do here.
    await app.run('firmware')
    const out = await app.eval('firmware', "return bin('demo:proto').refs('main').run()")
    expect(out.error).toMatch(/is not in the browser version yet/)
    await app.run('firmware', true)
    expect(app.replays.has('firmware')).toBe(false)
  })

  it('answers POST ws/<name>/eval with the answer', async () => {
    const out = await route(app, { id: 1, method: 'POST', path: 'ws/firmware/eval', body: { code: 'return at.value' } })
    expect((out as any).value).toBe(4240)
  })

  it('is not another method', async () => {
    await expect(route(app, { id: 1, method: 'GET', path: 'ws/firmware/eval' })).rejects.toThrow('No API GET /ws/firmware/eval')
  })
})
