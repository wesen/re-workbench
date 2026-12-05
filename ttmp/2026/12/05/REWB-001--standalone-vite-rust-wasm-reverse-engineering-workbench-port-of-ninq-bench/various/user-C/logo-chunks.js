// logo-chunks
// PNG chunk table and the IHDR chunk of ui/fixtures/formats/logo.png
import { ui } from 'ninq/ui'
import { decode, src } from 'ninq/fmt'
import { png } from 'ninq/fmt/formats'

const file = decode(src.file(ui.fixture('formats/logo.png')), png)
const chunks = file.chunks.run()
const ihdr = chunks[0].data

// each chunk's CRC is checked by the grammar (crc32 over type+data); read the result from its leaves
const crcRight = i => {
  const leaf = file.chunks[i].leaves().find(l => l.path.endsWith('.crc'))
  return leaf && leaf.check ? leaf.check.ok : null
}

const rows = chunks.map((c, i) => ({ n: i + 1, type: c.type, length: c.length, crcRight: crcRight(i) ? 'right' : 'wrong', crc: c.crc }))
const idat = chunks.filter(c => c.type === 'IDAT').length
const allRight = rows.every(r => r.crcRight === 'right')

export default ui.bench('logo.png chunks', {
  summary: ui.table({ title: 'logo.png' }).of([
    { what: 'width', value: ihdr.width },
    { what: 'height', value: ihdr.height },
    { what: 'color type', value: String(ihdr.colorType) },
    { what: 'bit depth', value: ihdr.bitDepth },
    { what: 'IDAT chunks', value: idat },
    { what: 'chunks in all', value: chunks.length },
    { what: 'every CRC right?', value: allRight ? 'yes' : 'no' },
  ]),
  chunks: ui.table({ title: 'Chunks (type, length, CRC)' }).of(rows),
  ihdr: file.chunks[0].as(ui.hex({ title: 'IHDR chunk', size: 512 })),
})
