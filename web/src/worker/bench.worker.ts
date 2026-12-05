/// <reference lib="webworker" />
// The bench worker: what the Python server was. One App per tab (D8); requests are handled one at a time in order
// of arrival, like the server's per-workspace lock, so actions apply in the order the page sent them. Queued work
// (pending tiles, refreshes) runs between requests, one piece per macrotask.
import { App } from './app'
import { route } from './router'
import { goldenOf, mountBrowser } from './bundle'
import { BinqError, type Request, type Response } from './protocol'
import rewbUrl from './wasm/rewb_wasm.wasm?url'

const wasm = async () => (await fetch(rewbUrl)).arrayBuffer()
const app = new App({ mount: mountBrowser, golden: goldenOf, wasm, schedule: run => setTimeout(run, 0) })
const post = (m: Response | { event: unknown }) => (self as unknown as Worker).postMessage(m)
app.listeners.add(event => post({ event }))

let chain: Promise<void> = Promise.resolve()
self.onmessage = (e: MessageEvent<Request>) => {
  const r = e.data
  chain = chain.then(async () => {
    try {
      post({ id: r.id, ok: true, value: await route(app, r) })
    } catch (err) {
      const be = err instanceof BinqError
      const message = be ? err.message + (err.hint ? `\n${err.hint}` : '') : `ninq problem: ${(err as Error)?.message ?? err}`
      if (!be) console.error(err)
      post({ id: r.id, ok: false, status: be ? err.status : 500, error: message })
    }
  })
}
