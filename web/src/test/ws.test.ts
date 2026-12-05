// P1b: workspace.* in eval() and POST ws/<name>/state, against what the Python original answered
// (scripts/06-cosplay-D-ws/02-record-ws.py → 03-answers.json; it runs server.App on a copy of the state folder and
// records, per step, the answer and what the call left behind: script, state and history).
// The steps are replayed in the recorded order on one App: some of them depend on the ones before (undo, restore,
// history, blame), exactly as they did when they were recorded.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { testApp } from './live-helpers'
import { route } from '../worker/router'
import { BinqError } from '../worker/protocol'
import type { App } from '../worker/app'

type Rec = {
  kind: 'eval' | 'state' | 'list'
  name?: string
  code?: string
  body?: any
  before?: string | null
  ok?: boolean
  answer?: any
  error?: string
  after?: { script?: string; state?: any; history?: any; workspaces?: string[] }
}

const ANSWERS: Rec[] = JSON.parse(readFileSync(
  new URL('../../../ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/scripts/06-cosplay-D-ws/03-answers.json', import.meta.url),
  'utf8'))

/** The original's answer, without what only says when it happened. */
function clean(v: any): any {
  if (Array.isArray(v)) return v.map(clean)
  if (v && typeof v === 'object') {
    const out: Record<string, any> = {}
    for (const [k, x] of Object.entries(v)) {
      if (k === 'ms' || k === 'time' || k === 'modified') continue
      out[k] = clean(x)
    }
    return out
  }
  return v
}

/** The first place where got differs from want, with its path (JSON key order is not a difference). */
function firstDiff(want: any, got: any, at = ''): string | null {
  const w = JSON.stringify(want), g = JSON.stringify(got)
  if (w === g) return null
  if (want === null || got === null || typeof want !== 'object' || typeof got !== 'object' || Array.isArray(want) !== Array.isArray(got))
    return `${at || '(root)'}: want ${w?.slice(0, 200)} got ${g?.slice(0, 200)}`
  if (Array.isArray(want)) {
    if (want.length !== got.length) return `${at}.length: want ${want.length} got ${got.length}`
    for (let i = 0; i < want.length; i++) { const d = firstDiff(want[i], got[i], `${at}[${i}]`); if (d) return d }
    return null
  }
  const keys = new Set([...Object.keys(want), ...Object.keys(got)])
  for (const k of keys) {
    if (!(k in want)) return `${at}.${k}: got has ${String(JSON.stringify(got[k])).slice(0, 120)}, want has none`
    if (!(k in got)) return `${at}.${k}: want has ${String(JSON.stringify(want[k])).slice(0, 120)}, got has none`
    const d = firstDiff(want[k], got[k], `${at}.${k}`)
    if (d) return d
  }
  return null
}

const steps = ANSWERS.filter(r => r.kind !== 'list')
let app: App

beforeAll(async () => {
  app = testApp()
  await app.ready
}, 300000)

describe('workspace.* and workspaces.* in eval(), and POST /state, as the original answers them', () => {
  it('replays every recorded step in order', async () => {
    const failures: string[] = []
    for (const [i, rec] of steps.entries()) {
      const name = rec.name!
      if (rec.before != null) app.workspaces.write(name, rec.before)     // the script the original started from
      let answer: any
      try {
        if (rec.kind === 'eval') answer = { ok: true, answer: clean(await app.eval(name, rec.code!)) }
        else {
          const out = await route(app, { id: 1, method: 'POST', path: `ws/${name}/state`, body: rec.body })
          answer = { ok: true, answer: clean(out) }
        }
      } catch (e) {
        if (!(e instanceof BinqError)) throw e
        answer = { ok: false, error: e.message }
      }
      if (rec.after) app.drain()
      if (rec.after) app.drain()            // the worker runs the queue between requests (server.py: work_loop)
      const want = rec.ok ? { ok: true, answer: clean(rec.answer) } : { ok: false, error: rec.error }
      const d = firstDiff(want, answer)
      if (d) failures.push(`#${i} ${rec.kind} ${name} ${rec.code ?? JSON.stringify(rec.body)}\n  ${d}`)
      if (rec.after) {
        const after = rec.after
        if (after.script !== undefined && app.workspaces.read(name) !== after.script) {
          const got = app.workspaces.read(name), want = after.script
          let k = 0; while (k < got.length && k < want.length && got[k] === want[k]) k++
          failures.push(`#${i} ${name}: the script differs at ${k}\n  want ${JSON.stringify(want.slice(Math.max(0, k - 40), k + 120))}\n  got  ${JSON.stringify(got.slice(Math.max(0, k - 40), k + 120))}`)
        }
        if (after.state !== undefined) {
          let state: any
          try { state = clean(app.stateNow(name)) } catch (e) { state = { problem: (e as Error).message } }
          const d = firstDiff(clean(after.state), state)
          if (d) failures.push(`#${i} ${name}: the state\n  ${d}`)
        }
        if (after.history !== undefined) {
          const history = clean((await app.history(name, 50)).history)
          const d = firstDiff(clean(after.history), history)
          if (d) failures.push(`#${i} ${name}: the history\n  ${d}`)
        }
      }
    }
    expect(failures).toEqual([])
  }, 600000)

  it('made and opened the same workspaces', () => {
    const want = ANSWERS[ANSWERS.length - 1].after!.workspaces!
    expect(app.workspaces.list().map(w => w.name)).toEqual(want)
  })
})

describe('POST ws/<name>/state', () => {
  it('changes a workspace, then answers its bench', async () => {
    const fresh = testApp()
    await fresh.ready
    const before = await fresh.dispatch('first-bench', [{ type: 'selection/set', id: 'fns', value: null }])
    const out: any = await route(fresh, { id: 1, method: 'POST', path: 'ws/first-bench/state', body: { op: 'select', id: 'fns', value: { name: 'crc16' } } })
    expect(out.state.selection.fns).toEqual({ name: 'crc16' })
    expect(out.seq).toBeGreaterThan(before.seq)
    expect(typeof out.history).toBe('object')
  }, 120000)

  it('throws where the original raises', async () => {
    const fresh = testApp()
    await fresh.ready
    await expect(route(fresh, { id: 1, method: 'POST', path: 'ws/first-bench/state', body: { op: 'noSuchOp' } }))
      .rejects.toThrow("No workspace operation 'noSuchOp'")
  }, 120000)

  it('is not another method', async () => {
    const fresh = testApp()
    await fresh.ready
    const out: any = await route(fresh, { id: 1, method: 'GET', path: 'ws/first-bench/state' })
    expect(Object.keys(out).sort()).toEqual(['history', 'seq', 'state'])
  }, 120000)
})
