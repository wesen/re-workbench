// REWB-002, judge fix 2: explore.checksum reports near misses when no checksum holds in every sample (one damaged
// sample used to empty the answer), and a full match is reported as before. Runs the imported library in the worker.
import { describe, expect, it } from 'vitest'
import { testApp } from './live-helpers'

const script = (damaged: boolean) => `import { ui } from 'ninq/ui'
import { explore, src } from 'ninq/fmt'
// 25 messages [a, b, c, sum8 of a..c]; with damaged, message 7's sum is off by one
const msgs = Array.from({ length: 25 }, (_, i) => { const m = [i, (i * 7) & 255, (i * 13 + 1) & 255]; let s = 0; for (const b of m) s = (s + b) & 255; return [...m, s] })
if (${damaged}) msgs[7][3] = (msgs[7][3] + 1) & 255
const found = explore.checksum(msgs.map(m => src.bytes(m)), { at: -1, size: 1 }).run()
export default ui.bench('Checksum', { out: ui.note(JSON.stringify(found.filter(f => f.algo === 'sum8'))) })
`

async function sums(damaged: boolean) {
  const app = testApp()
  await app.ready
  await app.create('ck', null, script(damaged))
  const out: any = await app.run('ck')
  expect(out.problem ?? null).toBeNull()
  return JSON.parse(out.tiles.out.value)
}

describe('explore.checksum near misses', () => {
  it('a full match is reported as before', async () => {
    expect(await sums(false)).toContainEqual({ algo: 'sum8', from: 0, to: 'the checksum', at: -1, size: 1, endian: null, samples: 25 })
  })
  it('one damaged sample is named instead of emptying the answer', async () => {
    expect(await sums(true)).toContainEqual({ algo: 'sum8', from: 0, to: 'the checksum', at: -1, size: 1, endian: null, samples: 24, of: 25, misses: [7] })
  })
})
