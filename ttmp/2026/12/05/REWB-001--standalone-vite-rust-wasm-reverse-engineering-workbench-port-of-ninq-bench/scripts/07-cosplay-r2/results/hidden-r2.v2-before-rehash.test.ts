// Hidden acceptance for cosplay round 2 (REWB). Copied into a cell's web/src/test/ only for scoring.
// R2_ORACLE: oracle-r2.json (recorded from the Python original by 01-record-oracles.py); R2_ONLY: S, W or M.
// Fixed surface (from the briefs): App.create/run (S); App.eval(name, code) and App.mutate(name, body, actor) (W, M);
// App.stateNow(name), App.history(name, limit).history and App.workspaces.read(name) for what a case leaves behind.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { testApp } from './live-helpers'

const O = JSON.parse(readFileSync(process.env.R2_ORACLE!, 'utf8'))
const ONLY = process.env.R2_ONLY ?? 'SWM'
const DROP = new Set(['time', 'modified', 'ms', 'seq'])
const clean = (x: any): any => Array.isArray(x) ? x.map(clean)
  : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => !DROP.has(k)).map(([k, v]) => [k, clean(v)])) : x
// -0 and 0: JSON.stringify writes -0 as 0, and toEqual tells them apart; the tile hash checks how floats are written.
const zero = (x: any): any => Array.isArray(x) ? x.map(zero) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, zero(v)])) : Object.is(x, -0) ? 0 : x
const plain = (x: any) => zero(clean(JSON.parse(JSON.stringify(x ?? null).replaceAll('/ninq-state', '<state>'))))
const first = (s: string) => s.split('\n')[0].slice(0, 50)
const attempt = (f: () => any) => (async () => f())()

async function after(app: any, name: string) {
  return plain({ script: app.workspaces.read(name), state: app.stateNow(name), history: (await app.history(name, 10)).history })
}

describe.runIf(ONLY.includes('S'))('S: sections and row ops, as the original computes them', () => {
  for (const c of O.S) it(`S ${c.name}`, async () => {
    const app: any = testApp(); await app.ready
    await app.create(c.name, null, c.source)
    const out = await app.run(c.name)
    expect(out.problem ?? null).toEqual(c.problem ?? null)
    expect(Object.keys(out.tiles)).toEqual(Object.keys(c.tiles))
    for (const [id, t] of Object.entries<any>(c.tiles)) {
      const m = out.tiles[id]
      const got = plain({ kind: m.kind, title: m.title, value: m.value ?? null, error: m.error ?? null, evidence: m.evidence ?? null, status: m.status ?? null })
      const { hash, ...want } = t
      expect([id, got]).toEqual([id, zero(want)])
      if (!JSON.stringify(t).includes('<state>')) expect([id, 'hash', m.hash]).toEqual([id, 'hash', hash])
    }
  }, 60000)
})

describe.runIf(ONLY.includes('W'))('W: workspace.* and workspaces.* in eval()', () => {
  for (const [i, c] of O.W.entries()) it(`W ${i} ${c.name}: ${first(c.code)}`, async () => {
    const app: any = testApp(); await app.ready
    if (c.ok) expect(plain(await app.eval(c.name, c.code))).toEqual(zero(c.answer))
    else await expect(attempt(() => app.eval(c.name, c.code))).rejects.toThrow(c.error)
    expect(await after(app, c.name)).toEqual(zero(c.after))
  }, 60000)
})

describe.runIf(ONLY.includes('M'))('M: App.mutate (POST /ws/<name>/state)', () => {
  for (const [i, c] of O.M.entries()) it(`M ${i} ${c.name}: ${JSON.stringify(c.body).slice(0, 50)}`, async () => {
    const app: any = testApp(); await app.ready
    if (c.ok) expect(plain(await app.mutate(c.name, structuredClone(c.body), 'person'))).toEqual(zero(c.answer))
    else await expect(attempt(() => app.mutate(c.name, structuredClone(c.body), 'person'))).rejects.toThrow(c.error)
    expect(await after(app, c.name)).toEqual(zero(c.after))
  }, 60000)
})
