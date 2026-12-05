// New workspace (app.js presetsDialog()). In replay, every preset already has a recorded workspace: picking a preset
// opens it. Creating new workspaces (and blank ones) needs the QuickJS runner (phase 1).
import { useAppDispatch } from '../app/store'
import { useInfoQuery } from '../app/benchApi'
import { openWorkspace } from '../app/actions'
import { page } from '../app/pageSlice'

export function PresetsDialog() {
  const d = useAppDispatch()
  const { data: info } = useInfoQuery()
  const close = () => d(page.actions.modal(null))
  const groups: Record<string, any[]> = {}
  for (const p of info?.presets || []) (groups[p.group] ||= []).push(p)
  const names = new Set((info?.workspaces || []).map((w: any) => w.name))
  const pick = (id: string) => {
    const name = id.replace(/^[a-z]-/, '')
    if (names.has(name)) { close(); d(openWorkspace(name)) }
  }
  return (
    <div id="modal" className="modal" onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="New workspace">
        <div className="sh"><b>Presets</b><span className="grow" /><span className="muted">In replay, a preset opens its recorded workspace.</span>
          <button type="button" className="btn" onClick={close}>Close</button></div>
        <div className="sb">{Object.entries(groups).map(([g, ps]) => (
          <div key={g} className="pgroup"><h3>{g}</h3><div className="pgrid">{ps.map(p => (
            <button key={p.id} type="button" className="pcard" data-p={p.id} onClick={() => pick(p.id)}><b>{p.title}</b><span>{p.about}</span></button>
          ))}</div></div>
        ))}</div>
      </div>
    </div>
  )
}
