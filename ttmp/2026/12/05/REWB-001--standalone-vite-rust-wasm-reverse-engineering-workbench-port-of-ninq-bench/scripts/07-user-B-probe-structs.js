// user-B probe 2: header, descriptors, records, checksums
import { ui } from 'ninq/ui'
import { src, explore, decode, u8, u16, u32, bytes, str, magic, struct, array, cstr, rest } from 'ninq/fmt'

const file = src.file(ui.fixture('formats/logger-dump.bin'))
const Hdr = struct('Hdr', {
  magic: magic('WXL7'),
  version: u16.le,
  headerSize: u16.le,
  station: u32.le,
  start: u32.le.unix(),
  interval: u16.le,
  channels: u8,
  flags: u8,
  records: u32.le,
  trailerAt: u32.le,
  tail: u32.le,
}).endian('le')
const Desc = struct('Desc', { id: u8, kind: u8, flags: u8, rsv: u8, nameAt: u16.le, unitAt: u16.le }).endian('le')
const Rec = struct('Rec', { a: u16.be, b: u16.be, c: u16.be, d: u16.be, q: u8, sum: u8 })
const h = decode(file, Hdr)
const recs = decode(file, struct('All', { head: bytes(0x40), recs: array(Rec).count(144), tail: rest() }))
const descs = decode(file, struct('D', { pad: bytes(0x20), ds: array(Desc).count(4) }))

const samples = Array.from({ length: 144 }, (_, i) => file.slice(0x40 + i * 10, 10))
const whole = [file]
const hdr = [file.slice(0, 0x40)]

export default ui.bench('user-B probe 2', {
  header: h.as(ui.json({ title: 'header' })),
  descs: descs.ds.as(ui.table({ title: 'descriptors' })),
  recs: recs.recs.as(ui.table({ title: 'records raw' })),
  csum_hdr4: explore.checksum(hdr, { at: 0x1c, size: 4, maxStart: 16 }).as(ui.table({ title: 'header checksum (at 0x1c, u32)' })),
  csum_hdr2: explore.checksum(hdr, { at: 0x1c, size: 2, maxStart: 16 }).as(ui.table({ title: 'header checksum (at 0x1c, u16)' })),
  csum_last4: explore.checksum(whole, { at: -4, size: 4 }).as(ui.table({ title: 'file checksum (last 4)' })),
  csum_rec1: explore.checksum(samples, { at: -1, size: 1 }).as(ui.table({ title: 'record checksum (last byte, u8)' })),
  csum_rec2: explore.checksum(samples, { at: -2, size: 2 }).as(ui.table({ title: 'record checksum (last 2)' })),
})
