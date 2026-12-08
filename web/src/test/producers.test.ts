// REWB-005: a feed's producer runs in the worker. Compared with the original's run of the same producer, recorded by
// tools/golden/record_producer.py: the items, the statuses, and the history.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { BenchEvent } from '../worker/protocol'
import { testApp } from './live-helpers'

const recorded = JSON.parse(readFileSync(new URL('../../../golden/producers/j-state.json', import.meta.url), 'utf8'))

async function withPreset(preset: string, opts: { producerSeconds?: number } = {}) {
  const app = testApp(opts)
  await app.ready
  await app.create('p', preset)
  await app.run('p')
  const events: BenchEvent[] = []
  app.listeners.add(e => events.push(e))
  return { app, events }
}
const statusesIn = (events: BenchEvent[], feed: string) => {
  const out: string[] = []
  for (const e of events) {
    const s = e.type === 'state' && e.name === 'p' ? (e.state as any)?.running?.[feed] : undefined
    if (s !== undefined && out[out.length - 1] !== s) out.push(s)
  }
  return out
}

describe('producers (ui.producer, feeds/start, feeds/stop)', () => {
  it("j-state's producer emits what the original's did", async () => {
    const { app, events } = await withPreset('j-state')
    await app.dispatch('p', [{ type: 'feeds/start', name: 'events' }], 'person', 'c1')
    app.drain()
    const { state } = (await app.state('p')) as any
    expect(state.events).toEqual(recorded.items)                                      // 22 items
    expect(statusesIn(events, 'events')).toEqual(recorded.statuses)                    // starting, running, done
    const lines = app.log('p').lines.map(l => [l.kind, l.by, (l.actions || []).map((a: any) => a.type).join(',')])
    expect(lines).toEqual(recorded.history.map((h: any) => [h.kind, h.by, (h.actions || []).map((a: any) => a.type).join(',')]))
  }, 60000)                                     // the script runs twice (the bench, then with the producer)

  it('a stop before the producer runs: stopped, nothing pushed', async () => {
    const { app } = await withPreset('j-state')
    await app.dispatch('p', [{ type: 'feeds/start', name: 'events' }], 'person', 'c1')
    await app.dispatch('p', [{ type: 'feeds/stop', name: 'events' }], 'person', 'c1')
    app.drain()
    const { state } = (await app.state('p')) as any
    expect(state.running.events).toBe('stopped')
    expect(state.events ?? []).toEqual([])
  }, 60000)

  it("a producer that needs what the browser lacks says so (e-stream: debug; REWB-001 task 6ok9)", async () => {
    const { app } = await withPreset('e-stream')
    await app.dispatch('p', [{ type: 'feeds/start', name: 'stops' }], 'person', 'c1')
    app.drain()
    const { state } = (await app.state('p')) as any
    // REWB-007: the message names the local runner, which runs debug() (without one, the op is still not here)
    expect(state.running.stops).toBe('error: debug() runs the program, which a browser cannot do: it needs the local runner (rewb-runner --allow debug), paired with this page. A producer cannot be replayed from a recording.')
  }, 60000)

  it('a producer that never ends is stopped after its time limit, and the bench answers afterwards', async () => {
    const app = testApp({ producerSeconds: 0.3 })
    await app.ready
    await app.create('p', null, `import { ui } from 'ninq/ui'
const ticks = ui.feed('ticks', { max: 5 })
ui.producer(ticks, emit => { let i = 0; for (;;) { if (++i % 1000000 === 0) emit({ i }) } })
export default ui.bench('Forever', { run: ui.buttons([{ feed: ticks, label: 'Go' }]) })
`)
    await app.run('p')
    await app.dispatch('p', [{ type: 'feeds/start', name: 'ticks' }], 'person', 'c1')
    const t0 = Date.now()
    app.drain()
    expect(Date.now() - t0).toBeLessThan(5000)
    const { state } = (await app.state('p')) as any
    expect(state.running.ticks).toMatch(/^error: the producer ran longer than 0.3 s/)
    const out: any = await app.run('p')
    expect(out.problem ?? null).toBeNull()
  })
})
