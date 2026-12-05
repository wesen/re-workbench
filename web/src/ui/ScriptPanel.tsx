// The script drawer: the workspace's JavaScript. Ctrl+S (or Save) writes it and the bench runs again; actions keep
// writing the state into its .state({…}), so an unedited draft follows the bench.
import { useEffect, useState } from 'react'
import { useAppDispatch } from '../app/store'
import { saveScript } from '../app/actions'

export function ScriptPanel({ bench, hidden }: { bench: any; hidden: boolean }) {
  const d = useAppDispatch()
  const script: string = bench?.script ?? ''
  const [draft, setDraft] = useState<string | null>(null)        // null: not edited, shows the bench's script
  const [busy, setBusy] = useState(false)
  useEffect(() => { setDraft(null) }, [bench?.name])
  const dirty = draft !== null && draft !== script
  const save = async () => {
    if (!dirty || busy) return
    setBusy(true)
    try { if (await d(saveScript(draft!))) setDraft(null) } finally { setBusy(false) }
  }
  return (
    <aside id="script" className="drawer left" hidden={hidden}>
      <div className="dhead"><b>Script</b><span className="muted">{busy ? 'running…' : dirty ? 'edited' : ''}</span><span className="grow" />
        <button type="button" id="script-revert" className="btn" disabled={!dirty || busy} onClick={() => setDraft(null)}>Revert</button>
        <button type="button" id="script-save" className="btn primary" disabled={!dirty || busy} title="Save and run (Ctrl+S)" onClick={save}>Save</button></div>
      <textarea id="script-text" spellCheck={false} aria-label="Workspace script" value={draft ?? script}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); void save() } }} />
      <p className="hint">Every action (moving a tile, selecting, the cursor, a parameter, a slice of your own) writes into <code>.state({'{…}'})</code> here. Scripts run in QuickJS in a worker of this tab.</p>
    </aside>
  )
}
