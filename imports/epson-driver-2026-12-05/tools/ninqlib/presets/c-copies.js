// Copies with a length from the input
// Every memcpy in demo:libtlv@2.4.0, with where its length comes from and whether a check guards it. Lengths read
// from the message (load16(arg0 + 2): header.size) with no guard are the ones to read first.
import { ui } from 'ninq/ui'

const lib = bin('demo:libtlv@2.4.0')
const copies = lib.calls(code.call('memcpy', $.dst, $.src, $.len))
const rows = copies.select(m => ({
  in: m.caller.name,
  at: m.address,
  len: m.len.text(),
  fromMessage: m.len.text().includes('arg0 + 2'),
  checks: m.guard().count(),
}))
const pick = ui.selected('copies', rows.first().run())
const one = copies.where(m => m.address === pick.at).first()

export default ui.bench('memcpy lengths: demo:libtlv@2.4.0', {
  copies: rows.as(ui.table({ title: 'memcpy calls', tone: { column: 'fromMessage', values: { true: 'bad' } } })),
  origin: one.len.origin({ depth: 4 }).as(ui.path({ title: `Where ${pick.in}'s length comes from` })),
  guards: one.guard().as(ui.table({ title: 'Checks on the way to it' })),
  code: lib.fn(pick.in).il('hlil').as(ui.listing({ title: `${pick.in}()`, marks: { [pick.at]: 'hot' } })),
  callers: lib.callgraph().from('OnMessage').to(pick.in).paths({ max: 6 })
    .concat(lib.callgraph().from('OnFileLoad').to(pick.in).paths({ max: 6 }))
    .as(ui.graph({ title: `From the entry points to ${pick.in}`, dir: 'LR' })),
}).state({
  layout: {
    split: 'row', sizes: [48, 52],
    children: [
      { split: 'col', sizes: [45, 30, 25], children: [{ tabs: ['copies'], active: 'copies' }, { tabs: ['origin'], active: 'origin' }, { tabs: ['guards'], active: 'guards' }] },
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['code'], active: 'code' }, { tabs: ['callers'], active: 'callers' }] },
    ],
  },
})
