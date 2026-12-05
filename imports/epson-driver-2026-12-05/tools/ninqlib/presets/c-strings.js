// Strings and who uses them
// Every string in /usr/bin/gzip with the functions that reference it. Pick one: its uses are marked in the code.
// The first fallback row comes from running the query now (.run()), then plain JavaScript picks it.
import { ui } from 'ninq/ui'

const gz = bin('/usr/bin/gzip')
const strings = gz.stringRefs()
  .where(s => s.uses > 0)
  .select(s => ({ text: s.text, uses: s.uses, fns: s.fns, address: s.address, at: s.at }))
  .sort(s => -s.uses)

const rows = strings.run()
const pick = ui.selected('strings', rows.find(r => r.text.includes('%s')) || rows[0])
const where = ui.selected('users', { fn: pick.fns[0] }).fn
const marks = Object.fromEntries(pick.at.map(a => [a, 'hot']))

export default ui.bench('Strings in /usr/bin/gzip', {
  strings: strings.as(ui.table({ title: 'Strings', columns: ['text', 'uses', 'fns'] })),
  users: ui.table({ title: `Functions using "${pick.text.slice(0, 30)}"` }).of(pick.fns.map(fn => ({ fn }))),
  refs: gz.refs(v.text(pick.text)).as(ui.table({ title: 'References' })),
  asm: gz.fn(where).il('asm').as(ui.listing({ title: `${where}: asm (uses marked)`, marks })),
  code: gz.fn(where).il('hlil').as(ui.listing({ title: `${where}: pseudo-C` })),
}).state({
  layout: {
    split: 'row', sizes: [40, 60],
    children: [
      { split: 'col', sizes: [60, 20, 20], children: [{ tabs: ['strings'], active: 'strings' }, { tabs: ['users'], active: 'users' }, { tabs: ['refs'], active: 'refs' }] },
      { tabs: ['asm', 'code'], active: 'asm' },
    ],
  },
})
