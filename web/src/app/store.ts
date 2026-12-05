import { configureStore, createSelector } from '@reduxjs/toolkit'
import { setAutoFreeze } from 'immer'
import { useDispatch, useSelector, type TypedUseSelectorHook } from 'react-redux'
import { benchApi } from './benchApi'
import { page } from './pageSlice'
import { Store, type Action, type State } from '../shared/ninq'

// The original widgets (legacy/) extend some tile values in place when the page asks for more (log pages, tree
// children), as app.js did with S.bench. Frozen cache objects would make that throw, so freezing is off until those
// widgets are React components that keep their extra pages in a slice of their own.
setAutoFreeze(false)

export const store = configureStore({
  reducer: { [benchApi.reducerPath]: benchApi.reducer, page: page.reducer },
  // tile values are large: the dev-only checks walk the whole state on every action
  middleware: gdm => gdm({ serializableCheck: false, immutableCheck: false }).concat(benchApi.middleware),
})

export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch
export const useAppDispatch: () => AppDispatch = useDispatch
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector

// --- selectors ---------------------------------------------------------------------------------------------------
export const selectName = (s: RootState) => s.page.name
export const selectBench = (s: RootState): any => (s.page.name ? benchApi.endpoints.bench.select(s.page.name)(s).data : undefined)
const selectInflight = (s: RootState) => s.page.inflight

export const idsOf = (bench: any): string[] => bench?.ids ?? Object.keys(bench?.tiles || {})

export function reduceAll(bench: any, state: State, actions: Action[]): State {
  const ids = idsOf(bench)
  for (const a of actions) state = Store.reduce(state, a, bench.slices || {}, { ids })
  return { ...state, layout: Store.normalize(state.layout, ids, state.closed || []) }
}

/** The page's state: the worker's, with the actions it hasn't answered yet applied on top (app.js rebase()). */
export const selectLocal = createSelector([selectBench, selectInflight], (bench, inflight): State => {
  let st: State = bench?.state || {}
  for (const acts of inflight) { try { st = reduceAll(bench, st, acts) } catch { /* the worker will say */ } }
  return st
})

/** The state as tiles see it: s.derived (the script's selectors) and s.tiles (their values). */
export const selectView = createSelector([selectLocal, selectBench], (local, bench) => {
  const values: Record<string, unknown> = {}
  for (const [id, t] of Object.entries<any>(bench?.tiles || {})) values[id] = t.bound !== undefined ? undefined : t.value
  return Store.derive(local, bench?.selectors || [], values)
})
