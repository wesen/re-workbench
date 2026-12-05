// p8: what ui.fixture gives, and the bundle path
import { ui } from 'ninq/ui'
import { src } from 'ninq/fmt'
export default ui.bench('p8', {
  path: ui.table().of([{ path: ui.fixture('formats/logo.png'), n: src.file(ui.fixture('formats/logo.png')).data().length }]),
})
