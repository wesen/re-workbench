// The script drawer: the workspace's JavaScript. Ctrl+S (or Save) writes it and the bench runs again; actions keep
// writing the state into its .state({…}), so an unedited draft follows the bench: while the drawer is open, the
// script is fetched again when the state's rev changes (the original showed the last run's script until the next
// run, app.js:142; REWB-002, c1rz).
import { useEffect, useState } from 'react'
import { useAppDispatch } from '../app/store'
import { downloadScript, saveScript } from '../app/actions'
import { useScriptQuery } from '../app/benchApi'

export function ScriptPanel({ bench, hidden }: { bench: any; hidden: boolean }) {
  const d = useAppDispatch()
  // keyed by the state's rev (an action rewrote .state({…})) and the run's gen (Run, Save): either changes the text
  const now = useScriptQuery({ name: bench?.name, rev: bench?.rev ?? 0, gen: bench?.gen ?? 0 }, { skip: hidden || !bench?.name })
  const [fetched, setFetched] = useState<{ name: string; text: string } | null>(null)
  useEffect(() => { if (now.currentData !== undefined && bench?.name) setFetched({ name: bench.name, text: now.currentData }) }, [now.currentData, bench?.name])
  const script: string = (fetched && fetched.name === bench?.name ? fetched.text : null) ?? bench?.script ?? ''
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
        <button type="button" id="script-download" className="btn" title={`Download the script as ${bench?.name}.js${dirty ? ' (as edited)' : ''}`} disabled={!bench?.name}
          onClick={() => downloadScript(bench.name, draft ?? script)}>Download</button>
        <button type="button" id="script-revert" className="btn" disabled={!dirty || busy} onClick={() => setDraft(null)}>Revert</button>
        <button type="button" id="script-save" className="btn primary" disabled={!dirty || busy} title="Save and run (Ctrl+S)" onClick={save}>Save</button></div>
      <textarea id="script-text" spellCheck={false} aria-label="Workspace script" value={draft ?? script}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); void save() } }} />
      <p className="hint">Every action (moving a tile, selecting, the cursor, a parameter, a slice of your own) writes into <code>.state({'{…}'})</code> here. Scripts run in QuickJS in a worker of this tab.</p>
    </aside>
  )
}
