// Pairing the page with the local runner (REWB-007 design doc §4). When the runner serves the app it prints
// http://127.0.0.1:PORT/#runner=<token>: the token is taken from the fragment (which is never sent to a server), kept in
// sessionStorage, and removed from the address bar before the page reads its hash as a workspace name. A page served
// elsewhere is paired from the Runner menu. A runner makes a new token each time it starts, so nothing is kept
// beyond the tab.
import { client } from './client'

const KEY = 'rewb.runner'
export type Pairing = { url: string; token: string }

export function takeFromHash(): Pairing | null {
  const m = /^#runner=([A-Za-z0-9_-]+)$/.exec(location.hash)
  if (!m) return null
  history.replaceState(null, '', location.pathname + location.search)
  return { url: location.origin, token: m[1] }
}

export function loadPairing(): Pairing | null {
  try { const s = sessionStorage.getItem(KEY); return s ? JSON.parse(s) as Pairing : null } catch { return null }
}

export function savePairing(p: Pairing | null) {
  try { if (p) sessionStorage.setItem(KEY, JSON.stringify(p)); else sessionStorage.removeItem(KEY) } catch { /* private mode */ }
}

/** At start, before the page's first request: the worker pairs again (it is new after every reload). */
export function restoreRunner() {
  const fresh = takeFromHash()
  if (fresh) savePairing(fresh)
  const p = fresh ?? loadPairing()
  if (p) client.request('POST', 'runner/config', p).catch(() => { /* the Runner menu says it is not paired */ })
}
