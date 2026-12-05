// p7: src.file with the bundle-relative path the P brief names (P-report-1 friction 5 / bug B3)
import { ui } from 'ninq/ui'
import { src } from 'ninq/fmt'
export default ui.bench('p7', {
  size: ui.table().of([{ n: src.file('ui/fixtures/formats/logo.png').data().length }]),
})
