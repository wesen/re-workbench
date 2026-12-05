// review-r2 probe: inside eval(), can do_ws('run') re-run the bench on the runner whose QuickJS context is executing
// the snippet (the original's app.run(name, force=True) does that), or only on a fresh Runner? And does a door
// handler that returns a Promise reach the snippet as a value? Run as web/src/test/zz-review-r2-probe.test.ts, then removed.
import { describe, expect, it } from 'vitest'
import { testApp } from './live-helpers'
import { Runner } from '../worker/runner'

describe('review-r2 probe: nested run inside eval', () => {
  it('same runner', async () => {
    const app: any = testApp()
    await app.ready
    app.ws = (name: string, r: any) => {
      if (r.op !== 'run') throw new Error('probe: only run')
      const out = app.runner(name).run(app.workspaces.read(name), app.overlay(name), null, null)
      return { problem: out.problem, tiles: Object.keys(out.tiles).length }
    }
    let answer: any, thrown: any
    try { answer = await app.eval('files', "log('before'); const r = workspace.run(); log('after'); return r") } catch (e) { thrown = e }
    console.log('same runner: answer =', JSON.stringify(answer)?.slice(0, 400), 'thrown =', String(thrown).slice(0, 300))
  })

  it('fresh runner', async () => {
    const app: any = testApp()
    await app.ready
    app.ws = (name: string, r: any) => {
      const out = new Runner(app, name).run(app.workspaces.read(name), app.overlay(name), null, null)
      return { problem: out.problem, tiles: Object.keys(out.tiles).length }
    }
    const answer = await app.eval('files', "log('before'); const r = workspace.run(); log('after'); return r")
    console.log('fresh runner: answer =', JSON.stringify(answer).slice(0, 400))
  })

  it('a door handler that returns a Promise', async () => {
    const app: any = testApp()
    await app.ready
    app.ws = async (_name: string, _r: any) => ({ problem: null })
    const answer = await app.eval('files', 'return workspace.run()')
    console.log('async ws: answer =', JSON.stringify(answer).slice(0, 300))
  })
})
