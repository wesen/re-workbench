// REWB-006: the bench's agent in the worker (ninqlib/agent.py). The model is replaced by a fetch that answers with
// canned Messages API replies, so the loop, the request the SDK sends, the eval tool and the entries are checked without
// a key or a network. The mock provider is the original's.
import { beforeAll, describe, expect, it } from 'vitest'
import GUIDE from '@ninq/ui/agent.md?raw'
import { testApp } from './live-helpers'
import { route } from '../worker/router'
import { MAX_STEPS, MAX_TOKENS, RESULT_LIMIT } from '../worker/agent'
import type { App } from '../worker/app'

/** a chain like bench.worker.ts's: each request waits for the one before it */
function chain() {
  let last: Promise<unknown> = Promise.resolve()
  return <T,>(fn: () => Promise<T>): Promise<T> => {
    const p = last.then(fn)
    last = p.then(() => undefined, () => undefined)
    return p
  }
}
const serial = chain()
const request = (method: 'GET' | 'POST', at: string, body?: unknown) => {
  const [path, qs] = at.split('?')
  return serial(() => route(app, { id: 1, method, path, body, query: Object.fromEntries(new URLSearchParams(qs ?? '')) }))
}

let app: App
beforeAll(async () => {
  app = testApp({ serial })
  await app.ready
  await app.run('files'); app.drain()
}, 120000)

type Call = { url: string; headers: Headers; body: any }
/** a fetch that answers each request with the next reply (a Message, or a Response for an error) */
function canned(replies: Array<Record<string, any> | (() => Promise<Response>)>, calls: Call[]) {
  let i = 0
  return (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init.headers as HeadersInit), body: JSON.parse(String(init.body)) })
    const r = replies[Math.min(i++, replies.length - 1)]
    if (typeof r === 'function') return r()
    return new Response(JSON.stringify({ id: `msg_${i}`, type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 }, ...r }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
}
const toolUse = (id: string, code: string, text = 'Let me look.') =>
  ({ content: [{ type: 'text', text }, { type: 'tool_use', id, name: 'eval', input: { code } }], stop_reason: 'tool_use' })
const answer = (text: string) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' })

async function fresh(fetchImpl: typeof fetch) {
  await app.agent.turnDone
  app.agent.configure({ key: 'sk-ant-test', model: 'claude-sonnet-5-5' })
  app.agent.fetchImpl = fetchImpl
  app.agent.reset()
}
const kinds = () => app.agent.log.map(e => e.kind)

describe('the agent against canned Messages API replies', () => {
  it('sends the original\'s request through the SDK, runs eval in the workspace and returns the result', async () => {
    const calls: Call[] = []
    await fresh(canned([toolUse('toolu_1', 'workspace.addTile("agent_note", "1 + 1"); return which.value'), answer('The file is **logo.png**.')], calls))
    const seen: string[] = []
    const listener = (e: any) => { if (e.type === 'script') seen.push(`${e.name}:${e.by}`) }
    app.listeners.add(listener)
    const off = () => app.listeners.delete(listener)
    expect(await request('POST', 'agent', { message: 'Which file is open?', workspace: 'files' })).toEqual({ status: 'running' })
    await app.agent.turnDone
    off()

    expect(calls).toHaveLength(2)
    const [first, second] = calls
    expect(first.url).toBe('https://api.anthropic.com/v1/messages')
    // SDK 1.17 sends the key as a bearer token (client.js apiKeyAuth), where agent.py sent x-api-key
    expect(first.headers.get('authorization')).toBe('Bearer sk-ant-test')
    // SDK 1.x sends API version 2026-10-21 (agent.py: 2023-06-01); the loop uses none of what that version changed
    expect(first.headers.get('anthropic-version')).toBe('2026-10-21')
    expect(first.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true')
    expect(first.body.model).toBe('claude-sonnet-5-5')
    expect(first.body.max_tokens).toBe(MAX_TOKENS)
    expect(first.body.tools.map((t: any) => t.name)).toEqual(['eval'])
    // the top-level system prompt is the guide alone; the workspace as it is now follows the user's message
    expect(first.body.system).toEqual([{ type: 'text', text: GUIDE, cache_control: { type: 'ephemeral' } }])
    expect(first.body.messages.map((m: any) => m.role)).toEqual(['user', 'system'])
    expect(first.body.messages[0]).toEqual({ role: 'user', content: 'Which file is open?' })
    expect(first.body.messages[1].content).toMatch(/^# Now\n\nWorkspace: files \(/)
    expect(first.body.messages[1].content).toContain('The workspace script:\n```js\n')
    // append-only: the second request repeats the first byte for byte and adds to its end, so the thinking blocks the
    // model sent back stay bound to their conversation (and the prompt cache holds)
    expect(JSON.stringify(second.body.system)).toBe(JSON.stringify(first.body.system))
    expect(JSON.stringify(second.body.messages.slice(0, 2))).toBe(JSON.stringify(first.body.messages))

    const result = second.body.messages[3].content[0]
    expect(second.body.messages.map((m: any) => m.role)).toEqual(['user', 'system', 'assistant', 'user'])
    expect(result.type).toBe('tool_result')
    expect(result.tool_use_id).toBe('toolu_1')
    expect(result.is_error).toBe(false)
    expect(JSON.parse(result.content).value).toBe('logo.png')

    expect(kinds()).toEqual(['status', 'user', 'text', 'eval', 'result', 'text'])
    expect(app.agent.log.at(-1)!.text).toBe('The file is **logo.png**.')
    expect(app.agent.status).toBe('idle')
    expect(app.workspaces.read('files')).toContain('agent_note')
    expect(seen).toContain('files:agent')                   // the page reloads the bench (events.ts: script by agent)
    // within the turn the model learns of the change from the eval's answer
    expect(JSON.parse(result.content).changed.length).toBeGreaterThan(0)

    // the next turn appends its question and a new Now, which shows the change; nothing before them changes
    const later: Call[] = []
    app.agent.fetchImpl = canned([answer('It has a note tile now.')], later)
    app.agent.configure({})                                 // a new SDK client, with this fetch
    await request('POST', 'agent', { message: 'And now?', workspace: 'files' })
    await app.agent.turnDone
    const third = later[0].body
    expect(JSON.stringify(third.system)).toBe(JSON.stringify(first.body.system))
    expect(JSON.stringify(third.messages.slice(0, 4))).toBe(JSON.stringify(second.body.messages))
    expect(third.messages.slice(4).map((m: any) => m.role)).toEqual(['assistant', 'user', 'system'])
    expect(third.messages[6].content).toContain('agent_note')
  }, 60000)

  it('a model without system messages gets the Now in the user turn', async () => {
    const calls: Call[] = []
    await fresh(canned([answer('ok')], calls))
    app.agent.configure({ model: 'claude-sonnet-5' })
    await request('POST', 'agent', { message: 'hi', workspace: 'files' })
    await app.agent.turnDone
    const [m] = calls[0].body.messages
    expect(calls[0].body.messages).toHaveLength(1)
    expect(m.role).toBe('user')
    expect(m.content[0].text).toMatch(/^# Now\n/)
    expect(m.content[1]).toEqual({ type: 'text', text: 'hi' })
  }, 60000)

  it('stops after MAX_STEPS model calls', async () => {
    const calls: Call[] = []
    await fresh(canned([toolUse('toolu_n', 'return 1')], calls))
    await request('POST', 'agent', { message: 'loop', workspace: 'files' })
    await app.agent.turnDone
    expect(calls).toHaveLength(MAX_STEPS)
    expect(app.agent.log.at(-1)).toMatchObject({ kind: 'status', text: `Stopped after ${MAX_STEPS} steps` })
  }, 60000)

  it('cuts a long result and says how to ask for less', async () => {
    const calls: Call[] = []
    await fresh(canned([toolUse('toolu_l', 'return "x".repeat(20000)'), answer('ok')], calls))
    await request('POST', 'agent', { message: 'long', workspace: 'files' })
    await app.agent.turnDone
    const content: string = calls[1].body.messages[3].content[0].content
    expect(content.length).toBeLessThan(RESULT_LIMIT + 80)
    expect(content).toMatch(/… \(\d+ characters; ask for less, e\.g\. \.limit\(20\)\)$/)
  }, 60000)

  it('an eval that fails goes back with is_error', async () => {
    const calls: Call[] = []
    await fresh(canned([toolUse('toolu_e', 'nosuchname.value'), answer('that failed')], calls))
    await request('POST', 'agent', { message: 'fail', workspace: 'files' })
    await app.agent.turnDone
    const r = calls[1].body.messages[3].content[0]
    expect(r.is_error).toBe(true)
    expect(JSON.parse(r.content).error).toContain('nosuchname')
  }, 60000)

  it('a key the API refuses ends the turn with an error, and the message can be sent again', async () => {
    const calls: Call[] = []
    await fresh(canned([async () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }),
      { status: 401, headers: { 'content-type': 'application/json' } })], calls))
    await request('POST', 'agent', { message: 'hello', workspace: 'files' })
    await app.agent.turnDone
    expect(calls).toHaveLength(1)                           // a 401 is not retried
    expect(app.agent.log.at(-1)!.kind).toBe('error')
    expect(String(app.agent.log.at(-1)!.text)).toMatch(/^The API did not accept the key \(401\)/)
    expect(app.agent.messages).toEqual([])
  }, 60000)

  it('Stop during a model call ends the turn before the eval runs', async () => {
    const calls: Call[] = []
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const body = JSON.stringify({ id: 'msg_s', type: 'message', role: 'assistant', model: 'm', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'tool_use', id: 'toolu_s', name: 'eval', input: { code: 'workspace.addTile("never", "1")' } }], stop_reason: 'tool_use' })
    await fresh(canned([async () => { await gate; return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }) }], calls))
    await request('POST', 'agent', { message: 'slow', workspace: 'files' })
    await new Promise(r => setTimeout(r, 20))
    expect(await request('POST', 'agent/stop', {})).toEqual({ stopping: true })
    release()
    await app.agent.turnDone
    expect(app.agent.log.at(-1)).toMatchObject({ kind: 'status', text: 'Stopped' })
    expect(app.workspaces.read('files')).not.toContain('"never"')
  }, 60000)
})

describe('the console, the mock, and what is refused', () => {
  it('Run JS runs on the request chain without waiting for itself', async () => {
    await app.agent.turnDone
    const out = await request('POST', 'agent', { message: 'return 6 * 7', workspace: 'files', mode: 'js' })
    expect(out).toEqual({ status: 'idle' })
    expect(app.agent.log.at(-1)).toMatchObject({ kind: 'result', by: 'person' })
    expect((app.agent.log.at(-1) as any).result.value).toBe(42)
  }, 60000)

  it('the mock runs an eval: line and says what came back', async () => {
    await app.agent.turnDone
    app.agent.configure({ provider: 'mock' })
    app.agent.reset()
    await request('POST', 'agent', { message: 'eval: 1 + 2', workspace: 'files' })
    await app.agent.turnDone
    expect(kinds()).toEqual(['status', 'user', 'text', 'eval', 'result', 'text'])
    expect((app.agent.log[4] as any).result.value).toBe(3)
    expect(app.agent.log[5].text).toMatch(/^Done\. \{"value":3/)
    const entries = await request('GET', `agent?since=${app.agent.log[2].seq}`) as any      // seq goes on across New chat
    expect(entries.entries.map((e: any) => e.kind)).toEqual(['eval', 'result', 'text'])
    expect(entries.agent).toMatchObject({ provider: 'mock', model: 'mock', ready: true })
  }, 60000)

  it('without a key, Ask says how to give one; proposals are not here yet', async () => {
    await app.agent.turnDone
    await request('POST', 'agent/config', { key: null })
    expect((await request('GET', 'info') as any).agent).toMatchObject({ provider: 'none', ready: false })
    await expect(request('POST', 'agent', { message: 'hi', workspace: 'files' })).rejects.toThrow(/Give the agent an Anthropic API key/)
    await expect(request('POST', 'agent', { message: 'hi', workspace: 'files', mode: 'propose' })).rejects.toThrow(/Proposals/)
  })
})
