// p6: decode(...).issues().as(ui.table()) (T-report-2 bug 2)
import { ui } from 'ninq/ui'
import { src, decode, struct, u8 } from 'ninq/fmt'
const F = struct('F', { a: u8 })
export default ui.bench('p6', {
  issues: decode(src.bytes([1]), F).issues().as(ui.table()),
})
