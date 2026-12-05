// Lena Fischer, patch verification: libtlv 2.4.0 → 2.4.1. Which change is the
// fix, and is the same bug still somewhere else?
import { ui } from 'ninq/ui'

const before = bin('demo:libtlv@2.4.0')
const after = bin('demo:libtlv@2.4.1')
const diff = before.compare(after)
const changed = diff.where(r => r.status !== 'same').run()
// her triage is state: each changed function is a card she moves; every move
// is an action (undo, history, why).
// (A slice's reducers run in the page too, so the code inside ui.slice(…)
// stays plain JavaScript: work out plans before.)
const triage = ui.slice('triage', {
  initial: changed.map(r => ({
    id: r.fn,
    fn: r.fn,
    status: r.status,
    similarity: r.similarity,
    verdict: 'to read',
  })),
  reducers: {
    move: (s, a) =>
      s.map(t => (t.id === a.id ? { ...t, verdict: a.to } : t)),
  },
  docs: { move: 'Moves a changed function to a verdict.' },
})
const variants = after
  .calls(code.call('memcpy', $.dst, $.src, $.len))
  .where(m => m.len.text().includes('arg0 + 2'))
  .select(m => ({
    fn: m.caller.name,
    at: m.address,
    len: m.len.text(),
    checks: m.guard().count(),
    unchecked: m.guard().count() === 0,
  }))

export default ui.bench('Is the patch complete?', {
  board: s =>
    ui
      .board({
        title: 'Changed functions (drag a card)',
        column: 'verdict',
        columns: ['to read', 'the fix', 'unrelated', 'still vulnerable'],
        id: 'id',
        label: 'fn',
        on: { move: e => triage.move({ id: e.id, to: e.to }) },
      })
      .of(s.triage),
  diff: s => {
    const fn =
      (s.selection.board && s.selection.board.fn) || 'ParseTlvRecord'
    return diff.fn(fn).as(ui.diff({ title: `${fn}: 2.4.0 ↔ 2.4.1` }))
  },
  variants: variants.as(
    ui.table({
      title: 'memcpy of a length from the message, in 2.4.1',
      tone: { column: 'unchecked', values: { true: 'bad', false: 'ok' } },
    })
  ),
  left: s =>
    ui.badge({ title: 'Every such copy checked in 2.4.1?' }).of(
      check('Every such copy checked in 2.4.1?', () => {
        const open = variants.run().filter(v => v.unchecked)
        return {
          ok: open.length === 0,
          why: open.length
            ? `no guard: ${open.map(v => v.fn).join(', ')}`
            : 'each has a guard',
        }
      })
    ),
})
