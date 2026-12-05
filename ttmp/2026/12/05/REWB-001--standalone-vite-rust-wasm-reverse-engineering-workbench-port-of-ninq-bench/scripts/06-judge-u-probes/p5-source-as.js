// p5: .as() on a Source (T-report-2 bug 1)
import { ui } from 'ninq/ui'
import { src } from 'ninq/fmt'
export default ui.bench('p5', {
  hex: src.file(ui.fixture('formats/logger-dump.bin')).as(ui.hex()),
})
