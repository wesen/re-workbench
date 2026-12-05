// user-A, bug 1 in various/user-A/report.md: explore.checksum looks at the wrong bytes when `at` is negative and
// `size` > 1. The sample is one I built: six bytes, then crc16/ccitt-false of exactly those six, little-endian.
//
// Run it (from web/, with the probe test next to it):
//   cp ../../ttmp/*/scripts/06-user-A-probe/user-a-probe.test.ts src/test/user-a-probe.test.ts
//   PROBE_SCRIPT=../../ttmp/*/scripts/06-user-A-probe/probe-8-negative-at.js \
//     pnpm vitest run src/test/user-a-probe.test.ts --silent=false --reporter=verbose
//
// What it printed on 2026-12-05:
//   tile pos6  -> [ { algo: 'crc16/ccitt-false', from: 0, to: 6, at: 6, size: 2, endian: 'le', samples: 1 } ]
//   tile neg2  -> []
import { ui } from 'ninq/ui'
import { explore, crc16 } from 'ninq/fmt'

const body = Uint8Array.from([1, 2, 3, 4, 5, 6])
const c = crc16().compute(body)
const sample = Uint8Array.from([...body, c & 0xff, c >> 8])

export default ui.bench('Probe 8: explore.checksum with a negative offset and a 2-byte checksum', {
  sample: ui.json({ title: 'the sample' }).of({ hex: Array.from(sample).map(b => b.toString(16).padStart(2, '0')).join(' '), crc: '0x' + c.toString(16) }),
  pos6: explore.checksum([sample], { at: 6, size: 2 }).as(ui.table({ title: 'at: 6, size: 2 (the checksum is the last two bytes; counted from the start)' })),
  neg2: explore.checksum([sample], { at: -2, size: 2 }).as(ui.table({ title: 'at: -2, size: 2 (the same place, counted from the end)' })),
})
