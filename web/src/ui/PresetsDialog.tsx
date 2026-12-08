// New workspace (app.js presetsDialog()): a preset, or a blank script, under a name that is free. The port adds a
// script file the person opens, and starting over with the presets (REWB-003).
import { useRef, useState } from 'react'
import { useAppDispatch } from '../app/store'
import { useInfoQuery } from '../app/benchApi'
import { createWorkspace, openScriptFile, startOver } from '../app/actions'
import { page } from '../app/pageSlice'

export function PresetsDialog() {
  const d = useAppDispatch()
  const { data: info } = useInfoQuery()
  const [name, setName] = useState('')
  const [sure, setSure] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const storage = info?.storage as { kind: 'opfs' | 'memory'; why?: string } | undefined
  const close = () => d(page.actions.modal(null))
  const groups: Record<string, any[]> = {}
  for (const p of info?.presets || []) (groups[p.group] ||= []).push(p)
  return (
    <div id="modal" className="modal" onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="New workspace">
        <div className="sh"><b>Presets</b><span className="grow" />
          <label className="newname">Name <input id="newname" type="text" placeholder="from the preset" aria-label="Workspace name" value={name} onChange={e => setName(e.target.value)} /></label>
          <button type="button" className="btn" id="blank" onClick={() => d(createWorkspace(name, null))}>Blank</button>
          <button type="button" className="btn" id="open-file" title="A script file (.js) becomes a new workspace" onClick={() => file.current?.click()}>Open file…</button>
          <input ref={file} id="open-file-input" type="file" accept=".js,.mjs,text/javascript" hidden
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) d(openScriptFile(f, name)) }} />
          <button type="button" className="btn" id="close-modal" onClick={close}>Close</button></div>
        <div className="kept" id="kept">{storage?.kind === 'opfs'
          ? <>Workspaces are kept in this browser.{' '}
              {sure ? <><b>Remove every workspace and start from the presets?</b>{' '}
                  <button type="button" className="btn" id="start-over-yes" onClick={() => d(startOver())}>Start over</button>{' '}
                  <button type="button" className="btn" id="start-over-no" onClick={() => setSure(false)}>Keep them</button></>
                : <button type="button" className="btn" id="start-over" onClick={() => setSure(true)}>Start over…</button>}</>
          : <>Not kept: {storage?.why ?? 'workspaces are lost on reload.'}</>}</div>
        <div className="sb">{Object.entries(groups).map(([g, ps]) => (
          <div key={g} className="pgroup"><h3>{g}</h3><div className="pgrid">{ps.map(p => (
            <button key={p.id} type="button" className="pcard" data-p={p.id} onClick={() => d(createWorkspace(name, p.id))}><b>{p.title}</b><span>{p.about}</span></button>
          ))}</div></div>
        ))}</div>
      </div>
    </div>
  )
}
