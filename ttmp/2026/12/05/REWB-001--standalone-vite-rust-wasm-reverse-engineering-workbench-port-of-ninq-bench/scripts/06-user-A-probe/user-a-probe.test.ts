// user-A's probe: run one workspace script from a file in the worker, print its problem and every tile.
//   PROBE_SCRIPT=<path to .js> PROBE_TILES=1 pnpm vitest run src/test/user-a-probe.test.ts
// Optional PROBE_EVAL=<js snippet> runs one eval after the workspace, and prints the answer.
import { readFileSync } from 'node:fs'
import { it } from 'vitest'
import { testApp } from './live-helpers'

const script = process.env.PROBE_SCRIPT
const evalCode = process.env.PROBE_EVAL
const wantTiles = process.env.PROBE_TILES !== '0'

/** short, readable: bytes as hex, big arrays cut */
function show(v: any, depth = 0): any {
  const SLIM = Number(process.env.PROBE_STR || 300)
  if (typeof v === 'string') return v.length > SLIM ? v.slice(0, SLIM) + '…' : v
  const CAP = Number(process.env.PROBE_CAP || 40)
  if (Array.isArray(v)) return v.length > CAP ? [...v.slice(0, CAP).map(x => show(x, depth + 1)), `… ${v.length} items`] : v.map(x => show(x, depth + 1))
  if (v && typeof v === 'object') {
    if (depth > 4) return '…'
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, show(x, depth + 1)]))
  }
  return v
}

it('runs the probe workspace', async () => {
  if (!script) throw new Error('PROBE_SCRIPT is not set')
  const source = readFileSync(script, 'utf8')
  const app = testApp()
  await app.ready
  await app.create('probe', null, source)
  const out: any = await app.run('probe', true)
  console.log('=== problem:', out.problem)
  if (out.logs && out.logs.length) console.log('=== logs:', JSON.stringify(show(out.logs), null, 1))
  if (out.notes && out.notes.length) console.log('=== notes:', JSON.stringify(show(out.notes), null, 1))
  if (wantTiles) {
    for (const [id, t] of Object.entries<any>(out.tiles || {})) {
      console.log(`=== tile ${id} [${t.kind}] ${t.title || ''}${t.error ? ' ERROR: ' + t.error : ''}`)
      if (t.evidence) console.log('  evidence:', JSON.stringify(show(t.evidence)))
      console.log(JSON.stringify(show(t.value), null, 1))
    }
  }
  if (evalCode) {
    const r: any = await app.eval('probe', evalCode)
    console.log('=== eval:', r.problem || r.error || '')
    if (r.logs && r.logs.length) console.log('  logs:', JSON.stringify(show(r.logs), null, 1))
    console.log(JSON.stringify(show(r.result ?? r.value ?? r), null, 1))
  }
}, 300000)
