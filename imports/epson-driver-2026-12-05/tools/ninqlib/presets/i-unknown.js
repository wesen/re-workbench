// A format nobody described (yet)
// A compiled terminfo entry, read as if its format were unknown. explore() looks at it (entropy, strings, record
// strides, numbers that could be counts), and a session describes it step by step: select bytes in the hex view and
// define them (u16.le, str…), or let the agent do it with s.at(0).define('u16.le', 'magic', { why }). Every step is an
// action of this bench: History shows who did what and why, and it can be undone. The tree shows the grammar so far.
import { ui } from 'ninq/ui'
import { src, explore, session } from 'ninq/fmt'

const file = src.file(ui.fixture('formats/terminfo-xterm'))
const s = session('terminfo', file, { doc: 'The terminfo grammar, described so far.' })

export default ui.bench('A format nobody described (yet)', {
  hex: st => s.decode().as(ui.hex({ title: 'Bytes (select some, then define them)', session: 'terminfo', size: 4096, follow: 'grammar' })),
  grammar: st => s.decode().as(ui.tree({ title: 'The grammar so far', open: 2 })),
  coverage: st => ui.table({ title: 'Not described yet' }).of(s.coverage().gaps),
  code: st => ui.code({ title: 'As code' }).of(s.code()),
  strings: explore(file).strings({ min: 3 }).as(ui.table({ title: 'Strings' })),
  counts: explore(file).counts({ header: 12 }).as(ui.table({ title: 'Numbers that could be counts or sizes', doc: 'u16 and u32 values in the first 12 bytes, and what they could measure.' })),
  entropy: explore(file).entropy({ window: 64 }).as(ui.heat({ title: 'Entropy' })),
}).state({
  layout: {
    split: 'row', sizes: [46, 30, 24],
    children: [
      { tabs: ['hex'], active: 'hex' },
      { split: 'col', sizes: [60, 40], children: [{ tabs: ['grammar', 'code'], active: 'grammar' }, { tabs: ['coverage'], active: 'coverage' }] },
      { tabs: ['counts', 'strings', 'entropy'], active: 'counts' },
    ],
  },
})
