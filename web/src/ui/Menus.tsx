// The top bar's menus: Tiles, History, Look, Store (app.js renderTilesMenu, showHistory, lookMenu, showStore).
import { Store } from '../shared/ninq'
import { useAppDispatch, useAppSelector, selectBench, selectLocal, selectName, selectView } from '../app/store'
import { useState } from 'react'
import { benchApi, useBlameQuery, useHistoryQuery } from '../app/benchApi'
import { loadPairing, savePairing, type Pairing } from '../app/runnerPairing'
import { restore, sendActions } from '../app/actions'
import { PALETTES, lookNow, paint8, tileSlot } from '../legacy/bridge'

const ago = (t: number) => { const x = Math.round(Date.now() / 1000 - t); return x < 60 ? `${x}s` : x < 3600 ? `${Math.round(x / 60)}m` : `${Math.round(x / 3600)}h` }

export function TilesMenu({ close }: { close: () => void }) {
  const bench = useAppSelector(selectBench), local = useAppSelector(selectLocal)
  const d = useAppDispatch()
  const shown = new Set(Store.leaves(local.layout))
  const look = lookNow()
  return (
    <div id="tiles-menu" className="pop">
      <div className="lab">Tiles in this bench</div>
      {Object.values<any>(bench?.tiles || {}).map(t => (
        <button key={t.id} type="button" data-id={t.id} data-on={shown.has(t.id)} onClick={() => { close(); d(sendActions([{ type: shown.has(t.id) ? 'layout/close' : 'layout/open', id: t.id }])) }}>
          <span style={{ color: paint8(tileSlot(t, look), look) || 'var(--mute)' }}>{shown.has(t.id) ? '●' : '○'}</span> {t.title} <span className="muted">{t.kind}</span>
        </button>
      ))}
      <div className="sep" /><div className="lab">Closed tiles come back on the right. Ask the agent to add new ones.</div>
    </div>
  )
}

export function HistoryMenu() {
  const name = useAppSelector(selectName)!
  const { data, error, isLoading } = useHistoryQuery(name)
  const d = useAppDispatch()
  if (isLoading) return <div id="history-menu" className="pop wide"><div className="lab">Loading…</div></div>
  if (error) return <div id="history-menu" className="pop wide"><div className="lab">{(error as any).error}</div></div>
  const what = (h: any) => h.kind === 'do' || h.kind === 'event' ? (h.actions || []).map((a: any) => a.type + (a.items ? ` ×${a.items}` : a.status ? ` ${a.status}` : '')).join(', ')
    : h.kind === 'script' ? `script: ${h.op}` : `${h.kind} #${h.of}`
  return (
    <div id="history-menu" className="pop wide">
      <div className="lab">Changes to this workspace, newest first. ↺ puts the bench back as it was after that step (you can undo that too).</div>
      {data.history.length ? data.history.map((h: any) => (
        <div key={h.n} className={'hist' + (h.undone ? ' undone' : '') + (h.kind === 'event' ? ' bg' : '')}>
          <span className={'pill ' + (h.by === 'agent' ? 'agent' : '')}>{h.by}</span>
          <span className="what">{what(h)}{h.why ? <i className="why">{h.why}</i> : null}</span>
          <span className="muted">{ago(h.time)}</span>
          {h.kind === 'do' ? <button type="button" className="restore" title="Back to the bench as it was after this step" aria-label={`Back to step ${h.n}`}
            onClick={e => { e.stopPropagation(); d(restore(h.n)) }}>↺</button> : <span />}
        </div>
      )) : <div className="lab">Nothing yet.</div>}
    </div>
  )
}

export function LookMenu() {
  const d = useAppDispatch()
  const local = useAppSelector(selectLocal)
  useAppSelector(selectBench)
  const look = lookNow()
  const set = (patch: Record<string, unknown>) => d(sendActions([{ type: 'look/set', ...patch }]))
  const radios = (field: 'by' | 'palette' | 'tint', opts: [string, React.ReactNode][]) => (
    <div className="lrow" role="radiogroup" aria-label={field}>
      {opts.map(([v, label]) => <label key={v}><input type="radio" name={`look-${field}`} value={v} checked={look[field] === v} onChange={() => set({ [field]: v })} /> {label}</label>)}
    </div>
  )
  const strip = (n: string) => <span className="strip">{PALETTES[n].map(c => <i key={c} style={{ background: c }} />)}</span>
  return (
    <div id="look-menu" className="pop look">
      <div className="lab">Color tiles by</div>{radios('by', [['auto', 'auto'], ['cursor', 'cursor'], ['kind', 'kind'], ['function', 'function'], ['none', 'none']])}
      <div className="lab">Palette</div>{radios('palette', Object.keys(PALETTES).map(k => [k, <>{k} {strip(k)}</>]))}
      <div className="lab">How much color</div>{radios('tint', [['edge', 'edge'], ['header', 'header'], ['body', 'body']])}
      <div className="sep" /><label className="lcheck"><input type="checkbox" checked={!!look.names} onChange={e => set({ names: e.target.checked })} /> Same color for a function's name in every tile</label>
      <div className="sep" /><button type="button" onClick={() => d(sendActions([{ type: 'look/set', palette: null, tint: null, by: null, names: null },
        ...Object.keys(local.look?.colors || {}).map(id => ({ type: 'look/color', id, color: null }))]))}>Back to the script's look</button>
      <div className="lab">auto colors by cursor when the bench has more than one, else by kind. Click a tab's dot for one tile.</div>
    </div>
  )
}

export function StoreMenu() {
  const name = useAppSelector(selectName)!
  const bench = useAppSelector(selectBench), local = useAppSelector(selectLocal), view0 = useAppSelector(selectView)
  const { data: blame = {} } = useBlameQuery(name)
  const st = bench?.store
  if (!st) return <div id="store-menu" className="pop wide store"><div className="lab">Run the bench first.</div></div>
  const who = (path: string) => {
    const b = Object.entries<any>(blame).find(([k]) => k === path || k.startsWith(path + '.'))
    return b ? <>{b[1].by} · {b[1].types.join(', ')}{b[1].why ? <> · <i>{b[1].why}</i></> : null} · {ago(b[1].time)} ago</> : <span className="muted">not changed yet</span>
  }
  const table = (head: string[], rows: React.ReactNode[][]) => rows.length
    ? <table className="t mini"><thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>
    : <div className="lab">none</div>
  const slices: [string, any][] = [['nav', { kind: 'cursor', runs: 'page + worker', persist: true, scope: 'bench' }], ...Object.entries<any>(st.slices).filter(([k]) => k !== 'nav')]
  return (
    <div id="store-menu" className="pop wide store">
      <div className="lab">Where each piece runs. Reducers and selectors are pure, so they run here and in the worker; the script, builders, effects and producers run in the worker.</div>
      <h4>Slices</h4>{table(['slice', 'kind', 'runs', 'kept', 'last change'], slices.map(([k, v]) => [<b>{k}</b>,
        <>{v.kind}{v.reducers?.length ? <span className="muted"> {v.reducers.join(', ')}</span> : null}</>, v.runs,
        v.scope === 'project' ? 'project (every bench)' : v.persist === false ? 'memory' : 'script', who(k)]))}
      <h4>Selectors</h4>{table(['s.derived', 'runs', 'now'], Object.entries<any>(st.selectors).map(([k, v]) => [<b>{k}</b>, v.runs, <code>{(JSON.stringify(view0.derived?.[k]) ?? '').slice(0, 120)}</code>]))}
      <h4>Tiles</h4>{table(['tile', 'built', 'worked out', 'reads', 'status'], Object.entries<any>(st.tiles).map(([k, v]) => {
        const t = bench.tiles[k] || {}
        return [<b>{k}</b>, v.built, v.computed, (t.reads || v.reads || []).join(', ') || '—', <>{t.status || ''}{t.tags?.length ? <span className="muted"> {t.tags.join(' ')}</span> : null}</>]
      }))}
      <h4>In the worker</h4>{table(['what', 'runs'], [...Object.keys(st.effects).map(k => [<>effect for <b>{k}</b></>, 'worker, before the reducers']),
        ...Object.keys(st.producers).map(k => [<>producer for the feed <b>{k}</b></>, `worker · ${local.running?.[k] || 'idle'}`]),
        [<>the script <span className="muted">reads {(st.script.reads || []).join(', ') || 'nothing of the state'}</span></>, 'worker: runs again when what it read changes']])}
      <h4>Other parts of the state</h4>{table(['path', 'last change'], ['selection', 'params', 'layout', 'look'].map(k => [k, who(k)]))}
    </div>
  )
}

/** The local runner (REWB-007): whether this page is paired with one, and pairing by hand for a page served elsewhere. */
export function RunnerMenu({ runner }: { runner: any }) {
  const d = useAppDispatch()
  const saved = loadPairing()
  const [url, setUrl] = useState(saved?.url ?? 'http://127.0.0.1:7714')
  const [token, setToken] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const pair = async (p: Pairing | null) => {
    setProblem(null)
    const out = await d(benchApi.endpoints.runnerConfig.initiate(p ?? { url: null }))
    if ('error' in out) { setProblem((out.error as any).error); return }
    savePairing(p)
  }
  return (
    <div id="runner-menu" className="pop wide runner">
      <div className="lab">The local runner runs what a browser cannot: gdb for debug(), later Epson's engine and printing. It is optional; without it those benches show recordings.</div>
      {runner?.paired
        ? <div id="runner-status">Paired with <b>{runner.url}</b> · {runner.platform} · allows {runner.abilities?.length ? runner.abilities.join(', ') : 'nothing'}{' '}
            <button type="button" id="runner-forget" className="btn small" onClick={() => void pair(null)}>Forget</button></div>
        : <div id="runner-status" className="muted">Not paired. Start <code>rewb-runner --allow debug --dist web/dist</code> and open the URL it prints, or pair this page by hand{location.origin !== url ? <> (start the runner with <code>--origin {location.origin}</code>)</> : null}:</div>}
      {!runner?.paired && <form id="runner-form" className="akey" onSubmit={e => { e.preventDefault(); void pair({ url: url.trim(), token: token.trim() }) }}>
        <label>Runner URL <input id="runner-url" value={url} onChange={e => setUrl(e.target.value)} spellCheck={false} /></label>
        <label>Token <input id="runner-token" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} spellCheck={false} /></label>
        <div className="arow"><span className="grow" /><button type="submit" id="runner-pair" className="btn primary small">Pair</button></div>
      </form>}
      {problem && <div id="runner-problem" className="problem">{problem}</div>}
    </div>
  )
}
