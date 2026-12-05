// p2: explore.checksum over all 144 records vs 143 (T-report-1 bug 2, T-report-2 bug 3); explore.align on 12 and 144
import { ui } from 'ninq/ui'
import { src, explore } from 'ninq/fmt'
const file = src.file(ui.fixture('formats/logger-dump.bin'))
const recs = Array.from({ length: 144 }, (_, i) => file.slice(0x40 + 10 * i, 10))
export default ui.bench('p2', {
  four: explore.checksum(recs.slice(0, 4), { at: -1, size: 1 }).as(ui.table()),
  all: explore.checksum(recs, { at: -1, size: 1 }).as(ui.table()),
  but97: explore.checksum(recs.filter((_, i) => i !== 97), { at: -1, size: 1 }).as(ui.table()),
  align12: explore.align(recs.slice(0, 12)).as(ui.table()),
  align144: explore.align(recs).as(ui.table()),
  header: explore.checksum([file.slice(0, 0x20)], { at: 0x1e, size: 2 }).as(ui.table()),
})
