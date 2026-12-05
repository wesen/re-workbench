// TEMPORARY probe (cosplay-C, turn 1): can a host callback made from inside one QuickJS runtime synchronously
// create and run a second runtime, and call into a third (shared) one? Deleted before the commit.
import { beforeAll, expect, it } from 'vitest'
import { Js, loadQuickJS } from '../worker/qjs'
import { tools } from '../worker/tools'

beforeAll(async () => { await loadQuickJS() })

it('nests a runtime inside a host callback', () => {
  const inner = { ran: 0, toolsRead: null as any, second: null as any }
  const outer = new Js({})
  outer.addCallable('__host', (text: string) => {
    inner.ran++
    // a shared Tools call from inside the callback
    inner.toolsRead = tools().bench("import { ui } from 'ninq/ui'\nexport default ui.bench('t', {})")
    // a second runtime, run to completion, from inside the callback
    const second = new Js({})
    let seen: any = null
    second.addCallable('__inner', (t: string) => { seen = t; return JSON.stringify({ ok: true }) })
    second.exec('globalThis.__x = __inner("from second")')
    inner.second = { x: second.get('__x'), seen }
    second.dispose()
    return JSON.stringify({ ok: true, value: 7 })
  })
  outer.exec('globalThis.__r = JSON.parse(__host("hi"))')
  expect(outer.get('__r')).toEqual({ ok: true, value: 7 })
  expect(inner.ran).toBe(1)
  expect(inner.toolsRead.found).toBe(true)
  expect(inner.second).toEqual({ x: "{\"ok\":true}", seen: "from second" })
  outer.dispose()
})

it('nests a promise job of the inner runtime inside the callback', () => {
  const outer = new Js({})
  outer.addCallable('__host', () => {
    const second = new Js({})
    second.exec('globalThis.__p = 1')
    second.exec('Promise.resolve().then(() => { globalThis.__p = 2 })')
    second.runJobs()
    const v = second.get('__p')
    second.dispose()
    return String(v)
  })
  outer.exec('globalThis.__r = __host()')
  expect(outer.get('__r')).toBe('2')
  outer.dispose()
})
