// logo-chunks: what is inside a PNG file, chunk by chunk (written in the page Script editor)
import { ui } from 'ninq/ui'
import { src, decode, crc32, concat } from 'ninq/fmt'
import { PngChunk } from 'ninq/fmt/formats'

const path = ui.fixture('formats/logo.png')
const raw = src.file(path).data()
const be32 = (b, at) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3]
const hex8 = v => '0x' + (v >>> 0).toString(16).padStart(8, '0')

// walk the file by hand: 8 bytes of signature, then length(4) type(4) data crc(4), until IEND
const chunks = []
let at = 8
while (at + 12 <= raw.length) {
  const length = be32(raw, at)
  const type = String.fromCharCode(...raw.subarray(at + 4, at + 8))
  const crc = be32(raw, at + 8 + length)
  const computed = crc32().compute(concat([raw.subarray(at + 4, at + 8), raw.subarray(at + 8, at + 8 + length)])) >>> 0
  chunks.push({ n: chunks.length + 1, at, type, length, crc: hex8(crc), computed: hex8(computed), ok: crc === computed ? 'yes' : 'NO' })
  at += 12 + length
  if (type === 'IEND') break
}

const idat = chunks.filter(c => c.type === 'IDAT')
const bad = chunks.filter(c => c.ok !== 'yes')
const first = chunks[0]
const ihdrRaw = raw.subarray(first.at, first.at + 12 + first.length)
const ihdr = decode(src.bytes(ihdrRaw, { name: 'IHDR chunk' }), PngChunk).run()

const facts = [
  { what: 'file', value: path },
  { what: 'size', value: raw.length + ' bytes' },
  { what: 'width', value: ihdr.data.width + ' pixels' },
  { what: 'height', value: ihdr.data.height + ' pixels' },
  { what: 'color type', value: ihdr.data.colorType + ' (bit depth ' + ihdr.data.bitDepth + ')' },
  { what: 'chunks', value: chunks.map(c => c.type).join(' ') },
  { what: 'IDAT chunks', value: String(idat.length) },
  { what: 'CRCs', value: bad.length ? bad.map(c => c.n + ' ' + c.type).join(', ') + ' wrong' : 'every one is right' },
]

export default ui.bench('logo-chunks', {
  facts: ui.table({ title: 'logo.png', doc: 'What the chunks say.' }).of(facts),
  chunks: ui.table({ title: 'PNG chunks (type, length, CRC)', doc: 'Walked by hand from the file.' }).of(chunks),
  ihdr: decode(src.bytes(ihdrRaw, { name: 'IHDR chunk' }), PngChunk).as(ui.hex({ title: 'The IHDR chunk' })),
  crc: ui.badge({ title: 'Is every chunk CRC right?' }).of(check('every CRC-32 over type and data matches', () => bad.length ? { ok: false, why: bad.map(c => c.type).join(', ') + ' does not match' } : { ok: true, why: chunks.length + ' chunks' })),
})
