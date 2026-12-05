// user-B probe 3: hunt checksums, look at the quality byte
import { ui } from 'ninq/ui'
import { src, explore, decode, u8, u16, bytes, struct, array, sum8, crc16, crc32, xor8, magic } from 'ninq/fmt'

const file = src.file(ui.fixture('formats/logger-dump.bin'))
const d = file.data()
const recs = Array.from({ length: 144 }, (_, i) => d.subarray(0x40 + i * 10, 0x40 + (i + 1) * 10))
const body8 = recs.map(r => src.bytes(Array.from(r.subarray(0, 8)).concat([r[9]])))       // first 8 + last byte
const body8b = recs.map(r => src.bytes(Array.from(r.subarray(0, 8)).concat(Array.from(r.subarray(8, 10))))) // first 8 + last 2
const body9 = recs.map(r => src.bytes(Array.from(r.subarray(0, 9)).concat([r[9]])))        // first 9 + last byte
const hdr = [file.slice(0, 0x40)]
const whole = [file]

const hits = []
for (let at = 4; at < 0x20; at++) for (const size of [1, 2, 4]) {
  for (const r of explore.checksum(hdr, { at, size, maxStart: 32 }).run()) hits.push({ at, size, ...r })
}
const recHits = []
for (const [which, samples] of [['9+last', body9], ['8+last', body8], ['8+last2', body8b]]) {
  for (const size of [1, 2]) for (const r of explore.checksum(samples, { at: -size, size, maxStart: 8 }).run()) recHits.push({ which, size, ...r })
}

const Q = struct('R', { a: u16.be, b: u16.be, c: u16.be, d: u16.be, q: u8, sum: u8 })
const all = decode(file, struct('All', { head: bytes(0x40), recs: array(Q).count(144), tail: bytes(file.size() - 0x5e0) }))

const qcount = {}
for (const r of recs) { const q = r[8]; qcount[q] = (qcount[q] || 0) + 1 }

export default ui.bench('user-B probe 3', {
  hdrHits: ui.table({ title: 'checksum candidates for the header' }).of(hits),
  recHits: ui.table({ title: 'checksum candidates for a record' }).of(recHits),
  qdist: ui.table({ title: 'quality byte distribution' }).of(Object.entries(qcount).map(([q, n]) => ({ q, n }))),
  qmarked: all.recs.select(r => ({ index: r.$index, a: r.a, b: r.b, c: r.c, d: r.d, q: r.q, sum: r.sum })).where(r => r.q !== 0).as(ui.table({ title: 'records with a non-zero quality byte' })),
  tail: all.tail.as(ui.hex({ title: 'trailer' })),
})
