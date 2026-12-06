// The page (index.html + the top of app.js): top bar, banners, drawers, dock, overlays; the URL hash (#name?nav=fn@0x…),
// the keyboard (the bench's ui.keys, Alt+←/→, Ctrl+Z), and which workspace is open.
import { useEffect, useRef, useState } from 'react'
import { Store } from '../shared/ninq'
import { useAppDispatch, useAppSelector, selectBench, selectLocal, selectName, selectView, store } from '../app/store'
import { useBenchQuery, useInfoQuery } from '../app/benchApi'
import { openWorkspace, sendActions, toast, undo } from '../app/actions'
import { page } from '../app/pageSlice'
import { Dock } from './Dock'
import { Swatches } from './Swatches'
import { HistoryMenu, LookMenu, StoreMenu, RunnerMenu, TilesMenu } from './Menus'
import { PresetsDialog } from './PresetsDialog'
import { ScriptPanel } from './ScriptPanel'
import { AgentPanel } from './AgentPanel'

// --- the URL: the workspace and where its cursors are -------------------------------------------------------------
const cursorNames = (bench: any) => ['nav', ...Object.entries<any>(bench?.slices || {}).filter(([k, v]) => v.cursor && k !== 'nav').map(([k]) => k)]
function hashOf(name: string | null, bench: any, local: any) {
  const parts: string[] = []
  for (const k of cursorNames(bench)) {
    const c = local[k]
    if (c && (c.fn || c.address)) parts.push(`${k}=${encodeURIComponent(c.fn || '')}${c.address ? '@' + c.address : ''}`)
  }
  return '#' + encodeURIComponent(name || '') + (parts.length ? '?' + parts.join('&') : '')
}
function parseHash(h = location.hash) {
  const [name, q = ''] = h.slice(1).split('?')
  const at: Record<string, { fn: string | null; address: string | null }> = {}
  for (const part of q.split('&').filter(Boolean)) {
    const [k, v = ''] = part.split('=')
    const [fn, address] = decodeURIComponent(v).split('@')
    at[k] = { fn: fn || null, address: address || null }
  }
  return { name: decodeURIComponent(name), at }
}
function goToActions(at: ReturnType<typeof parseHash>['at']) {
  const s = store.getState(), bench = selectBench(s), local = selectLocal(s)
  const acts: any[] = []
  for (const [k, c] of Object.entries(at)) {
    const now = local[k]
    if (!now || !cursorNames(bench).includes(k)) continue
    if ((c.fn && c.fn !== now.fn) || (c.address && c.address !== now.address))
      acts.push({ type: `${k}/goto`, ...(c.fn ? { fn: c.fn } : {}), ...(c.address ? { address: c.address } : {}) })
  }
  return acts
}

// --- keys ---------------------------------------------------------------------------------------------------------
type Combo = { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; key: string }
const combo = (e: KeyboardEvent): Combo => ({ ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, key: e.key.length === 1 ? e.key.toLowerCase() : e.key })
function matches(spec: string, c: Combo) {
  const parts = spec.split('+').map(p => p.trim())
  const key = parts.pop()!
  const mods = new Set(parts.map(p => p.toLowerCase()))
  const k = key.length === 1 ? key.toLowerCase() : key
  if (k !== c.key) return false
  for (const m of ['ctrl', 'alt', 'meta'] as const) if (mods.has(m) !== c[m]) return false
  if (mods.has('shift') && !c.shift) return false
  if (!mods.has('shift') && c.shift && key.length !== 1) return false
  return true
}

export function App() {
  const d = useAppDispatch()
  const info = useInfoQuery()
  const [notKeptSeen, setNotKeptSeen] = useState(false)
  const name = useAppSelector(selectName)
  const bench = useBenchQuery(name!, { skip: !name })
  const b = useAppSelector(selectBench)
  const local = useAppSelector(selectLocal)
  const pg = useAppSelector(s => s.page)
  const [menu, setMenu] = useState<null | 'tiles' | 'history' | 'look' | 'store' | 'runner'>(null)
  const pendingAt = useRef<ReturnType<typeof parseHash>['at'] | null>(null)

  // open the workspace in the URL, or the first one
  useEffect(() => {
    if (!info.data || name) return
    const want = parseHash()
    const names = info.data.workspaces.map((w: any) => w.name)
    pendingAt.current = want.at
    d(openWorkspace(names.includes(want.name) ? want.name : names[0]))
  }, [info.data, name, d])
  useEffect(() => {
    const onHash = () => {
      const h = parseHash()
      if (h.name && h.name !== store.getState().page.name) { pendingAt.current = h.at; d(openWorkspace(h.name)) }
      else d(sendActions(goToActions(h.at)))
    }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [d])
  // once the bench is there: the cursors the URL asked for; then keep the URL up to date
  useEffect(() => {
    if (!b) return
    if (pendingAt.current) { d(sendActions(goToActions(pendingAt.current))); pendingAt.current = null }
    const h = hashOf(name, b, local)
    if (h !== location.hash) history.replaceState(null, '', h)
  }, [b, local, name, d])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const s = store.getState(), bench = selectBench(s)
      if ((e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]') || !bench) return
      if (e.key === 'Escape') { setMenu(null); d(page.actions.modal(null)); return }
      const c = combo(e)
      for (const [spec, templates] of Object.entries<any[]>(bench.keys || {})) {
        if (matches(spec, c)) { e.preventDefault(); d(sendActions(templates.map(tpl => Store.fill(tpl, {}, selectView(s))))); return }
      }
      const focus = s.page.focus
      if (matches('Alt+ArrowLeft', c)) { e.preventDefault(); d(sendActions([{ type: `${focus}/back` }])) }
      else if (matches('Alt+ArrowRight', c)) { e.preventDefault(); d(sendActions([{ type: `${focus}/forward` }])) }
      else if ((c.ctrl || c.meta) && c.key === 'z') { e.preventDefault(); d(undo(c.shift)) }
      else if ((c.ctrl || c.meta) && c.key === 'y') { e.preventDefault(); d(undo(true)) }
    }
    const click = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.menu')) setMenu(null) }
    addEventListener('keydown', down); document.addEventListener('click', click)
    return () => { removeEventListener('keydown', down); document.removeEventListener('click', click) }
  }, [d])

  const toggleMenu = (m: typeof menu) => setMenu(menu === m ? null : m)
  const errs = b ? Object.values<any>(b.tiles).filter(t => t.error).length : 0
  const working = b ? Object.values<any>(b.tiles).filter(t => t.status === 'loading' || t.status === 'stale').length : 0
  const status = pg.busy || bench.isFetching ? 'working…' : b ? [`${Object.keys(b.tiles).length} tiles · ${b.ms} ms`, working && `${working} working`, errs && `${errs} with errors`, pg.note].filter(Boolean).join(' · ') : ''
  const nav = local[pg.focus] || local.nav || {}
  const where = nav.fn || nav.address ? `${pg.focus !== 'nav' ? `${pg.focus}: ` : ''}${nav.fn || '?'}${nav.address ? ' @ ' + nav.address : ''}` : ''
  const last = pg.toasts[pg.toasts.length - 1]
  const workspaces = info.data?.workspaces || []

  const copyLink = async () => {
    const url = location.origin + location.pathname + hashOf(name, b, local)
    try { await navigator.clipboard.writeText(url); d(toast('Copied a link to this bench, at its cursors.', true)) } catch { d(toast(url, true)) }
  }

  return (
    <>
      <header className="top">
        <div className="brand">ninq <span>bench</span></div>
        <label className="wsel"><span className="sr">Workspace</span>
          <select id="ws" aria-label="Workspace" value={name ?? ''} onChange={e => d(openWorkspace(e.target.value))}>
            {workspaces.map((w: any) => <option key={w.name} value={w.name}>{w.title || w.name}</option>)}
          </select>
        </label>
        <button type="button" id="new" className="btn" onClick={() => d(page.actions.modal('presets'))}>New</button>
        <div className="title"><b id="title">{b?.title ?? '…'}</b><span id="status" className="status">{status}</span></div>
        <span id="where" className="where" title="The cursor (nav): synced tiles follow it. Alt+← and Alt+→ go back and forward">{where}</span>
        <div className="grp" role="group" aria-label="History">
          <button type="button" id="undo" className="btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!b?.history?.undo} onClick={() => d(undo(false))}>↶</button>
          <button type="button" id="redo" className="btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!b?.history?.redo} onClick={() => d(undo(true))}>↷</button>
          <div className="menu"><button type="button" id="history-btn" className="btn" aria-haspopup="true" aria-expanded={menu === 'history'} onClick={() => toggleMenu('history')}>History</button>{menu === 'history' && name && <HistoryMenu />}</div>
        </div>
        <div className="menu"><button type="button" id="look-btn" className="btn" aria-haspopup="true" aria-expanded={menu === 'look'} onClick={() => toggleMenu('look')}>Look</button>{menu === 'look' && <LookMenu />}</div>
        <div className="menu"><button type="button" id="store-btn" className="btn" aria-haspopup="true" aria-expanded={menu === 'store'} title="What runs where, what each tile reads, who changed what" onClick={() => toggleMenu('store')}>Store</button>{menu === 'store' && name && <StoreMenu />}</div>
        <div className="menu"><button type="button" id="runner-btn" className="btn" aria-haspopup="true" aria-expanded={menu === 'runner'} title="The local runner: gdb and other programs a browser cannot run" onClick={() => toggleMenu('runner')}>Runner{info.data?.runner?.paired ? ' ●' : ''}</button>{menu === 'runner' && <RunnerMenu runner={info.data?.runner} />}</div>
        <button type="button" id="copy-link" className="btn" title="Copy a link to this bench, at its cursors" onClick={copyLink}>Link</button>
        <button type="button" id="toggle-script" className="btn" aria-pressed={pg.script} onClick={() => d(page.actions.toggle('script'))}>Script</button>
        <div className="menu"><button type="button" id="tiles-btn" className="btn" aria-haspopup="true" aria-expanded={menu === 'tiles'} onClick={() => toggleMenu('tiles')}>Tiles</button>{menu === 'tiles' && <TilesMenu close={() => setMenu(null)} />}</div>
        <button type="button" id="rerun" className="btn" title="Run the script again from scratch" onClick={() => name && d(openWorkspace(name, true))}>Run</button>
        <button type="button" id="toggle-agent" className="btn primary" aria-pressed={pg.agent} onClick={() => d(page.actions.toggle('agent'))}>Agent</button>
      </header>
      {info.data?.storage?.kind === 'memory' && !notKeptSeen && <div className="replay notkept" id="notkept"><b>Not kept</b> · {info.data.storage.why ?? 'Workspaces are lost on reload.'}{' '}
        <button type="button" className="btn" aria-label="Dismiss" onClick={() => setNotKeptSeen(true)}>×</button></div>}
      {b?.replay && <div className="replay" id="replay"><b>Replay</b> · this bench needs what the browser does not have yet ({(b.replay.missing || []).slice(0, 6).join(', ')}{(b.replay.missing || []).length > 6 ? ', …' : ''}): its tiles are recordings of the Python original. State, layout, selection, cursors, undo and paged views are live.</div>}
      {b?.problem && <div id="problem" className="problem">{b.problem}</div>}
      {bench.error && <div id="problem" className="problem">{(bench.error as any).error}</div>}
      <main className="body">
        <ScriptPanel bench={b} hidden={!pg.script} />
        <Dock />
        <AgentPanel hidden={!pg.agent} />
      </main>
      <div id="drop" className="drop" hidden />
      <div id="ghost" className="ghost" hidden />
      {pg.modal === 'presets' && <PresetsDialog />}
      {last && <div id="toast" className={'toast' + (last.info ? ' info' : '')} onClick={() => d(page.actions.dismiss(last.id))}>{last.text}</div>}
      <Swatches />
    </>
  )
}
