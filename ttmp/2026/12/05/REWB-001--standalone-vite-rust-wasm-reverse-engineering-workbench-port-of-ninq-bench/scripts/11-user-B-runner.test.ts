// Temporary user-B runner: run a workspace script from the ticket folder and print its tiles.
import { readFileSync } from 'node:fs'
import { it } from 'vitest'
import { testApp } from './live-helpers'

const BASE = new URL('../../../ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/', import.meta.url)
const SRC = new URL(process.env.USER_B_SRC || 'various/user-B/logger-dump.js', BASE)

it('runs the user-B workspace', async () => {
  const source = readFileSync(SRC, 'utf8')
  const app = testApp()
  await app.ready
  await app.create('user-b', null, source)
  const out: any = await app.run('user-b')
  const log = (...a: any[]) => process.stdout.write(a.map(x => typeof x === 'string' ? x : JSON.stringify(x, null, 2)).join(' ') + '\n')
  log('PROBLEM:', out.problem)
  if (out.problem) log(JSON.stringify(out.problem, null, 2))
  for (const [id, t] of Object.entries<any>(out.tiles || {})) {
    log('=== tile', id, '-', t.title, t.error ? 'ERROR' : '')
    if (t.error) log(JSON.stringify(t.error, null, 2))
    log(JSON.stringify(t.value, null, 2))
  }
  if (out.logs) log('LOGS:', JSON.stringify(out.logs, null, 2))
}, 300000)
