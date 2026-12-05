// p6b: the same inside a builder, so the rest of the bench draws
import { ui } from 'ninq/ui'
import { src, decode, struct, u8 } from 'ninq/fmt'
const F = struct('F', { a: u8 })
export default ui.bench('p6b', {
  ok: ui.table().of([{ a: 1 }]),
  issues: s => decode(src.bytes([1]), F).issues().as(ui.table()),
})
