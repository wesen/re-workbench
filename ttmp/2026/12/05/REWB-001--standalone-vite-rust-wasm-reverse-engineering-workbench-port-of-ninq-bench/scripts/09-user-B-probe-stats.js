// user-B probe 4: per-field statistics, checksum failures, outliers
import { ui } from 'ninq/ui'
import { src, explore, decode, u8, u16, bytes, struct, array, sum8, crc16, magic } from 'ninq/fmt'

const file = src.file(ui.fixture('formats/logger-dump.bin'))
const d = file.data()
const recs = Array.from({ length: 144 }, (_, i) => d.subarray(0x40 + i * 10, 0x40 + (i + 1) * 10))
const valid = recs.map(r => (r[0] + r[1] + r[2] + r[3] + r[4] + r[5] + r[6] + r[7]) & 255)
const rows = recs.map((r, i) => {
  const dv = new DataView(r.buffer, r.byteOffset, r.length)
  return { i, a: dv.getUint16(0, false), b: dv.getUint16(2, false), c: dv.getUint16(4, false), e: dv.getUint16(6, false), st: r[8], sum: r[9], ok: r[9] === valid[i] }
})
const stat = k => ({ field: k, min: Math.min(...rows.map(r => r[k])), max: Math.max(...rows.map(r => r[k])) })

const R = struct('R', { a: u16.be, b: u16.be, c: u16.be, e: u16.be, st: u8, sum: u8 })
const recsQ = decode(file, struct('All', { head: bytes(0x40), recs: array(R).count(144), tail: bytes(file.size() - 1504) }))

export default ui.bench('user-B probe 4', {
  stats: ui.table({ title: 'field ranges' }).of(['a', 'b', 'c', 'e', 'st', 'sum'].map(stat)),
  bad: ui.table({ title: 'records failing sum8' }).of(rows.filter(r => !r.ok)),
  all: ui.table({ title: 'all records' }).of(rows),
  st: ui.table({ title: 'status values' }).of(Object.entries(rows.reduce((m, r) => (m[r.st] = (m[r.st] || 0) + 1, m), {})).map(([st, n]) => ({ st, n }))),
  dec: recsQ.recs.as(ui.table({ title: 'decoded' })),
})
