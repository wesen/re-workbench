// p1: explore.checksum with a negative at and size 2 (T-report-1 bug 1)
import { ui } from 'ninq/ui'
import { src, explore, crc16 } from 'ninq/fmt'
const sample = src.bytes([1, 2, 3, 4, 5, 6, 0x1c, 0xd7])
export default ui.bench('p1', {
  crc: ui.table().of([{ crc16: crc16().compute(sample.slice(0, 6).data()) }]),
  pos6: explore.checksum([sample], { at: 6, size: 2 }).as(ui.table()),
  neg2: explore.checksum([sample], { at: -2, size: 2 }).as(ui.table()),
  neg1: explore.checksum([sample], { at: -1, size: 2 }).as(ui.table()),
})
