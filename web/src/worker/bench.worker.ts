/// <reference lib="webworker" />
// The bench worker: what the Python server was. One App per tab (D8); requests are handled one at a time in order
// of arrival, like the server's per-workspace lock, so actions apply in the order the page sent them. Queued work
// (pending tiles, refreshes) runs between requests, one piece per macrotask.
import { App } from './app'
import { route } from './router'
import { goldenOf, mountBrowser } from './bundle'
import { BinqError, type Request, type Response } from './protocol'
import { MemoryDisk, OpfsDisk, ReadOnlyDisk, type Disk } from './disk'
import rewbUrl from './wasm/rewb_wasm.wasm?url'

const wasm = async () => (await fetch(rewbUrl)).arrayBuffer()

/** Where this tab keeps the workspaces (REWB-003): OPFS, if this tab holds the lock 'rewb-state'. Another tab that has
 *  it keeps writing; this one starts from what is kept and keeps its changes in memory. A reload's new worker may
 *  start before the old one has let the lock go, so it waits a little for it. */
async function storage(): Promise<Disk> {
  const opfs = await OpfsDisk.open()
  if (!opfs) return new MemoryDisk('This browser does not let the page keep files here (no origin-private file system, as in some private windows): workspaces are lost on reload. Download a script to keep it.')
  if (!navigator.locks) return opfs
  const held = await new Promise<boolean>(resolve => {
    navigator.locks.request('rewb-state', { signal: AbortSignal.timeout(2000) }, () => {
      resolve(true)
      return new Promise<void>(() => {})                 // held for as long as this worker lives
    }).catch(() => resolve(false))                         // timed out: another tab holds it
  })
  return held ? opfs : new ReadOnlyDisk(opfs, 'Another tab has the workspaces open, so changes in this tab are not kept. Close the other tab and reload this one to keep them.')
}

// Requests are handled one at a time, in order; the agent's evals join the same chain (REWB-006), so an eval never
// runs in the middle of a request, while the agent's model calls (network) leave the chain free.
let chain: Promise<unknown> = Promise.resolve()
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn)
  chain = p.then(() => undefined, () => undefined)
  return p
}

const app = new App({ mount: mountBrowser, golden: goldenOf, wasm, disk: storage, serial, schedule: run => setTimeout(run, 0) })
const post = (m: Response | { event: unknown }) => (self as unknown as Worker).postMessage(m)
app.listeners.add(event => post({ event }))

self.onmessage = (e: MessageEvent<Request>) => {
  const r = e.data
  void serial(async () => {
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
