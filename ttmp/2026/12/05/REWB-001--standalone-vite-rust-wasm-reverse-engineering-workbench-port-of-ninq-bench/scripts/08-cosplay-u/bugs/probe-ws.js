// probe: the logger dump, as a user might start
import { ui } from 'ninq/ui'
import { src, decode, bytes } from 'ninq/fmt'
import { explore } from 'ninq/fmt/tools'

const file = src.file(ui.fixture('formats/logger-dump.bin'))

export default ui.bench('Logger dump probe', {
  hex: s => decode(file, bytes()).as(ui.hex({ title: 'Raw', size: 128 })),
  strings: s => explore(file).strings({ min: 3 }).as(ui.table({ title: 'Strings' })),
  checksum: s => explore.checksum([file.slice(0, 32)], { at: 30, size: 2 }).as(ui.table({ title: 'Header checksum?' })),
})
