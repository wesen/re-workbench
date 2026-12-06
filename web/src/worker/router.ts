// Port of server.py: Handler.api, one branch per route. Answers are the JSON the Python server sends.
import type { App } from './app'
import { BinqError, type Request } from './protocol'

const eq = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

const NOT_YET: Record<string, string> = {
  apply: 'Applying a tray (names, patches, files) needs the engine (phase 5).',
  proposal: 'Proposals (the agent working on a copy) are not in the browser version yet.',
}

export async function route(app: App, r: Request): Promise<unknown> {
  const parts = r.path.split('/').filter(Boolean).map(decodeURIComponent)
  const q = r.query || {}
  const body = (r.body ?? {}) as any
  const m = r.method

  if (eq(parts, ['info'])) return (await app.ready, app.info())
  if (eq(parts, ['events'])) return app.since(Number(q.since || 0))
  if (eq(parts, ['project'])) return {}
  if (eq(parts, ['workspaces']) && m === 'GET') return (await app.ready, app.workspaces.list())
  if (eq(parts, ['workspaces']) && m === 'POST') return app.create(body.name, body.preset, body.source)
  // not in server.py: start over with the presets (the browser keeps the workspaces in OPFS; REWB-003)
  if (eq(parts, ['storage', 'reset']) && m === 'POST') return app.resetStorage()
  // not in server.py (the original runs programs itself): pair with the local runner, or ask about it (REWB-007)
  if (eq(parts, ['runner']) && m === 'GET') return (await app.ready, app.runnerInfo())
  if (eq(parts, ['runner', 'config']) && m === 'POST') return app.configureRunner(body)
  if (parts[0] === 'agent') {                         // server.py's agent routes (REWB-006), and agent/config
    await app.ready
    if (eq(parts, ['agent']) && m === 'GET') return app.agent.entries(Number(q.since || 0))
    if (eq(parts, ['agent']) && m === 'POST') return app.agent.send(String(body.message ?? ''), body.workspace ?? null, body.mode ?? 'ask')
    if (eq(parts, ['agent', 'stop']) && m === 'POST') return app.agent.stop()
    if (eq(parts, ['agent', 'reset']) && m === 'POST') return app.agent.reset()
    // not in server.py: the original takes its key and model from its environment
    if (eq(parts, ['agent', 'config']) && m === 'POST') return app.agent.configure(body)
  }

  if (parts[0] === 'ws' && parts.length >= 2) {
    const name = parts[1], rest = parts.slice(2)
    if (!rest.length && m === 'GET') return app.run(name, q.force === '1')
    if (eq(rest, ['dispatch']) && m === 'POST') return app.dispatch(name, body.actions, body.by ?? 'person', body.client, body.why)
    if (eq(rest, ['state']) && m === 'GET') return app.state(name)
    if (eq(rest, ['state']) && m === 'POST') {        // server.py: mutate(name, body, actor='person'), then run
      await app.ready
      await app.mutate(name, body, 'person')
      return { ...(await app.run(name)), seq: app.seq }
    }
    if (eq(rest, ['script']) && m === 'PUT') return app.writeScript(name, String(body.source ?? ''))
    // not in server.py: the page's Script drawer follows the script that actions rewrite (REWB-002, c1rz)
    if (eq(rest, ['script']) && m === 'GET') return (await app.ready, { script: app.workspaces.read(name) })
    if (eq(rest, ['prefetch']) && m === 'POST') return app.prefetch(name, body.actions || [])
    if (eq(rest, ['refresh']) && m === 'POST') return app.refresh(name, body.ids || [])
    if (eq(rest, ['docs']) && m === 'GET') return app.docs(name)
    if (rest.length === 3 && rest[0] === 'tiles' && rest[2] === 'query' && m === 'POST') return app.query(name, rest[1], body)
    if (eq(rest, ['blame']) && m === 'GET') return app.blame(name)
    if (eq(rest, ['restore']) && m === 'POST') return app.restore(name, Number(body.n), 'person', body.client)
    if ((eq(rest, ['undo']) || eq(rest, ['redo'])) && m === 'POST') return app.undo(name, rest[0] === 'redo', 'person', body.client)
    if (eq(rest, ['history']) && m === 'GET') return app.history(name, Number(q.limit || 50))
    if (eq(rest, ['proposal']) && m === 'GET') return null
    if (rest[0] === 'proposal') throw new BinqError(NOT_YET.proposal)
    if (eq(rest, ['apply'])) throw new BinqError(NOT_YET.apply)
    if (eq(rest, ['eval']) && m === 'POST') return app.eval(name, String(body.code ?? ''))
  }
  throw new BinqError(`No API ${m} /${parts.join('/')}`, undefined, 404)
}
