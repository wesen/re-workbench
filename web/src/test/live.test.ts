// P1 conformance: benches computed in the worker (QuickJS + ninq/fmt) give what the Python original gave, tile by
// tile; the others are replayed from their recordings, each for a stated reason (engine ops, or machine files).
import { beforeAll, describe, expect, it } from 'vitest'
import { testApp, goldenNames, readGolden } from './live-helpers'
import { dumps, sha1Hex } from '../worker/pyjson'
import { STATE } from '../worker/vfs'
import type { App } from '../worker/app'

/** The presets computed in the worker: those that need nothing of the engine (ninq/fmt decodes in the script), and
 *  (REWB-004) those that read x86-64 code through the analysis in rust/rewb-wasm (ops_code.ts). */
export const LIVE = ['agent', 'callgraph', 'capture', 'cfg', 'describe', 'dsp', 'escpr', 'files', 'firmware', 'first-bench', 'frames',
  'il-levels', 'navigate', 'scan', 'shared-cursor', 'side-by-side', 'spreadsheet', 'state', 'stream', 'traffic', 'unknown']

const RUN_FIELDS = ['name', 'title', 'script', 'problem', 'state', 'params', 'logs', 'notes', 'hasBench', 'reads', 'binds',
  'slices', 'keys', 'effects', 'selectors', 'producers', 'ids', 'body', 'look', 'pending', 'docs', 'store']
const TILE_FIELDS = ['id', 'kind', 'title', 'opts', 'value', 'evidence', 'error', 'status', 'context', 'paths', 'tags', 'builder', 'reads', 'bound']

/** The recorder wrote '<state>' for the state folder; the worker's is /ninq-state. */
const asRecorded = (v: unknown) => JSON.parse(JSON.stringify(v ?? null).replaceAll(STATE, '<state>'))
const asHere = (v: unknown) => JSON.parse(JSON.stringify(v ?? null).replaceAll('<state>', STATE))

/** bench.py: the hash of a tile. The original hashed its real state path, so a recording that names a path is
 *  hashed again here with the worker's path. */
const hashOf = (t: any) => sha1Hex(dumps([t.kind, t.opts, t.value, t.error, t.context ?? null, t.evidence], { sortKeys: true })).slice(0, 16)

/** ui.check() verdicts carry how long the check took (ui.js: ms: Date.now() - t0): 0 here and in the recordings
 *  unless the machine is busy, in the original too. Compared without it. */
function untimed(v: any): [any, boolean] {
  let timed = false
  const go = (x: any): any => {
    if (Array.isArray(x)) return x.map(go)
    if (x && typeof x === 'object') {
      const o: any = Object.fromEntries(Object.entries(x).map(([k, y]) => [k, go(y)]))
      if ('basis' in o && 'tested' in o && typeof o.ms === 'number') { if (o.ms !== 0) timed = true; o.ms = 0 }
      return o
    }
    return x
  }
  return [go(v), timed]
}

let app: App
beforeAll(async () => {
  app = testApp()
  for (const name of goldenNames()) { await app.run(name); app.drain() }
}, 600000)

describe('benches computed in the worker', () => {
  it('are exactly the fmt presets', () => {
    expect(goldenNames().filter(n => !app.replays.has(n))).toEqual(LIVE)
  })

  for (const name of LIVE) {
    describe(name, () => {
      it('runs like the original', () => {
        const g = readGolden(name).full
        const mine = asRecorded((app.runners.get(name) as any).last)
        for (const k of RUN_FIELDS) expect([k, mine[k]]).toEqual([k, g[k]])
      })

      it('works out every tile as the original did', () => {
        const g = readGolden(name).full
        const mine = (app.runners.get(name) as any).last.tiles
        expect(Object.keys(mine)).toEqual(Object.keys(g.tiles))
        for (const [tid, gt] of Object.entries<any>(g.tiles)) {
          const [t, timed] = untimed(asRecorded(mine[tid]))
          for (const k of TILE_FIELDS) expect([tid, k, t[k]]).toEqual([tid, k, untimed(gt[k])[0]])
          const named = JSON.stringify(gt).includes('<state>')
          const expected = timed ? hashOf(mine[tid]) : named ? hashOf(asHere(gt)) : gt.hash
          expect([tid, mine[tid].hash]).toEqual([tid, expected])
        }
      })
    })
  }
})

describe('the docs of every bench (GET /ws/<name>/docs)', () => {
  it('are the original\'s, for live and replayed benches alike', async () => {
    for (const name of goldenNames()) expect([name, asRecorded(await app.docs(name))]).toEqual([name, readGolden(name).docs])
  })
})

describe('benches replayed from their recordings', () => {
  it('say why', () => {
    for (const name of goldenNames().filter(n => !LIVE.includes(n))) {
      const why = app.replays.get(name)
      expect([name, why?.length]).not.toEqual([name, undefined])
      expect(why!.length).toBeGreaterThan(0)
    }
    expect(app.replays.get('layout')).toEqual(['file:/bin/ls'])
  })

  it('show the recorded tiles with the current state', async () => {
    const out: any = await app.run('copies')
    expect(out.replay.missing).toContain('bin.calls')
    expect(Object.keys(out.tiles)).toEqual(readGolden('copies').full.ids)
  })
})

describe('a live bench after a change', () => {
  it('builds a builder tile again when what it reads changes, without running the script', async () => {
    const a = testApp()
    await a.run('firmware')
    const out: any = await a.dispatch('firmware', [{ type: 'params/set', name: 'address', value: 0x10a0 }])
    expect(out.changed).toContain('params.address')         // and layout.children: firmware's layout is not stable under normalize, in the original too
    expect(out.rerun).toBe('tiles')
    expect(out.rebuilt).toEqual(['bytes'])
    expect(out.tiles.bytes.title).toBe('Bytes at 0x10a0')
    const back: any = await a.undo('firmware')
    expect(back.tiles.bytes.title).toBe('Bytes at 0x1090')
  })

  it('writes the state back into the script', async () => {
    const a = testApp()
    await a.run('firmware')
    await a.dispatch('firmware', [{ type: 'params/set', name: 'address', value: 0x10a0 }])
    expect(a.workspaces.read('firmware')).toMatch(/\.state\(\{[^]*address: 4256/)
  })
})
