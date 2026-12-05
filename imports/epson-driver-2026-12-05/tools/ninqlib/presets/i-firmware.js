// A memory image in Intel HEX
// objcopy wrote demo:proto's code and data as Intel HEX and as S-records: text that says which bytes go at which
// address. src.ihex() reads the records (each one's checksum checked), and gives a memory image: its map, its gaps,
// and the bytes at any address. The S-records must hold the same bytes; scan() and explore() look inside.
import { ui } from 'ninq/ui'
import { src, decode, scan, explore, param, bytes } from 'ninq/fmt'
import { ihex } from 'ninq/fmt/formats'

const image = src.ihex(ui.fixture('formats/proto.hex'))
const srec = src.srec(ui.fixture('formats/proto.srec'))
const at = param.hex('address', { value: 0x1090, doc: 'Where to look in the image.' })
const same = image.segments.every((s, i) => srec.segments[i] && s.at === srec.segments[i].at && s.data.length === srec.segments[i].data.length && s.data.every((b, k) => b === srec.segments[i].data[k]))

export default ui.bench('A memory image in Intel HEX', {
  controls: ui.controls(),
  map: ui.table({ title: 'Memory map', doc: 'Contiguous runs of records.' }).of(image.map()),
  gaps: ui.table({ title: 'Gaps', doc: 'Addresses no record fills: reported, never read as zeros.' }).of(image.gaps().length ? image.gaps() : [{ gap: 'none' }]),
  records: decode(src.file(ui.fixture('formats/proto.hex')), ihex).select((r, i) => ({ n: i, type: r.type, addr: r.addr, count: r.count })).limit(400).as(ui.table({ title: 'Records' })),
  check: ui.table({ title: 'Intel HEX and S-records' }).of([
    { what: 'records with a bad checksum', hex: image.issues().length, srec: srec.issues().length },
    { what: 'same segments and bytes', hex: same ? 'yes' : 'no', srec: same ? 'yes' : 'no' },
    { what: 'entry', hex: image.entry ?? '(none)', srec: srec.entry ?? '(none)' },
  ]),
  bytes: s => decode(image.at(at.value), bytes(512)).as(ui.hex({ title: `Bytes at 0x${at.value.toString(16)}`, fields: false })),
  strings: explore(image.flat()).strings({ min: 6 }).as(ui.table({ title: 'Strings in the image' })),
  entropy: explore(image.flat()).entropy({ window: 128 }).as(ui.heat({ title: 'Entropy (0 to 1)' })),
}).state({
  layout: {
    split: 'row', sizes: [34, 36, 30],
    children: [
      { split: 'col', sizes: [11, 30, 61], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['map', 'gaps', 'check'], active: 'map' }, { tabs: ['records'], active: 'records' }] },
      { tabs: ['bytes'], active: 'bytes' },
      { tabs: ['strings', 'entropy'], active: 'strings' },
    ],
  },
})
