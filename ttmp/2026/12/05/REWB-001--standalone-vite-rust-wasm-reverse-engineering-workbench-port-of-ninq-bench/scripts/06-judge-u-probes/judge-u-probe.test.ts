// judge-u: run every probe script (p*.js) in PROBE_DIR in the worker, as the T users did, and every eval in
// PROBE_DIR/evals.json; write what each tile gave to PROBE_OUT. Copy to web/src/test/ to run; remove after.
import { it } from 'vitest'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { testApp } from './live-helpers'

it('judge-u probes', async () => {
  const dir = process.env.PROBE_DIR!, outPath = process.env.PROBE_OUT!
  const app = testApp(); await app.ready
  const result: Record<string, any> = {}
  for (const f of readdirSync(dir).filter(f => /^p.*\.js$/.test(f)).sort()) {
    const name = 'jp-' + f.replace(/\.js$/, '').replace(/[^A-Za-z0-9._-]/g, '-')
    await app.create(name, null, readFileSync(`${dir}/${f}`, 'utf8'))
    const out: any = await app.run(name); app.drain()
    const again: any = await app.run(name)
    result[f] = { problem: again.problem ?? null, tiles: Object.fromEntries(Object.entries(again.tiles || {}).map(([id, t]: any) => [id, { kind: t.kind, title: t.title, value: t.value, error: t.error, status: t.status }])) }
  }
  let evals: { ws: string; code: string }[] = []
  try { evals = JSON.parse(readFileSync(`${dir}/evals.json`, 'utf8')) } catch { /* none */ }
  result['evals'] = []
  for (const e of evals) {
    try { result['evals'].push({ ...e, out: await app.eval(e.ws, e.code) }) } catch (err: any) { result['evals'].push({ ...e, thrown: String(err?.message ?? err) }) }
  }
  writeFileSync(outPath, JSON.stringify(result, null, 1))
}, 600000)
