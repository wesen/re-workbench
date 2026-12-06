// The bench's agent (ninqlib/agent.py, REWB-006): a model with one tool, eval(code), which runs JavaScript in the
// current workspace. It lives in the worker, next to the App, as the original lives in the server. The model is called
// with the official SDK (@anthropic-ai/sdk) straight from the worker, with a key the person gives the page.
//
// Providers: 'anthropic' (the Messages API; needs a key), 'mock' (runs the code in a message that starts with `eval:`
// or holds a ```js block; for tests and offline use), 'none' (no key yet: the console still works).
import Anthropic from '@anthropic-ai/sdk'
import GUIDE from '@ninq/ui/agent.md?raw'
import { BinqError } from './protocol'

export const TOOL: Anthropic.Tool = {
  name: 'eval',
  description: 'Run JavaScript in the current ninq workspace, after its script (its variables are in scope). '
    + 'The value of the last expression is returned; nodes (queries) are worked out and come back with evidence. '
    + 'Use it to query binaries (bin, fn, calls, refs, il, origin, …), to change the workspace (workspace.addTile, '
    + 'workspace.select, workspace.dock, workspace.edit, workspace.write, …), to make or open workspaces (workspaces.*), '
    + 'and to apply changes such as renames (apply(node)). Every UI change is written into the workspace script.',
  input_schema: { type: 'object', properties: { code: { type: 'string', description: 'JavaScript to run' } }, required: ['code'] },
}
export const MAX_STEPS = 16
export const RESULT_LIMIT = 12000
/** the original's 4096 leaves little room after a newer model's thinking, which counts against max_tokens */
export const MAX_TOKENS = 16000
/** the original's default (NINQ_MODEL); the sidebar offers the others */
export const DEFAULT_MODEL = 'claude-sonnet-5-5'
export const MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5']
/** models that take a `role: "system"` message in `messages` (Claude Sonnet 5 does not); others get the Now as text in
 *  the user's turn */
const SYSTEM_MESSAGES = ['claude-sonnet-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-haiku-5-5', 'claude-fable-5', 'claude-mythos-5']

/** The top-level system prompt: the guide, the same in every request of every conversation (cached). The workspace as
 *  it is now goes into `messages`, after each user message: rebuilding the top-level prompt between requests would
 *  change the prefix that the model's earlier thinking blocks are bound to, and with it the prompt cache. */
export const SYSTEM: Anthropic.TextBlockParam[] = [{ type: 'text', text: GUIDE, cache_control: { type: 'ephemeral' } }]

export type Provider = 'anthropic' | 'mock' | 'none'
export type Entry = { seq: number; kind: 'user' | 'text' | 'eval' | 'result' | 'status' | 'error'; time: number; [k: string]: unknown }

/** What the agent needs from the App and the worker. */
export interface AgentHost {
  /** server.py App.context: the workspace as the agent's prompt shows it */
  context(name: string): Promise<Record<string, any>>
  workspaceNames(): string[]
  /** run code in a workspace, one change at a time with the page's requests (it waits its turn on the worker's chain) */
  evalIn(name: string, code: string): Promise<Record<string, any>>
  /** the same, for code that already runs on the chain (the console: POST agent with mode js); waiting would deadlock */
  evalNow(name: string, code: string): Promise<Record<string, any>>
  event(type: string, data?: Record<string, unknown>): unknown
}

export class Agent {
  provider: Provider = 'none'
  model = DEFAULT_MODEL
  private key: string | null = null
  private baseURL: string | undefined
  /** tests: a fetch that answers in place of the API */
  fetchImpl: typeof fetch | undefined
  messages: Anthropic.MessageParam[] = []        // the conversation, in the API's shape
  log: Entry[] = []                              // what the sidebar shows
  seq = 0
  status: 'idle' | 'running' = 'idle'
  workspace: string | null = null
  target: string | null = null                   // where this turn's eval() runs
  private cancel = false
  /** where this turn's messages start */
  private turnStart = 0
  /** the turn in progress (tests await it) */
  turnDone: Promise<void> = Promise.resolve()
  private client: Anthropic | null = null

  constructor(private host: AgentHost) {}

  /** POST agent/config (not in server.py: the original reads its key from the environment). */
  configure(o: { key?: string | null; model?: string | null; provider?: Provider | null; baseURL?: string | null }) {
    if (o.key !== undefined) this.key = o.key ? String(o.key).trim() : null
    if (o.model) this.model = String(o.model)
    if (o.baseURL !== undefined) this.baseURL = o.baseURL || undefined
    if (o.provider) this.provider = o.provider
    else if (o.key !== undefined) this.provider = this.key ? 'anthropic' : 'none'
    this.client = null
    return this.describe()
  }

  describe() {
    const ready = this.provider === 'mock' || (this.provider === 'anthropic' && !!this.key)
    return {
      provider: this.provider, model: this.provider === 'mock' ? 'mock' : this.model, ready, status: this.status,
      why: ready ? null : 'Give the agent an Anthropic API key (it stays in this browser and is sent only to the API), or use the offline mock. The JS console works without one.',
    }
  }

  private add(kind: Entry['kind'], data: Record<string, unknown> = {}) {
    this.seq += 1
    this.log.push({ seq: this.seq, kind, time: Date.now() / 1000, ...data })
    this.host.event('agent', { what: kind })
  }

  entries(since = 0) {
    return { status: this.status, workspace: this.workspace, target: this.target, entries: this.log.filter(e => e.seq > since), agent: this.describe() }
  }

  reset() {
    if (this.status === 'running') throw new BinqError('The agent is working; stop it first')
    this.messages = []; this.log = []
    this.add('status', { text: 'New conversation' })
    return { ok: true }
  }

  stop() {
    this.cancel = true
    return { stopping: this.status === 'running' }
  }

  // --- a turn ------------------------------------------------------------------------------------------------------
  async send(text: string, workspace: string | null, mode = 'ask') {
    if (workspace) this.workspace = workspace
    if (!this.workspace) throw new BinqError('Open a workspace first')
    if (mode === 'js') {                                  // the console: the same tool, run by the person
      this.target = this.workspace
      this.add('eval', { code: text, by: 'person' })
      const out = await this.runEval(text, true)
      this.add('result', { result: out, by: 'person' })
      return { status: this.status }
    }
    if (mode === 'propose') throw new BinqError('Proposals (the agent working on a copy) are not in the browser version yet.', 'Ask, or run JS.')
    if (this.status === 'running') throw new BinqError('The agent is still working on the last message')
    const info = this.describe()
    if (!info.ready) throw new BinqError(info.why!)
    this.target = this.workspace
    this.add('user', { text, mode, target: this.target })
    this.turnStart = this.messages.length
    this.messages.push({ role: 'user', content: text })
    this.status = 'running'; this.cancel = false
    this.turnDone = this.turn()                           // runs on; the page follows it through 'agent' events
    return { status: this.status }
  }

  private async turn() {
    try {
      // the Now is worked out here, not in send(): POST agent runs on the worker's chain, and context() waits its turn
      // on it. It is appended after the user's message and never rebuilt (agent.py rebuilt its system prompt per call).
      const now = await this.now()
      if (SYSTEM_MESSAGES.some(m => this.model.startsWith(m)) || this.provider === 'mock') this.messages.push({ role: 'system', content: now })
      else {
        const last = this.messages[this.messages.length - 1] as Anthropic.MessageParam   // this turn's, not yet sent
        last.content = [{ type: 'text', text: now }, { type: 'text', text: String(last.content) }]
      }
      let steps = 0
      for (; steps < MAX_STEPS; steps++) {
        if (this.cancel) { this.add('status', { text: 'Stopped' }); break }
        const reply = await this.call()
        if (this.cancel) { this.add('status', { text: 'Stopped' }); break }
        const content = reply.content || []
        this.messages.push({ role: 'assistant', content: content as Anthropic.ContentBlockParam[] })
        const uses: Anthropic.ToolUseBlock[] = []
        for (const block of content) {
          if (block.type === 'text' && block.text.trim()) this.add('text', { text: block.text })
          if (block.type === 'tool_use') uses.push(block)
        }
        if (reply.stop_reason === 'refusal') {
          const d = (reply as any).stop_details
          this.add('status', { text: `The model declined to go on${d?.explanation ? `: ${d.explanation}` : '.'}` })
          break
        }
        if (reply.stop_reason === 'max_tokens' && !uses.length) { this.add('status', { text: `The answer reached ${MAX_TOKENS} tokens and was cut.` }); break }
        if (!uses.length) break
        const results: Anthropic.ToolResultBlockParam[] = []
        for (const use of uses) {
          const code = String((use.input as any)?.code ?? '')
          this.add('eval', { code, by: 'agent' })
          const out = await this.runEval(code)
          this.add('result', { result: out, by: 'agent' })
          let text = JSON.stringify(out ?? null) ?? 'null'
          if (text.length > RESULT_LIMIT) text = text.slice(0, RESULT_LIMIT) + `… (${text.length} characters; ask for less, e.g. .limit(20))`
          results.push({ type: 'tool_result', tool_use_id: use.id, content: text, is_error: !!(out && 'error' in out) })
        }
        this.messages.push({ role: 'user', content: results })
      }
      if (steps >= MAX_STEPS) this.add('status', { text: `Stopped after ${MAX_STEPS} steps` })
    } catch (e) {
      this.add('error', { text: describeError(e) })
    } finally {
      // a turn that got no answer (an error, or Stop before the first reply) is taken off the end, not edited in the
      // middle: the message can be sent again, and a system message is never left without an answer after it
      if (!this.messages.slice(this.turnStart).some(m => m.role === 'assistant')) this.messages.splice(this.turnStart)
      this.status = 'idle'
      this.host.event('agent', { what: 'done' })
    }
  }

  async runEval(code: string, onChain = false): Promise<Record<string, any>> {
    const name = this.target || this.workspace!
    let out: Record<string, any>
    try {
      out = await (onChain ? this.host.evalNow(name, code) : this.host.evalIn(name, code))
    } catch (e) {
      if (!(e instanceof BinqError)) throw e
      out = { error: e.message + (e.hint ? `\n${e.hint}` : '') }
    }
    for (const [kind, target] of (out.changed || []) as [string, string][])
      if (kind === 'open' || kind === 'create') this.workspace = this.target = target
    if (out.changed?.length) this.host.event('script', { name, by: 'agent' })
    return out
  }

  // --- the model --------------------------------------------------------------------------------------------------
  /** The workspace as it is now (agent.py: the second half of system()). */
  async now(): Promise<string> {
    const ctx = await this.host.context(this.target || this.workspace!)
    const j = (x: unknown, n: number) => (JSON.stringify(x ?? {}) ?? '').slice(0, n)
    const now = '# Now\n\n'
      + `Workspace: ${ctx.name} (${ctx.title ?? ''}). Other workspaces: ${this.host.workspaceNames().join(', ')}.\n`
      + (ctx.problem ? `The script has a problem: ${ctx.problem}\n` : '')
      + (ctx.replayed?.length ? `This browser version lacks these engine ops, so tiles that need them show recordings and eval() code that calls them fails: ${ctx.replayed.join(', ')}.\n` : '')
      + 'Tiles: ' + j(ctx.tiles, 6000) + '\n'
      + 'Selection: ' + j(ctx.selection, 2000) + '\n'
      + 'Params: ' + j(ctx.params ?? [], 1500) + '\n\n'
      + 'The workspace script:\n```js\n' + String(ctx.script ?? '').slice(0, 20000) + '\n```\n'
    return now
  }

  private async call(): Promise<Anthropic.Message> {
    if (this.provider === 'mock') return this.mock()
    this.client ??= new Anthropic({
      apiKey: this.key, baseURL: this.baseURL, dangerouslyAllowBrowser: true, maxRetries: 2,
      ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
    })
    return await this.client.messages.create({
      model: this.model, max_tokens: MAX_TOKENS, system: SYSTEM, tools: [TOOL], messages: this.messages,
    })
  }

  /** Runs code the person gave it; then says what came back. No model involved (agent.py: mock). */
  private mock(): Anthropic.Message {
    const last = this.messages.filter(m => m.role !== 'system').at(-1)!
    const reply = (content: any[], stop: Anthropic.Message['stop_reason']) => ({ content, stop_reason: stop }) as unknown as Anthropic.Message
    if (last.role === 'user' && Array.isArray(last.content)) {                // tool results: say what came back, stop
      const r = last.content[0] as Anthropic.ToolResultBlockParam
      return reply([{ type: 'text', text: (r.is_error ? 'That failed: ' : 'Done. ') + String(r.content).slice(0, 300) }], 'end_turn')
    }
    const text = String(last.content)
    const m = /```(?:js|javascript)?\n([\s\S]*?)```/.exec(text)
    const code = m ? m[1] : text.toLowerCase().startsWith('eval:') ? text.slice(5).trim() : null
    if (!code) return reply([{ type: 'text', text: 'I am the offline mock agent: start a message with eval: or include a ```js block, and I will run it.' }], 'end_turn')
    return reply([{ type: 'text', text: 'Running it.' }, { type: 'tool_use', id: `mock${this.seq}`, name: 'eval', input: { code } }], 'tool_use')
  }
}

/** The SDK's error classes, told apart by class (not by message text). */
function describeError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return `The API did not accept the key (401): ${e.message}`
  if (e instanceof Anthropic.RateLimitError) return `The API is rate-limiting this key (429); try again in a moment: ${e.message}`
  if (e instanceof Anthropic.APIConnectionError) return `Could not reach the model API: ${e.message}`
  if (e instanceof Anthropic.APIError) return `The model API said ${e.status ?? '?'}: ${e.message}`
  if (e instanceof BinqError) return e.message
  return `${(e as Error)?.name ?? 'Error'}: ${(e as Error)?.message ?? e}`
}
