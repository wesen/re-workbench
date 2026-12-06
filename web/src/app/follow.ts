// The worker's events that are about the page rather than one workspace's cache (app.js poll(): open, workspaces):
// the agent (or eval) opened or made a workspace, so the list is fetched again and the page shows it.
import { benchApi } from './benchApi'
import { client } from './client'
import { pageReaction } from './events'
import { openWorkspace } from './actions'
import type { AppDispatch } from './store'

export function followEvents(dispatch: AppDispatch): () => void {
  return client.onEvent(e => {
    const r = pageReaction(e)
    if (r.info) dispatch(benchApi.util.invalidateTags(['Info']))
    if (r.open) void dispatch(openWorkspace(r.open))
  })
}
