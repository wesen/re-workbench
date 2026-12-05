// user-B probe: explore the unknown logger dump
import { ui } from 'ninq/ui'
import { src, explore, decode, u8, u16, u32, bytes, rest, struct, array, magic } from 'ninq/fmt'

const file = src.file(ui.fixture('formats/logger-dump.bin'))

export default ui.bench('user-B probe', {
  strings: explore(file).strings({ min: 3 }).as(ui.table({ title: 'strings' })),
  strides: explore(file).strides({ max: 64 }).as(ui.table({ title: 'strides' })),
  counts: explore(file).counts({ header: 16 }).as(ui.table({ title: 'counts' })),
})
