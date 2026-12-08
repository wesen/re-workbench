// The agent's sidebar (app.js 1248-1296, index.html 39-51; REWB-006): the log of a conversation, Stop, New chat, and a
// form that sends to the agent (Ask) or runs JavaScript in the workspace (Run JS, the console). The port adds the key
// form, because the original reads its key from its environment.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { benchApi, useAgentQuery, type AgentEntry } from '../app/benchApi'
import { forget, loadSaved, save, settingsOf, type Saved } from '../app/agentKey'
import { page } from '../app/pageSlice'
import { useAppDispatch, useAppSelector } from '../app/store'
import { W } from '../legacy/bridge'

const MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5']

function Entry({ e }: { e: AgentEntry }) {
  if (e.kind === 'user') return <div className="msg user">{e.text}</div>
  if (e.kind === 'text') return <div className="msg text" dangerouslySetInnerHTML={{ __html: W.md(String(e.text ?? '')) }} />   // md() escapes
  if (e.kind === 'status') return <div className="msg status">{e.text}</div>
  if (e.kind === 'error') return <div className="msg error">{e.text}</div>
  if (e.kind === 'eval') return <div className="msg eval"><div className="mh">eval() · {e.by}</div><pre>{e.code}</pre></div>
  const r = e.result || {}
  const bad = !!r.error
  const body = bad ? String(r.error) : JSON.stringify(r.value, null, 2)
  const extra = [r.evidence?.basis, r.ms !== undefined && `${r.ms} ms`, r.changed?.length && `changed ${r.changed.map((c: string[]) => c[0]).join(', ')}`, r.note]
    .filter(Boolean).join(' · ')
  return (
    <div className={'msg result' + (bad ? ' bad' : '')}>
      <div className="mh">{bad ? 'error' : 'result'}{extra ? ' · ' + extra : ''}</div>
      <pre>{(body ?? 'undefined').slice(0, 6000)}</pre>
      {r.logs?.length ? <pre className="muted">{r.logs.join('\n')}</pre> : null}
    </div>
  )
}

/** The key, the model, and whether this browser remembers them. */
function KeyForm({ close }: { close: () => void }) {
  const d = useAppDispatch()
  const was = loadSaved()
  const [key, setKey] = useState(was?.key ?? '')
  const [model, setModel] = useState(was?.provider === 'mock' ? 'mock' : was?.model ?? MODELS[0])
  const [remember, setRemember] = useState(was?.remember ?? false)
  const apply = async (s: Saved | null) => {
    if (s) save(s); else forget()
    const out = await d(benchApi.endpoints.agentConfig.initiate(s ? settingsOf(s) : { key: null, provider: 'none' }))
    if ('error' in out) d(page.actions.toast((out.error as any).error))
    else close()
  }
  return (
    <form id="agent-key-form" className="akey" onSubmit={e => { e.preventDefault(); void apply({ key: key.trim() || null, model: model === 'mock' ? null : model, provider: model === 'mock' ? 'mock' : 'anthropic', remember }) }}>
      <label>Anthropic API key <input id="agent-key" type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-…" value={key} onChange={e => setKey(e.target.value)} /></label>
      <label>Model <select id="agent-model-pick" value={model} onChange={e => setModel(e.target.value)}>
        {MODELS.map(m => <option key={m} value={m}>{m}</option>)}
        <option value="mock">mock (offline: runs ```js blocks and eval: lines)</option>
      </select></label>
      <label className="row"><input id="agent-remember" type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember in this browser (otherwise until this tab closes)</label>
      <div className="muted small">The key stays in this browser and is sent only to api.anthropic.com. Any script on this page could read it; the bench loads none from elsewhere.</div>
      <div className="arow"><button type="button" id="agent-forget" className="btn small" onClick={() => void apply(null)}>Forget</button><span className="grow" />
        <button type="button" className="btn small" onClick={close}>Cancel</button><button type="submit" id="agent-key-save" className="btn primary small">Save</button></div>
    </form>
  )
}

export function AgentPanel({ hidden }: { hidden: boolean }) {
  const d = useAppDispatch()
  const name = useAppSelector(s => s.page.name)
  const { data } = useAgentQuery()
  const [mode, setMode] = useState<'ask' | 'js'>('ask')
  const [text, setText] = useState('')
  const [keyForm, setKeyForm] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const entries = data?.entries ?? []
  const agent = data?.agent
  const running = data?.status === 'running'

  useEffect(() => { if (agent && !agent.ready && !loadSaved()) setKeyForm(true) }, [agent?.ready])   // first visit: ask for a key
  useLayoutEffect(() => { const el = log.current; if (el && atEnd.current) el.scrollTop = el.scrollHeight }, [entries.length])

  const send = async () => {
    const message = text.trim()
    if (!message) return
    const out = await d(benchApi.endpoints.agentSend.initiate({ message, workspace: name, mode }))
    if ('error' in out) d(page.actions.toast((out.error as any).error))
    else setText('')
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }
  const reset = async () => {
    const out = await d(benchApi.endpoints.agentReset.initiate())
    if ('error' in out) d(page.actions.toast((out.error as any).error))
  }

  return (
    <aside id="agent" className="drawer right" hidden={hidden}>
      <div className="dhead"><b>Agent</b><span id="agent-model" className="muted">{agent?.ready ? `${agent.provider} · ${agent.model}` : 'not connected'}</span><span className="grow" />
        {running && <button type="button" id="agent-stop" className="btn small" onClick={() => void d(benchApi.endpoints.agentStop.initiate())}>Stop</button>}
        <button type="button" id="agent-key-btn" className="btn small" aria-pressed={keyForm} title="The API key and the model" onClick={() => setKeyForm(!keyForm)}>Key</button>
        <button type="button" id="agent-reset" className="btn small" onClick={() => void reset()}>New chat</button></div>
      {keyForm && <KeyForm close={() => setKeyForm(false)} />}
      <div id="agent-log" className="alog" aria-live="polite" ref={log}
        onScroll={e => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}>
        {entries.map(e => <Entry key={e.seq} e={e} />)}
      </div>
      <form id="agent-form" className={'aform' + (mode === 'js' ? ' js' : '')} onSubmit={e => { e.preventDefault(); void send() }}>
        <div className="modes" role="radiogroup" aria-label="Send to">
          <label><input type="radio" name="mode" value="ask" checked={mode === 'ask'} onChange={() => setMode('ask')} /> Ask the agent</label>
          <label title="Proposals (the agent working on a copy of the bench) are not in the browser version yet"><input type="radio" name="mode" value="propose" disabled /> Propose (on a copy)</label>
          <label><input type="radio" name="mode" value="js" checked={mode === 'js'} onChange={() => setMode('js')} /> Run JS (eval)</label>
        </div>
        <textarea id="agent-input" rows={3} aria-label="Message" value={text} onChange={e => setText(e.target.value)} onKeyDown={onKey}
          placeholder={mode === 'js' ? "dispatch(ui.nav.goto({ fn: 'main' }))" : 'Ask about the binary, or to change the bench…'} />
        <div className="arow"><span id="agent-why" className="muted small">{running ? 'working…' : agent?.ready || mode === 'js' ? '' : agent?.why}</span><span className="grow" />
          <button type="submit" className="btn primary">Send</button></div>
      </form>
    </aside>
  )
}
