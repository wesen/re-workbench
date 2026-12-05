// The page ⇄ worker protocol: the same routes as server.py Handler.api, carried by postMessage instead of HTTP.

export type Method = 'GET' | 'POST' | 'PUT'

/** page → worker */
export type Request = { id: number; method: Method; path: string; query?: Record<string, string>; body?: unknown }

/** worker → page: the answer to one request */
export type Response =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; status: 400 | 404 | 500; error: string }

/** worker → page: something changed (what GET /api/events returns, one event at a time) */
export type BenchEvent = { seq: number; type: string; time: number; name?: string; [k: string]: unknown }
export type EventMessage = { event: BenchEvent }

export class BinqError extends Error {
  constructor(message: string, public hint?: string, public status: 400 | 404 = 400) { super(message) }
}
