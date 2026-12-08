// RTK Query over the worker protocol. The cache holds what the worker sent (a bench per workspace); events from the
// worker (tiles finished, state changed elsewhere) are folded into the cache entry while it is subscribed.
import { createApi, type BaseQueryFn } from '@reduxjs/toolkit/query/react'
import type { Method } from '../worker/protocol'
import type { Action } from '../shared/ninq'
import { client, CLIENT } from './client'
import { acceptInto, mergeTiles, showInto } from './bench'
import { page } from './pageSlice'
import { entryReaction } from './events'

type Args = { method?: Method; path: string; body?: unknown }
type Err = { status: number; error: string }

const workerBaseQuery: BaseQueryFn<Args | string, unknown, Err> = async (args) => {
  const a = typeof args === 'string' ? { path: args } : args
  try {
    return { data: await client.request(a.method ?? 'GET', a.path, a.body) }
  } catch (e: any) {
    return { error: { status: e.status ?? 500, error: e.message } }
  }
}

const enc = encodeURIComponent

export const benchApi = createApi({
  reducerPath: 'bench',
  baseQuery: workerBaseQuery,
  tagTypes: ['Info', 'History', 'Blame', 'Bench', 'Agent'],
  endpoints: b => ({
    info: b.query<any, void>({ query: () => 'info', providesTags: ['Info'] }),

    // GET ws/<name>: the bench, kept up to date by the worker's events (events.ts: what app.js poll() did with them)
    bench: b.query<any, string>({
      query: name => `ws/${enc(name)}`,
      providesTags: (_r, _e, name) => [{ type: 'Bench', id: name }],
      async onCacheEntryAdded(name, { updateCachedData, cacheDataLoaded, cacheEntryRemoved, dispatch, getState }) {
        await cacheDataLoaded.catch(() => {})
        let reloading = false
        const reload = () => {                  // once for a burst of events (an eval brings eval, state and script)
          if (reloading) return
          reloading = true
          setTimeout(() => {
            reloading = false
            if ((getState() as any).page.name === name) dispatch(benchApi.endpoints.reload.initiate(name))
            else dispatch(benchApi.util.invalidateTags([{ type: 'Bench', id: name }]))   // no subscriber: dropped, fetched when opened
          }, 0)
        }
        const off = client.onEvent(e => {
          const rev = benchApi.endpoints.bench.select(name)(getState() as any).data?.rev ?? 0
          const r = entryReaction(e, name, rev, CLIENT)
          if (r.tiles || r.state) updateCachedData(d => {
            if (r.state) { d.state = e.state; d.rev = e.rev }
            if (r.tiles) mergeTiles(d, e.tiles as any, e.gen as number)
          })
          if (r.note && (getState() as any).page.name === name) dispatch(page.actions.note(r.note))
          if (r.reload) reload()
        })
        await cacheEntryRemoved
        off()
      },
    }),

    // GET ws/<name> again (an event says the script runs again): shown as a run's result, keeping tiles that finished late
    reload: b.mutation<any, string>({
      query: name => `ws/${enc(name)}`,
      async onQueryStarted(name, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled
        dispatch(benchApi.util.updateQueryData('bench', name, d => showInto(d, data)))
      },
    }),

    // run the script again from scratch (the Run button)
    rerun: b.mutation<any, string>({
      query: name => `ws/${enc(name)}?force=1`,
      async onQueryStarted(name, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled
        dispatch(benchApi.util.updateQueryData('bench', name, d => showInto(d, data)))
      },
    }),

    // POST ws/<name>/dispatch: the page already applied the actions (pageSlice.inflight); this is the answer
    dispatch: b.mutation<any, { name: string; actions: Action[] }>({
      query: ({ name, actions }) => ({ method: 'POST', path: `ws/${enc(name)}/dispatch`, body: { actions, client: CLIENT } }),
      invalidatesTags: ['History', 'Blame'],
    }),
    undo: b.mutation<any, { name: string; redo: boolean }>({
      query: ({ name, redo }) => ({ method: 'POST', path: `ws/${enc(name)}/${redo ? 'redo' : 'undo'}`, body: { client: CLIENT } }),
      invalidatesTags: ['History', 'Blame'],
    }),
    restore: b.mutation<any, { name: string; n: number }>({
      query: ({ name, n }) => ({ method: 'POST', path: `ws/${enc(name)}/restore`, body: { n, client: CLIENT } }),
      invalidatesTags: ['History', 'Blame'],
    }),
    // PUT ws/<name>/script: the person's edit; the answer is the bench run again
    saveScript: b.mutation<any, { name: string; source: string }>({
      query: ({ name, source }) => ({ method: 'PUT', path: `ws/${enc(name)}/script`, body: { source } }),
      invalidatesTags: ['History', 'Info'],
      async onQueryStarted({ name }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled
        dispatch(benchApi.util.updateQueryData('bench', name, d => showInto(d, data)))
      },
    }),
    // POST workspaces: a new workspace from a preset, a script (an opened file), or blank
    create: b.mutation<{ name: string }, { name: string; preset?: string | null; source?: string | null }>({
      query: body => ({ method: 'POST', path: 'workspaces', body }),
      invalidatesTags: ['Info'],
    }),
    // POST storage/reset (not in server.py): the kept workspaces are removed; the page reloads (REWB-003)
    resetStorage: b.mutation<{ cleared: boolean }, void>({
      query: () => ({ method: 'POST', path: 'storage/reset', body: {} }),
    }),
    refresh: b.mutation<any, { name: string; ids: string[] }>({
      query: ({ name, ids }) => ({ method: 'POST', path: `ws/${enc(name)}/refresh`, body: { ids } }),
    }),
    prefetch: b.mutation<any, { name: string; actions: Action[] }>({
      query: ({ name, actions }) => ({ method: 'POST', path: `ws/${enc(name)}/prefetch`, body: { actions } }),
    }),

    // GET ws/<name>/script (an addition to server.py's routes): the script as the worker has it now. Keyed by the
    // state's rev and the run's gen too, so the Script drawer fetches it again when an action rewrote its .state({…}).
    script: b.query<string, { name: string; rev: number; gen: number }>({
      query: ({ name }) => `ws/${enc(name)}/script`,
      transformResponse: (r: any) => r.script,
      keepUnusedDataFor: 0,
    }),
    // the agent's log (server.py: GET agent?since=). The whole log first; then, on each 'agent' event, what came after
    // the last entry the cache has (app.js pollAgent). Entries are appended in seq order, so a late answer adds nothing twice.
    agent: b.query<AgentLog, void>({
      query: () => 'agent?since=0',
      providesTags: ['Agent'],
      async onCacheEntryAdded(_, { updateCachedData, cacheDataLoaded, cacheEntryRemoved, getCacheEntry }) {
        try { await cacheDataLoaded } catch { return }
        let busy = false, again = false
        const pull = async () => {
          if (busy) { again = true; return }
          busy = true
          try {
            do {
              again = false
              const since = getCacheEntry().data?.entries.at(-1)?.seq ?? 0
              const out = await client.request('GET', `agent?since=${since}`) as AgentLog
              updateCachedData(d => {
                const last = d.entries.at(-1)?.seq ?? 0
                d.entries.push(...out.entries.filter(e => e.seq > last))
                d.status = out.status; d.agent = out.agent; d.workspace = out.workspace; d.target = out.target
              })
            } while (again)
          } catch { /* the next event tries again */ } finally { busy = false }
        }
        const off = client.onEvent(e => { if (e.type === 'agent') void pull() })
        await cacheEntryRemoved
        off()
      },
    }),
    agentSend: b.mutation<{ status: string }, { message: string; workspace: string | null; mode: string }>({
      query: body => ({ method: 'POST', path: 'agent', body }),
    }),
    agentStop: b.mutation<{ stopping: boolean }, void>({ query: () => ({ method: 'POST', path: 'agent/stop', body: {} }) }),
    agentReset: b.mutation<{ ok: boolean }, void>({ query: () => ({ method: 'POST', path: 'agent/reset', body: {} }), invalidatesTags: ['Agent'] }),
    // POST agent/config (not in server.py, whose agent reads its key from the environment): the key and the model
    agentConfig: b.mutation<AgentInfo, AgentSettings>({
      query: body => ({ method: 'POST', path: 'agent/config', body }),
      invalidatesTags: ['Agent', 'Info'],
    }),
    // POST runner/config (the port's): pair with the local runner, or forget it (REWB-007)
    runnerConfig: b.mutation<any, { url: string | null; token?: string | null }>({
      query: body => ({ method: 'POST', path: 'runner/config', body }),
      invalidatesTags: ['Info'],
    }),
    history: b.query<any, string>({ query: name => `ws/${enc(name)}/history?limit=40`, providesTags: ['History'], keepUnusedDataFor: 0 }),
    blame: b.query<any, string>({ query: name => `ws/${enc(name)}/blame`, providesTags: ['Blame'], keepUnusedDataFor: 0 }),
  }),
})

/** After a dispatch/undo/restore answer: the cache takes the server's state (if newer) and any tiles. */
export function acceptAnswer(name: string, out: any) {
  return benchApi.util.updateQueryData('bench', name, d => acceptInto(d, out))
}

export type AgentInfo = { provider: 'anthropic' | 'mock' | 'none'; model: string; ready: boolean; status: string; why: string | null }
export type AgentEntry = { seq: number; kind: 'user' | 'text' | 'eval' | 'result' | 'status' | 'error'; time: number; [k: string]: any }
export type AgentLog = { status: 'idle' | 'running'; workspace: string | null; target: string | null; entries: AgentEntry[]; agent: AgentInfo }
export type AgentSettings = { key?: string | null; model?: string | null; provider?: 'anthropic' | 'mock' | 'none' | null }

export const { useInfoQuery, useBenchQuery, useHistoryQuery, useBlameQuery, useScriptQuery, useAgentQuery } = benchApi
