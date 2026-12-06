// Where the page keeps the agent's key (REWB-006). The original reads ANTHROPIC_API_KEY from its environment; a page
// has none, so the person gives the key in the sidebar. It is kept in sessionStorage (gone when the tab closes), or in
// localStorage when the person asks to remember it, and sent to the worker again when the page starts. The worker
// sends it only to the Messages API.
import { client } from './client'
import type { AgentSettings } from './benchApi'

const KEY = 'rewb.agent'
export type Saved = { key: string | null; model: string | null; provider: 'anthropic' | 'mock' | 'none'; remember: boolean }

export function loadSaved(): Saved | null {
  for (const store of [sessionStorage, localStorage]) {
    try { const s = store.getItem(KEY); if (s) return JSON.parse(s) as Saved } catch { /* private mode, or not JSON */ }
  }
  return null
}

export function save(s: Saved) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s))
    if (s.remember) localStorage.setItem(KEY, JSON.stringify(s))
    else localStorage.removeItem(KEY)
  } catch { /* private mode: the key lasts as long as the worker */ }
}

export function forget() {
  try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY) } catch { /* nothing kept */ }
}

/** what the worker is told: the provider follows the key unless the mock was chosen */
export function settingsOf(s: Saved): AgentSettings {
  return { key: s.key, model: s.model, provider: s.provider === 'mock' ? 'mock' : s.key ? 'anthropic' : 'none' }
}

/** At start: the worker gets the saved key before the page's first request asks for the info. */
export function restoreAgent() {
  const s = loadSaved()
  if (s) client.request('POST', 'agent/config', settingsOf(s)).catch(() => { /* the sidebar shows "not connected" */ })
}
