// Verdicts and a claim
// Questions with a yes/no answer say on what basis and what they assumed. Here: does a message reach an unchecked
// copy in libtlv 2.4.1? The claim collects the steps; its strength is its weakest step, and what is missing is listed.
import { ui } from 'ninq/ui'

const lib = bin('demo:libtlv@2.4.1')
const copy = name => lib.fn(name).calls(code.call('memcpy', $.dst, $.src, $.len)).first()
const tlv = copy('ParseTlvRecord'), ext = copy('ParseExtRecord'), attr = copy('CopyAttr')

const c = claim('In libtlv 2.4.1, a message still reaches a memcpy whose length it controls (ParseExtRecord)')
  .step('ParseExtRecord copies header.size bytes', ext.len.text(), { expect: 'load16((arg0 + 2))' })
  .step('no check guards that copy', ext.guard().count(), { expect: 0 })
  .step('the patched sibling checks the same length', tlv.guard().count(), { expect: 1 })
  .step('OnMessage reaches ParseExtRecord', lib.callgraph().from('OnMessage').to('ParseExtRecord').paths().count(), { expect: 1 })
  .step('the destination is a stack buffer in DispatchRecord', lib.fn('DispatchRecord').il('hlil').any(r => r.text.includes('ParseExtRecord')), { expect: true })
  .missing('a message with size > 0x200 that crashes 2.4.1 (a fuzzer, or a capture)')

export default ui.bench('Verdicts: libtlv 2.4.1', {
  claim: c.as(ui.notebook({ title: 'The claim, step by step' })),
  reaches: lib.fn('OnMessage').never(code.call('memcpy'), { through: true }).as(ui.badge({ title: 'OnMessage never reaches memcpy?' })),
  pure: lib.fn('LibraryVersion').never(code.call('memcpy'), { through: true }).as(ui.badge({ title: 'LibraryVersion never reaches memcpy?' })),
  guarded: tlv.guardedBy(v.any).as(ui.badge({ title: "ParseTlvRecord's copy is guarded?" })),
  guards: ui.table({ title: 'Checks before each copy' }).of([
    { fn: 'ParseTlvRecord', len: tlv.len.text().run(), checks: tlv.guard().count().run() },
    { fn: 'ParseExtRecord', len: ext.len.text().run(), checks: ext.guard().count().run() },
    { fn: 'CopyAttr', len: attr.len.text().run(), checks: attr.guard().count().run() },
  ]),
  code: lib.fn('ParseExtRecord').il('hlil').as(ui.listing({ title: 'ParseExtRecord()' })),
}).state({
  layout: {
    split: 'row', sizes: [50, 50],
    children: [
      { tabs: ['claim'], active: 'claim' },
      { split: 'col', sizes: [18, 18, 18, 46], children: [{ tabs: ['reaches'], active: 'reaches' }, { tabs: ['pure'], active: 'pure' }, { tabs: ['guarded'], active: 'guarded' }, { tabs: ['guards', 'code'], active: 'guards' }] },
    ],
  },
})
