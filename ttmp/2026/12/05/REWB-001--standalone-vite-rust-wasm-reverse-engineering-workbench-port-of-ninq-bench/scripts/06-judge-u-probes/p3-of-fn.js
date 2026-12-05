// p3: .of(() => …) on a tile (T-report-1 bug 3)
import { ui } from 'ninq/ui'
import { src } from 'ninq/fmt'
const file = src.file(ui.fixture('formats/logger-dump.bin'))
export default ui.bench('p3', {
  ok: ui.table({ title: 'fine' }).of([{ size: file.data().length }]),
  n: ui.table({ title: 'x' }).of(() => [{ size: file.data().length }]),
})
