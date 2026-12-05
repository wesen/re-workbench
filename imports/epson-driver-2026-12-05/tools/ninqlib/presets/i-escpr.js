// An Epson print job, command by command
// The ESC/P-R jobs this project captured from Epson's driver (capture only: nothing is sent to a printer), decoded
// by the grammar in ninq/fmt/formats: the 1284.4 exit and EJL lines, remote-mode commands, then ESC/P-R commands with
// their parameters (the quality, page-quality and ABWP records are the ones tools/escprctl.py reads). The diff lines
// the two jobs up command by command: the contrast experiment added one command, q setb (contrast 10 in it).
import { ui } from 'ninq/ui'
import { decode, src, param } from 'ninq/fmt'
import { escpr } from 'ninq/fmt/formats'

const file = param.choice('job', ['neutral-header.escpr', 'contrast-test.escpr'], { doc: 'Which captured job to read.' })
const job = name => decode(src.file(ui.fixture(`formats/${name}`)), escpr)
const label = x => x.cls ? `${x.cls} ${x.name}` : x.name ? `remote ${x.name}` : x.mode ? `enter ${x.mode}` : x.$type || '?'

export default ui.bench('An Epson print job, command by command', {
  controls: ui.controls(),
  commands: s => job(file.value).items.select((x, i) => ({ n: i, command: label(x), length: x.len ?? '', params: x.params ?? x.line ?? '' }))
    .as(ui.table({ title: `${file.value}: commands`, doc: 'Every command of the job, in order.' })),
  tree: s => job(file.value).as(ui.tree({ title: `${file.value}: structure`, open: 1 })),
  hex: s => job(file.value).as(ui.hex({ title: `${file.value}: bytes`, follow: 'tree' })),
  settings: s => ui.table({ title: 'Job and quality settings', doc: 'The parameters of the setup commands, one per row.' }).of(job(file.value).items
    .where(x => x.params && typeof x.params === 'object' && !(x.params instanceof Uint8Array) && x.params.$type)
    .run().flatMap(x => Object.entries(x.params).map(([field, value]) => ({ command: `${x.cls} ${x.name}`, record: x.params.$type, field, value })))),
  diff: ui.structdiff({ title: 'neutral → contrast-test, command by command', key: 'command', doc: 'The jobs lined up by command (a byte diff would shift after the first insertion); show what is the same with the toggle.' })
    .of({ before: job('neutral-header.escpr').items.select(x => ({ command: label(x), length: x.len ?? '', params: x.params ?? x.line ?? '' })).run(),
          after: job('contrast-test.escpr').items.select(x => ({ command: label(x), length: x.len ?? '', params: x.params ?? x.line ?? '' })).run() }),
  docs: ui.docs({ title: 'ESC/P-R: documentation' }).of(escpr),
}).state({
  layout: {
    split: 'row', sizes: [40, 30, 30],
    children: [
      { split: 'col', sizes: [11, 56, 35], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['commands'], active: 'commands' }, { tabs: ['settings', 'diff'], active: 'settings' }] },
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['tree'], active: 'tree' }, { tabs: ['hex'], active: 'hex' }] },
      { tabs: ['docs'], active: 'docs' },
    ],
  },
})
