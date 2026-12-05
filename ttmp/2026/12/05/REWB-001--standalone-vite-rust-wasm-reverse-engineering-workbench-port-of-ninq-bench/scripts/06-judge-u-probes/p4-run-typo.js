// p4: a misspelt field on a .run() result, and on the handle (T-report-1 bug 5)
import { ui } from 'ninq/ui'
import { src, decode, struct, u16, u8 } from 'ninq/fmt'
const F = struct('F', { a: u8, b: u16.le })
const file = src.bytes([1, 2, 0])
export default ui.bench('p4', {
  typo: s => decode(file, F).run().bb,
  handle: s => decode(file, F).bb,
  right: s => decode(file, F).run().b,
})
