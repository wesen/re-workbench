// What a patch fixed, and what it missed
// libtlv 2.4.0 → 2.4.1. compare() pairs the functions and diffs the changed ones; the variant table looks for the
// same pattern (a memcpy of header.size bytes) everywhere in 2.4.1, and colors the copies no check guards.
import { ui } from 'ninq/ui'

const before = bin('demo:libtlv@2.4.0')
const after = bin('demo:libtlv@2.4.1')
const diff = before.compare(after)
const changed = diff.where(r => r.status !== 'same')
const name = ui.selected('changed', { fn: 'ParseTlvRecord' }).fn

const variants = after.calls(code.call('memcpy', $.dst, $.src, $.len))
  .where(m => m.len.text().includes('arg0 + 2'))
  .select(m => ({ fn: m.caller.name, at: m.address, len: m.len.text(), checks: m.guard().count(), unchecked: m.guard().count() === 0 }))

export default ui.bench('Patch diff: libtlv 2.4.0 → 2.4.1', {
  changed: changed.select(r => ({ fn: r.fn, status: r.status, similarity: r.similarity, calls: r.delta.calls, strings: r.delta.strings })).as(ui.table({ title: 'What changed' })),
  counts: diff.counts().as(ui.json({ title: 'Counts' })),
  diff: diff.fn(name).as(ui.diff({ title: `${name}: 2.4.0 ↔ 2.4.1` })),
  variants: variants.as(ui.table({ title: 'Same pattern in 2.4.1', tone: { column: 'unchecked', values: { true: 'bad', false: 'ok' } } })),
  similarity: diff.select(r => ({ fn: r.fn, similarity: r.similarity })).as(ui.bars({ title: 'Similarity', label: 'fn', value: 'similarity' })),
}).state({
  layout: {
    split: 'row', sizes: [42, 58],
    children: [
      { split: 'col', sizes: [40, 60], children: [{ tabs: ['changed', 'counts'], active: 'changed' }, { tabs: ['variants', 'similarity'], active: 'variants' }] },
      { tabs: ['diff'], active: 'diff' },
    ],
  },
})
