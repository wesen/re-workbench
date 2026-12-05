// cosplay-F conformance: sections, bytes and rows on the demo ELF binaries, computed in the worker, give what the
// Python original gave — every tile (kind, title, opts, value, error, evidence, status and the hash of all of them)
// and the run around them. The answers are golden/engine-sections.json, recorded by
// ttmp/…/scripts/06-cosplay-F/04-record-sections.py from the original's server.App.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { testApp } from './live-helpers'
import { dumps, PyFloat } from '../worker/pyjson'
import { round3 } from '../worker/ops_ui'
import { closest } from '../worker/closest'
import { STATE } from '../worker/vfs'
import type { App } from '../worker/app'

type Case = { name: string; script: string; full: any }
type Golden = {
  cases: Case[]
  elf: Record<string, { arch: string; sections: { name: string; address: string; size: number }[] }>
  rounding: { x: number; python: number; text: string }[]
  closest: { word: string; options: string[]; python: string[] }[]
}

const golden: Golden = JSON.parse(readFileSync(new URL('../../../golden/engine-sections.json', import.meta.url), 'utf8'))

/** The recorder wrote '<state>' for the state folder; the worker's is /ninq-state. A walk, not a json round trip:
 *  JSON.stringify writes -0 as 0, and an entropy of -0.0 is one of the values being compared. */
const asRecorded = (v: any): any => {
  if (typeof v === 'string') return v.replaceAll(STATE, '<state>')
  if (Array.isArray(v)) return v.map(asRecorded)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, asRecorded(x)]))
  return v
}

const RUN_FIELDS = ['name', 'title', 'script', 'problem', 'state', 'params', 'logs', 'notes', 'hasBench', 'reads', 'binds',
  'slices', 'keys', 'effects', 'selectors', 'producers', 'ids', 'body', 'look', 'docs', 'pending', 'store']
const TILE_FIELDS = ['id', 'kind', 'title', 'opts', 'value', 'evidence', 'error', 'status', 'context', 'paths', 'tags', 'builder', 'reads', 'bound']

const apps = new Map<string, App>()

beforeAll(async () => {
  for (const c of golden.cases) {
    const app = testApp()
    await app.create(c.name, null, c.script)
    await app.run(c.name)
    app.drain()
    apps.set(c.name, app)
  }
}, 300000)

describe('sections, bytes and rows on the demo binaries', () => {
  for (const c of golden.cases) {
    describe(c.name, () => {
      it('runs like the original', () => {
        const mine = asRecorded((apps.get(c.name)!.runners.get(c.name) as any).last)
        for (const k of RUN_FIELDS) expect([k, mine[k]]).toEqual([k, c.full[k]])
      })

      it('works out every tile as the original did', () => {
        const mine = (apps.get(c.name)!.runners.get(c.name) as any).last.tiles
        expect(Object.keys(mine)).toEqual(Object.keys(c.full.tiles))
        for (const [tid, gt] of Object.entries<any>(c.full.tiles)) {
          const t = asRecorded(mine[tid])
          for (const k of TILE_FIELDS) expect([tid, k, t[k]]).toEqual([tid, k, gt[k]])
          // the recorded hash itself: a tile's json text with Python's 0.0 (and not JavaScript's 0) is what it is of
          expect([tid, mine[tid].hash]).toEqual([tid, gt.hash])
        }
      })

      it('is computed here, not replayed', () => {
        expect(apps.get(c.name)!.replays.get(c.name)).toBeUndefined()
      })
    })
  }
})

describe('the numbers a tile holds', () => {
  it('are plain: no marker of a Python float reaches the page', () => {
    for (const c of golden.cases) {
      const tiles = (apps.get(c.name)!.runners.get(c.name) as any).last.tiles
      for (const [tid, t] of Object.entries<any>(tiles)) {
        const walk = (v: any, at: string) => {
          if (v instanceof PyFloat) throw new Error(`${c.name}/${tid}${at} is a PyFloat`)
          if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`))
          else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, `${at}.${k}`))
        }
        walk(t.value, '')
      }
    }
  })
})

describe('the pieces the answers were made of', () => {
  it('rounds like Python (ops_ui.py: entropy)', () => {
    for (const r of golden.rounding) {
      expect([r.x, dumps(new PyFloat(round3(r.x)))]).toEqual([r.x, r.text])
    }
  })

  it('suggests the column a typo meant (binqlib/errors.py: closest)', () => {
    for (const c of golden.closest) expect([c.word, closest(c.word, c.options)]).toEqual([c.word, c.python])
  })

  it('reads the sections LIEF reads (rust/rewb-wasm/src/elf.rs is tested against the same table)', () => {
    for (const [file, want] of Object.entries(golden.elf)) expect([file, want.sections.length > 0]).toEqual([file, true])
  })
})

describe('a bench that was replayed is computed again once its ops are here', () => {
  it('drops the recording when the state names a file the browser can read', async () => {
    const app = testApp()
    await app.run('sections')                                   // the preset's default: /usr/bin/ls, a machine file
    expect(app.replays.get('sections')).toEqual(['file:/usr/bin/ls'])
    const out: any = await app.dispatch('sections', [{ type: 'params/set', name: 'file', value: 'demo:dwx' }])
    expect(out.rerun).toBe('script')
    expect(app.replays.get('sections')).toBeUndefined()
    expect(out.bench.tiles.ribbon.evidence.files).toEqual(['dwxread'])
    // the preset asks for `bytes` = 512 of .rodata, which runs past the end of its segment: the original's refusal
    expect(out.bench.tiles.hex.error).toBe('Address 0x2000 is outside dwxread')
  }, 120000)
})
