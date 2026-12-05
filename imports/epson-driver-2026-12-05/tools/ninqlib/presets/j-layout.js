// Where things are in a file
// /bin/ls decoded as ELF. Its sections are ranges over the file: drag across them to pick a range of offsets, and the
// table keeps the sections inside it. The decoded structure is a treemap sized by bytes (double-click to zoom in);
// the entropy plot brushes too, and the ranges dim what is outside its brush. A section's bytes are pixels (click one
// in the ranges or the table), and the gallery shows every loaded section the same way. The memory map of the firmware
// image (demo:proto as Intel HEX) is ranges too, by address.
import { ui } from 'ninq/ui'
import { src, decode, at, bytes, toHex, hex } from 'ninq/fmt'
import { elf } from 'ninq/fmt/formats'

const PATH = '/bin/ls'
const file = decode(src.file(PATH), elf)
const lane = s => s.flags.includes('exec') ? 'code' : s.flags.includes('write') ? 'data' : s.flags.includes('alloc') ? 'read-only' : 'not loaded'
const sections = file.sections.where(s => s.type !== 'nobits' && s.size > 0)
  .select(s => ({ name: s.name, lane: lane(s), start: s.offset, size: s.size, type: s.type, addr: s.addr, flags: s.flags.join(',') }))
const bytesAt = (offset, size) => decode(src.file(PATH), at(offset, bytes(size))).run()
const pixelsOf = (offset, size, width = 64) => ({ width, hex: toHex(bytesAt(offset, Math.min(size, width * 256))) })

// entropy of every 512 bytes of the file, in bits per byte
const whole = bytesAt(0, src.file(PATH).data().length)
const entropy = []
for (let o = 0; o < whole.length; o += 512) {
  const n = new Array(256).fill(0), part = whole.subarray(o, o + 512)
  for (const b of part) n[b]++
  entropy.push({ offset: o, entropy: +(-n.reduce((a, c) => c ? a + c / part.length * Math.log2(c / part.length) : a, 0)).toFixed(3) })
}

const image = src.ihex(ui.fixture('formats/proto.hex'))

export default ui.bench('Where things are in a file', {
  layout: sections.as(ui.ranges({ title: 'Sections of /bin/ls, by file offset', label: 'name', lane: 'lane', highlight: { tile: 'entropy', field: 'start' },
    doc: 'Each section where it is in the file, laned by what the loader does with it. Drag across to select a range of offsets.' })),
  inside: sections.as(ui.table({ title: 'Sections in the selected range', filter: 'layout', doc: 'Only the sections that start inside the range selected in the ranges.' })),
  structure: file.as(ui.treemap({ title: 'The decoded file, sized by bytes', depth: 3, doc: 'Every part the grammar decoded, as big as its bytes.' })),
  entropy: ui.plot({ title: 'Entropy (bits per byte, every 512 bytes)', x: 'offset', y: 'entropy', mark: 'area', doc: 'Brush a range: the ranges dim the sections outside it.' }).of(entropy),
  bytes: s => {
    const pick = s.selection.inside || s.selection.layout
    const row = pick && pick.name ? sections.run().find(x => x.name === pick.name) : sections.run().find(x => x.name === '.text')
    return ui.pixels({ title: `${row.name}: bytes as pixels`, palette: 'heat', doc: 'One pixel a byte, 64 a row: code, tables and strings look different.' }).of(pixelsOf(row.start, row.size))
  },
  gallery: ui.gallery({ title: 'Every loaded section', size: 200 }).of(sections.run().filter(x => x.lane !== 'not loaded' && x.size >= 256).map(x =>
    ui.pixels({ title: x.name, palette: 'viridis', width: 32 }).of(pixelsOf(x.start, x.size, 32)))),
  memory: ui.ranges({ title: 'Firmware image (demo:proto as Intel HEX), by address', doc: 'Contiguous runs of records, and the gaps between them.' })
    .of([...image.map().map(m => ({ name: `${m.size} bytes`, start: m.at, end: m.end, lane: 'records' })), ...image.gaps().map(g => ({ name: 'gap', start: g.from, end: g.to, lane: 'gaps' }))]),
}).state({
  layout: {
    split: 'row', sizes: [55, 45],
    children: [
      { split: 'col', sizes: [42, 30, 28], children: [{ tabs: ['layout', 'memory'], active: 'layout' }, { tabs: ['entropy'], active: 'entropy' }, { tabs: ['inside'], active: 'inside' }] },
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['structure', 'gallery'], active: 'structure' }, { tabs: ['bytes'], active: 'bytes' }] },
    ],
  },
})
