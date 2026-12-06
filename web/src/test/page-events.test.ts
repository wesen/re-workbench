// The page follows the worker as app.js poll() did (REWB-002): the decisions (events.ts) as a table, then the real
// store, RTK Query and thunks against an App in this process (the client mocked: requests go through router.ts).
import { describe, expect, it, vi, beforeAll } from 'vitest'
import { entryReaction, pageReaction } from '../app/events'
import type { BenchEvent } from '../worker/protocol'

const requests: string[] = []
vi.mock('../app/client', async () => {
  const { testApp } = await import('./live-helpers')
  const { route } = await import('../worker/router')
  const app = testApp()
  let id = 0
  const client = {
    request(method: string, path: string, body?: unknown) {
      const [p, q] = path.split('?')
      requests.push(`${method} ${path}`)
      return route(app, { id: ++id, method: method as any, path: p, query: Object.fromEntries(new URLSearchParams(q || '')), body })
    },
    onEvent(fn: (e: any) => void) { app.listeners.add(fn); return () => { app.listeners.delete(fn) } },
  }
  return { client, CLIENT: 'page-test' }
})

const ev = (type: string, more: Record<string, unknown> = {}): BenchEvent => ({ seq: 1, time: 0, type, name: 'a', ...more })

describe('what the page does with an event (app.js poll())', () => {
  it('state from elsewhere: takes it if newer; reloads when the script runs again', () => {
    expect(entryReaction(ev('state', { client: 'x', rev: 3, changed: ['params.n'], by: 'agent' }), 'a', 2, 'me'))
      .toEqual({ tiles: true, state: true, reload: false, note: 'agent changed params' })
    expect(entryReaction(ev('state', { client: 'x', rev: 3, rerun: 'script', changed: [] }), 'a', 2, 'me').reload).toBe(true)
    expect(entryReaction(ev('state', { client: 'x', rev: 2, rerun: 'script' }), 'a', 2, 'me'))
      .toEqual({ tiles: true, state: false, reload: false, note: null })                  // not newer
  })
  it("state from this page: its own answer brings it", () => {
    expect(entryReaction(ev('state', { client: 'me', rev: 9, rerun: 'script' }), 'a', 2, 'me'))
      .toEqual({ tiles: false, state: false, reload: false, note: null })
  })
  it('another workspace: nothing for this entry', () => {
    expect(entryReaction(ev('eval', { name: 'b' }), 'a', 0, 'me').reload).toBe(false)
  })
  it('a script written by someone else, or an eval: reload', () => {
    expect(entryReaction(ev('script', { by: 'agent' }), 'a', 0, 'me').reload).toBe(true)
    expect(entryReaction(ev('script', { by: 'person' }), 'a', 0, 'me').reload).toBe(false)
    expect(entryReaction(ev('eval', { by: 'person' }), 'a', 0, 'me').reload).toBe(true)
  })
  it('tiles: merged', () => {
    expect(entryReaction(ev('tiles', { tiles: {} }), 'a', 0, 'me').tiles).toBe(true)
  })
  it('open and workspaces: the list again, and the workspace shown', () => {
    expect(pageReaction(ev('open', { name: 'b' }))).toEqual({ open: 'b', info: true })
    expect(pageReaction(ev('workspaces'))).toEqual({ open: null, info: true })
    expect(pageReaction(ev('state'))).toEqual({ open: null, info: false })
  })
})

// A script that reads a parameter at script level: changing it runs the script again (rerun 'script').
const READS_N = `import { ui } from 'ninq/ui'
const n = param.slider('n', { value: 1, min: 1, max: 9 })
export default ui.bench('Reads n', { said: ui.note('n is ' + n.value) })
`

describe('the page store against the worker', () => {
  let store: typeof import('../app/store').store
  let benchApi: typeof import('../app/benchApi').benchApi
  let actions: typeof import('../app/actions')
  let page: typeof import('../app/pageSlice').page
  let client: any
  beforeAll(async () => {
    ;({ store } = await import('../app/store'))
    ;({ benchApi } = await import('../app/benchApi'))
    ;({ page } = await import('../app/pageSlice'))
    actions = await import('../app/actions')
    ;({ client } = await import('../app/client') as any)
    const { followEvents } = await import('../app/follow')
    followEvents(store.dispatch)                              // main.tsx does this for the page
    for (const name of ['wsa', 'wsb']) await client.request('POST', 'workspaces', { name, source: READS_N })
  })
  const bench = (name: string) => benchApi.endpoints.bench.select(name)(store.getState()).data
  const until = async (ok: () => boolean, what: string) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 10))
    if (!ok()) throw new Error(`timed out waiting for ${what}`)
  }

  it("keeps a workspace's answer when another one was opened before it came (Codex finding 1)", async () => {
    store.dispatch(page.actions.open('wsa'))
    const sub = store.dispatch(benchApi.endpoints.bench.initiate('wsa'))
    await sub
    expect(bench('wsa').state.params?.n ?? 1).toBe(1)
    store.dispatch(actions.sendActions([{ type: 'params/set', name: 'n', value: 4 }]))
    store.dispatch(page.actions.open('wsb'))                 // switch before the answer
    await actions.settled()
    await until(() => bench('wsa')?.state?.params?.n === 4, "wsa's state with n = 4")
    expect(bench('wsa').tiles.said.value).toBe('n is 4')     // the answer's run (rerun 'script' brings the bench)
    expect(store.getState().page.inflight).toEqual([])       // wsb's list was not touched
    sub.unsubscribe()
  })

  it('reloads the open bench when an eval changes what its script reads (Codex finding 2)', async () => {
    store.dispatch(page.actions.open('wsb'))
    const sub = store.dispatch(benchApi.endpoints.bench.initiate('wsb'))
    await sub
    expect(bench('wsb').tiles.said.value).toBe('n is 1')
    const before = requests.filter(r => r === 'GET ws/wsb').length
    await client.request('POST', 'ws/wsb/eval', { code: "workspace.dispatch({ type: 'params/set', name: 'n', value: 7 })" })
    await until(() => bench('wsb')?.tiles?.said?.value === 'n is 7', 'the bench run again with n = 7')
    expect(requests.filter(r => r === 'GET ws/wsb').length).toBe(before + 1)   // one reload for the burst of events
    sub.unsubscribe()
  })

  it('drops the entry of a workspace that is not open, so it is fetched when opened', async () => {
    store.dispatch(page.actions.open('wsb'))
    const sub = store.dispatch(benchApi.endpoints.bench.initiate('wsa'))      // cached, not open
    await sub
    sub.unsubscribe()
    await client.request('POST', 'ws/wsa/eval', { code: "workspace.dispatch({ type: 'params/set', name: 'n', value: 2 })" })
    await until(() => bench('wsa') === undefined, "wsa's entry dropped")
  })

  it('serves the script as actions rewrote it, for the Script drawer (c1rz)', async () => {
    const before = (await client.request('GET', 'ws/wsb/script')).script
    await client.request('POST', 'ws/wsb/dispatch', { actions: [{ type: 'params/set', name: 'n', value: 8 }], client: 'other' })
    const after = (await client.request('GET', 'ws/wsb/script')).script
    expect(after).not.toBe(before)
    expect(after).toMatch(/\bn: 8\b/)
  })

  it('opens a workspace the agent opened, and fetches the list again', async () => {
    const info = store.dispatch(benchApi.endpoints.info.initiate())      // the page holds the list (useInfoQuery)
    await info
    const before = requests.filter(r => r === 'GET info').length
    const out = await client.request('POST', 'ws/wsb/eval', { code: "workspaces.open('wsa')" })
    expect(out.error).toBeUndefined()
    await until(() => store.getState().page.name === 'wsa', 'wsa open')
    await until(() => requests.filter(r => r === 'GET info').length > before, 'the list fetched again')
    info.unsubscribe()
  })
})
