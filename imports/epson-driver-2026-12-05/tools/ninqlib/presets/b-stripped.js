// Getting names back
// demo:proto and the same program stripped of symbols. compare() pairs functions by name, then by an exact hash of
// their code, then by similarity; strings and calls say what the unnamed ones do. Group g puts the names back.
import { ui } from 'ninq/ui'

const named = bin('demo:proto')
const stripped = bin('demo:proto-stripped')
const pairs = named.compare(stripped)
const rows = pairs.where(r => r.status === 'same' || r.status === 'changed')
  .select(r => ({ a: r.a, b: r.b, matched: r.matched, similarity: r.similarity }))
const pick = ui.selected('pairs', rows.where(r => r.a === 'rx_byte').first().run())

export default ui.bench('Getting names back: demo:proto-stripped', {
  pairs: rows.as(ui.table({ title: 'Pairs: a has symbols, b is stripped', tone: { column: 'matched', values: { hash: 'ok', similarity: 'warn' } } })),
  counts: pairs.counts().as(ui.json({ title: 'How they paired' })),
  strings: stripped.stringRefs().where(s => s.uses > 0).select(s => ({ text: s.text, in: s.fns })).as(ui.table({ title: 'Strings → functions (stripped)' })),
  named: named.fn(pick.a).il('hlil').as(ui.listing({ title: `${pick.a} (with symbols)` })),
  bare: stripped.fn(pick.b).il('hlil').as(ui.listing({ title: `${pick.b} (stripped)` })),
}).state({
  layout: {
    split: 'col', sizes: [45, 55],
    children: [
      { split: 'row', sizes: [55, 45], children: [{ tabs: ['pairs', 'counts'], active: 'pairs' }, { tabs: ['strings'], active: 'strings' }] },
      { split: 'row', sizes: [50, 50], children: [{ tabs: ['named'], active: 'named' }, { tabs: ['bare'], active: 'bare' }] },
    ],
  },
})
