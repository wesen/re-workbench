// What the page does with the worker's events: app.js poll() (1297-1330), decided per event. The original kept one
// workspace; this page keeps a cache entry per workspace (benchApi), so an event is judged for the entry it names.
// Pure functions: the cache listener (benchApi.ts) and the page-level listener (follow.ts) act on what they return.
import type { BenchEvent } from '../worker/protocol'

/** What an entry's cache does with an event about its workspace. */
export type EntryReaction = {
  /** finished tiles to merge (tiles events; and state events, which carry tiles too) */
  tiles: boolean
  /** a newer state from elsewhere to take */
  state: boolean
  /** the bench must be fetched again: the script runs again (poll(): reload = true) */
  reload: boolean
  /** the status note, for the open workspace */
  note: string | null
}

const NONE: EntryReaction = { tiles: false, state: false, reload: false, note: null }

/** poll()'s branches for one event and the cache entry of workspace `name` (its `rev`), seen from page `client`. */
export function entryReaction(e: BenchEvent, name: string, rev: number, client: string): EntryReaction {
  if (e.name !== name) return NONE
  if (e.type === 'tiles') return { ...NONE, tiles: true }
  if (e.type === 'state') {
    if (e.client === client) return NONE                       // this page's own answer brings it (actions.ts)
    const newer = e.rev === undefined || (e.rev as number) > rev
    const parts = [...new Set(((e.changed as string[]) || []).map(x => x.split('.')[0]))].join(', ')
    return { tiles: true, state: newer, reload: newer && e.rerun === 'script', note: newer ? `${e.by} changed ${parts}` : null }
  }
  if (e.type === 'script' && e.by !== 'person') return { ...NONE, reload: true }   // written by the agent or eval
  if (e.type === 'eval') return { ...NONE, reload: true }
  return NONE
}

/** What the page does with an event that is about no cache entry in particular. */
export type PageReaction = { open: string | null; info: boolean }

export function pageReaction(e: BenchEvent): PageReaction {
  if (e.type === 'open') return { open: e.name as string, info: true }        // poll(): loadInfo(), then open(name)
  if (e.type === 'workspaces') return { open: null, info: true }
  if (e.type === 'runner') return { open: null, info: true }                 // paired with the local runner (REWB-007)
  return { open: null, info: false }
}
