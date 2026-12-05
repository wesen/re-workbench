// Real files, one grammar each
// Files of this system, decoded by the grammars of ninq/fmt/formats: a PNG (chunk CRCs checked, IDAT inflated and
// its size checked against the header), a gzip file (the CRC-32 of the inflated data checked), a ZIP archive (read
// from its central directory; every entry inflated and its CRC checked), and an ELF executable (headers, sections
// with names, symbols). Every check that passes or fails is in the tree; the docs say what each part is.
import { ui } from 'ninq/ui'
import { decode, src, param } from 'ninq/fmt'
import { png, gzip, zip, elf } from 'ninq/fmt/formats'

const which = param.choice('file', ['logo.png', 'changelog.gz', 'archive.zip', 'demo:proto (ELF)'], { doc: 'Which file to read.' })
const GRAMMARS = { 'logo.png': png, 'changelog.gz': gzip, 'archive.zip': zip, 'demo:proto (ELF)': elf }
const pathOf = name => name.startsWith('demo:') ? 'demo:proto' : ui.fixture(`formats/${name}`)
const file = () => decode(src.file(pathOf(which.value)), GRAMMARS[which.value])

export default ui.bench('Real files, one grammar each', {
  controls: ui.controls(),
  tree: s => file().as(ui.tree({ title: `${which.value}: structure`, open: 2 })),
  hex: s => file().as(ui.hex({ title: `${which.value}: bytes`, follow: 'tree', max: 4096 })),
  summary: s => {
    const f = file()
    const v = which.value
    const rows = v === 'logo.png' ? [{ what: 'size', is: `${f.chunks[0].data.width.run()} × ${f.chunks[0].data.height.run()}` }, { what: 'chunks', is: f.chunks.count() }, { what: 'inflated / expected', is: `${f.image.run().inflated} / ${f.image.run().expected}` }]
      : v === 'changelog.gz' ? [{ what: 'inflated', is: `${f.body.run().length} bytes` }, { what: 'name', is: f.name.run() ?? '(none)' }, { what: 'crc', is: f.crc.run().toString(16) }]
      : v === 'archive.zip' ? f.entries.select(e => ({ what: e.name, is: `${e.method}, ${e.csize} → ${e.usize} bytes` })).run()
      : [{ what: 'machine', is: f.header.machine.run() }, { what: 'sections', is: f.sections.count() }, { what: 'symbols', is: f.symbols.count() }]
    return ui.table({ title: 'Summary', doc: `${f.issues().length} issues` }).of([{ what: 'issues', is: f.issues().length }, ...rows])
  },
  docs: s => ui.docs({ title: `${which.value}: documentation` }).of(GRAMMARS[which.value]),
}).state({
  layout: {
    split: 'row', sizes: [36, 34, 30],
    children: [
      { split: 'col', sizes: [11, 45, 46], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['summary'], active: 'summary' }, { tabs: ['hex'], active: 'hex' }] },
      { tabs: ['tree'], active: 'tree' },
      { tabs: ['docs'], active: 'docs' },
    ],
  },
})
