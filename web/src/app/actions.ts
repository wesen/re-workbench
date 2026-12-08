// app.js's dispatch(), open(), undo(): the page applies an action at once (it goes into page.inflight, and
// selectLocal shows it), then sends it; answers are applied in the order the actions were sent.
import { Store, type Action } from '../shared/ninq'
import { benchApi, acceptAnswer } from './benchApi'
import { noteOf, showInto } from './bench'
import { page } from './pageSlice'
import { reduceAll, selectBench, selectLocal, type AppDispatch, type RootState } from './store'

type Thunk<R = void> = (dispatch: AppDispatch, getState: () => RootState) => R

let chain: Promise<unknown> = Promise.resolve()
/** For tests: resolves when every dispatch sent so far has been answered. */
export const settled = () => chain

export const toast = (text: string, info?: boolean): Thunk => d => {
  const a = d(page.actions.toast(text, info))
  setTimeout(() => d(page.actions.dismiss(a.payload.id)), info ? 2200 : 6000)
}

export const sendActions = (actions: (Action | null | undefined | false)[]): Thunk => (d, get) => {
  const acts = actions.filter(Boolean) as Action[]
  const s = get(), bench = selectBench(s), name = s.page.name
  if (!acts.length || !bench || !name) return
  const before = selectLocal(s)
  let next
  try { next = reduceAll(bench, before, acts) } catch (e: any) { d(toast(e.message)); return }
  const changed = Store.diff(before, next)
  if (!changed.length) return
  d(page.actions.send(acts))
  const rerun = Store.touches(changed, bench.reads || []).length > 0
  d(page.actions.note(rerun ? 'running…' : ''))
  chain = chain.then(async () => {
    const res = await d(benchApi.endpoints.dispatch.initiate({ name, actions: acts }))
    // The worker applied the actions whatever the page shows now: the workspace's cache entry takes the answer. What
    // belongs to the open workspace (its in-flight list, emptied when another one was opened; the note) only if it
    // is still open. (app.js returned early here: it kept no cache of a workspace it had left.)
    const here = get().page.name === name
    if (here) d(page.actions.answered())
    if ('error' in res) { if (here) d(toast((res.error as any).error ?? String(res.error))); return }
    d(acceptAnswer(name, res.data))
    if (here) d(page.actions.note(noteOf(res.data)))
  })
}

export const openWorkspace = (name: string, force = false): Thunk<Promise<void>> => async (d, get) => {
  if (!name) return
  d(page.actions.open(name))
  if (force) {
    const res = await d(benchApi.endpoints.rerun.initiate(name))
    if ('error' in res) d(toast((res.error as any).error))
    return
  }
  // the bench query is subscribed by the component that shows it (useBenchQuery); nothing else to do here
  void get
}

const answer = (name: string, res: any): Thunk => (d, get) => {
  const here = get().page.name === name
  if ('error' in res) { if (here) d(toast(res.error.error ?? String(res.error))); return }
  d(acceptAnswer(name, res.data))
  if (here) d(page.actions.note(noteOf(res.data)))
}

export const undo = (redo: boolean): Thunk<Promise<void>> => async (d, get) => {
  const name = get().page.name
  if (!name) return
  d(answer(name, await d(benchApi.endpoints.undo.initiate({ name, redo }))))
}

export const restore = (n: number): Thunk<Promise<void>> => async (d, get) => {
  const name = get().page.name
  if (!name) return
  d(answer(name, await d(benchApi.endpoints.restore.initiate({ name, n }))))
}

/** A whole bench the worker sent outside of a query (a tray's Apply): shown as a run's result. */
export const showBench = (bench: any): Thunk => (d, get) => {
  const name = get().page.name
  if (name) d(benchApi.util.updateQueryData('bench', name, x => showInto(x, bench)))
}

/** Save the script (the bench runs again with it). */
export const saveScript = (source: string): Thunk<Promise<boolean>> => async (d, get) => {
  const name = get().page.name
  if (!name) return false
  const res: any = await d(benchApi.endpoints.saveScript.initiate({ name, source }))
  if ('error' in res) { d(toast(res.error.error ?? String(res.error))); return false }
  d(page.actions.note(res.data?.problem ? 'saved: the script has a problem' : 'saved and ran'))
  return true
}

/** A new workspace from a preset, or blank (app.js presetsDialog): a free name, then open it. */
export const createWorkspace = (wanted: string, preset: string | null, source: string | null = null): Thunk<Promise<void>> => async (d, get) => {
  const info: any = benchApi.endpoints.info.select()(get() as any).data
  const taken = new Set<string>((info?.workspaces || []).map((w: any) => w.name))
  const base = wanted.trim() || (preset ? preset.replace(/^[a-z]-/, '') : 'scratch')
  let n = base, i = 2
  while (taken.has(n)) n = `${base}-${i++}`
  const res: any = await d(benchApi.endpoints.create.initiate({ name: n, preset, ...(source !== null ? { source } : {}) }))
  if ('error' in res) { d(toast(res.error.error ?? String(res.error))); return }
  d(page.actions.modal(null))
  await d(openWorkspace(res.data.name))
}

/** A script file the person opened becomes a new workspace, named after the file (REWB-003, judge F8: import). */
export const openScriptFile = (file: File, wanted = ''): Thunk<Promise<void>> => async d => {
  const text = await file.text()
  const fromFile = file.name.replace(/\.(m?js|txt)$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64)
  await d(createWorkspace(wanted.trim() || fromFile || 'opened', null, text))
}

/** The script as a file the browser downloads (REWB-003, judge F8: export). */
export function downloadScript(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }))
  const a = document.createElement('a')
  a.href = url; a.download = `${name}.js`
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Start over: the worker clears what it keeps, and the page loads again (which seeds the presets). */
export const startOver = (): Thunk<Promise<void>> => async d => {
  const res: any = await d(benchApi.endpoints.resetStorage.initiate())
  if ('error' in res) { d(toast(res.error.error ?? String(res.error))); return }
  location.hash = ''
  location.reload()
}
