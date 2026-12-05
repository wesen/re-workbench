// What's inside a blob
// A file made by joining real files (an Epson job, a PNG, a gzip file, a ZIP, the start of an ELF executable) on
// 512-byte boundaries, as firmware images often are. scan() finds what it knows by its magic number and checks each
// find with its grammar (ok means it decodes with no issues). Click a find to decode it.
import { ui } from 'ninq/ui'
import { src, scan, explore, decode } from 'ninq/fmt'

const blob = src.file(ui.fixture('formats/blob.bin'))
const found = scan(blob)

export default ui.bench("What's inside a blob", {
  found: found.as(ui.table({ title: 'Found', doc: 'Every known signature, checked with its grammar.' })),
  part: s => {
    const row = s.selection.found
    const parts = found.where(p => p.ok).run()
    const part = (row && parts.find(p => p.at === row.at)) || parts[0]
    return part.decode().as(ui.tree({ title: `${part.kind} at 0x${part.at.toString(16)}`, open: 2 }))
  },
  entropy: explore(blob).entropy({ window: 512 }).as(ui.heat({ title: 'Entropy (0 to 1), 512-byte windows' })),
  signatures: ui.table({ title: 'Signatures scan() knows' }).of(scan.signatures ? scan.signatures() : []),
}).state({
  layout: {
    split: 'row', sizes: [40, 35, 25],
    children: [
      { tabs: ['found', 'signatures'], active: 'found' },
      { tabs: ['part'], active: 'part' },
      { tabs: ['entropy'], active: 'entropy' },
    ],
  },
})
