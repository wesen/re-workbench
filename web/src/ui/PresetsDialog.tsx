// New workspace (app.js presetsDialog()): a preset, or a blank script, under a name that is free.
import { useState } from 'react'
import { useAppDispatch } from '../app/store'
import { useInfoQuery } from '../app/benchApi'
import { createWorkspace } from '../app/actions'
import { page } from '../app/pageSlice'

export function PresetsDialog() {
  const d = useAppDispatch()
  const { data: info } = useInfoQuery()
  const [name, setName] = useState('')
  const close = () => d(page.actions.modal(null))
  const groups: Record<string, any[]> = {}
  for (const p of info?.presets || []) (groups[p.group] ||= []).push(p)
  return (
    <div id="modal" className="modal" onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="New workspace">
        <div className="sh"><b>Presets</b><span className="grow" />
          <label className="newname">Name <input id="newname" type="text" placeholder="from the preset" aria-label="Workspace name" value={name} onChange={e => setName(e.target.value)} /></label>
          <button type="button" className="btn" id="blank" onClick={() => d(createWorkspace(name, null))}>Blank</button>
          <button type="button" className="btn" id="close-modal" onClick={close}>Close</button></div>
        <div className="sb">{Object.entries(groups).map(([g, ps]) => (
          <div key={g} className="pgroup"><h3>{g}</h3><div className="pgrid">{ps.map(p => (
            <button key={p.id} type="button" className="pcard" data-p={p.id} onClick={() => d(createWorkspace(name, p.id))}><b>{p.title}</b><span>{p.about}</span></button>
          ))}</div></div>
        ))}</div>
      </div>
    </div>
  )
}
