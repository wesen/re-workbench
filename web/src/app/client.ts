// The page's side of the worker protocol: request(method, path, body) is what app.js's api() was, over postMessage.
import type { BenchEvent, Method, Response } from '../worker/protocol'

export type Client = {
  request<T = any>(method: Method, path: string, body?: unknown): Promise<T>
  onEvent(fn: (e: BenchEvent) => void): () => void
}

export function createClient(worker: Worker): Client {
  let next = 1
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  const listeners = new Set<(e: BenchEvent) => void>()
  worker.onmessage = ({ data }: MessageEvent<Response | { event: BenchEvent }>) => {
    if ('event' in data) { for (const l of listeners) l(data.event); return }
    const p = pending.get(data.id)
    if (!p) return
    pending.delete(data.id)
    if (data.ok) p.resolve(data.value)
    else p.reject(Object.assign(new Error(data.error), { status: data.status }))
  }
  return {
    request(method, path, body) {
      const [p, q] = path.split('?')
      const query = Object.fromEntries(new URLSearchParams(q || ''))
      return new Promise((resolve, reject) => {
        const id = next++
        pending.set(id, { resolve, reject })
        worker.postMessage({ id, method, path: p, query, body })
      })
    },
    onEvent(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
  }
}

export const client = createClient(new Worker(new URL('../worker/bench.worker.ts', import.meta.url), { type: 'module' }))

/** This page's id: the worker's state events say which page caused them (as CLIENT in app.js). */
export const CLIENT = Math.random().toString(36).slice(2, 10)
