// cosplay-D probe: can do_ws (synchronous, called through the QuickJS door during eval) run a fresh Runner?
// Copy to web/src/test/probe.test.ts to run it; see 01-probe-sync-ws.md for what it showed.
import { beforeAll, describe, expect, it } from 'vitest'
import { testApp } from './live-helpers'
import { Runner } from '../worker/runner'
import type { App } from '../worker/app'

let app: App
beforeAll(async () => { app = testApp(); await app.ready; await app.run('state'); app.drain() })

describe('probe: a synchronous ws handler', () => {
  it('a fresh Runner run inside the door', async () => {
    const seen: any[] = []
    ;(app as any).ws = (name: string, r: any) => {
      seen.push(r.op)
      if (r.op === 'name') return name
      if (r.op === 'state') return app.stateNow(name)
      if (r.op === 'script') return app.workspaces.read(name)
      if (r.op === 'run') {
        const source = app.workspaces.read(name)
        const r2 = new Runner(app as any, name)
        const out = r2.run(source, app.overlay(name), null, 0)
        ;(app as any).runinfo.set(name, Object.fromEntries(['body', 'reads', 'binds', 'slices', 'keys', 'effects', 'ids', 'selectors', 'producers'].map(k => [k, (out as any)[k]])))
        return { problem: out.problem, errors: Object.fromEntries(Object.entries(out.tiles).filter(([, t]: any) => t.error).map(([k, t]: any) => [k, t.error])) }
      }
      throw new Error('no op ' + r.op)
    }
    const a = await app.eval('state', 'return workspace.name()')
    const b = await app.eval('state', 'return workspace.run()')
    const c = await app.eval('state', 'return [workspace.script().length, Object.keys(workspace.state()).sort()]')
    // all of it in one snippet: the eval's own host is untouched by the fresh Runner's run
    const d = await app.eval('state', 'const a = workspace.name(); const r = workspace.run(); return [a, r.problem, Object.keys(workspace.state()).length, workspace.script().length]')
    console.log('name =>', JSON.stringify(a))
    console.log('run =>', JSON.stringify(b).slice(0, 300))
    console.log('script/state =>', JSON.stringify(c).slice(0, 300))
    console.log('one eval, all ops =>', JSON.stringify(d).slice(0, 300))
    console.log('ops', seen)
    expect(d.value[0]).toBe('state')
    expect(seen).toContain('run')
  }, 120000)
})
