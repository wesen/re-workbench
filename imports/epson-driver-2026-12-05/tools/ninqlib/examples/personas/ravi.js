// Ravi Menon, malware analyst: a blob nobody labeled. What is in it, where,
// and what is left to explain?
import { ui } from 'ninq/ui'
import { src, scan, explore } from 'ninq/fmt'

const blob = src.file(ui.fixture('formats/blob.bin'))
const size = blob.length
const known = scan(blob)
  .where(f => f.ok)
  .select(f => ({
    name: f.kind,
    start: f.at,
    end: f.at + f.size,
    lane: 'decodes',
  }))
  .run()
const left = [] // what no find covers
let at = 0
for (const k of [...known].sort((a, b) => a.start - b.start)) {
  if (k.start > at)
    left.push({
      name: 'unexplained',
      start: at,
      end: k.start,
      lane: 'left',
    })
  at = Math.max(at, k.end)
}
if (at < size)
  left.push({ name: 'unexplained', start: at, end: size, lane: 'left' })
const entropy = explore(blob)
  .entropy({ window: 256, perRow: 1 })
  .select(r => ({ offset: r.at, entropy: r['+0'] }))
const strings = explore(blob)
  .strings({ min: 6 })
  .select(s => ({ offset: s.at, text: s.text }))
const explained = known.reduce((a, k) => a + k.end - k.start, 0)

export default ui.bench('Triage of a blob', {
  map: ui
    .ranges({
      title: 'Found, and left to explain',
      label: 'name',
      lane: 'lane',
      doc: 'Drag across the ranges to pick a stretch of the file.',
    })
    .of([...known, ...left]),
  entropy: ui
    .plot({
      title: 'Entropy, every 256 bytes (0 to 1)',
      x: 'offset',
      y: 'entropy',
      mark: 'area',
      doc: 'Brush a range: the strings keep the ones inside it.',
    })
    .of(entropy),
  strings: ui
    .table({
      title: 'Strings in the brushed range',
      filter: { tile: 'entropy', field: 'offset' },
    })
    .of(strings),
  left: ui.table({ title: 'Bytes no signature explains' }).of(
    left.map(l => ({
      from: l.start,
      to: l.end,
      size: l.end - l.start,
      zeros: blob
        .data()
        .subarray(l.start, l.end)
        .every(b => b === 0),
    }))
  ),
  verdict: ui
    .badge({ title: "Is every byte that isn't padding explained?" })
    .of(
      check("Is every byte that isn't padding explained?", () => {
        const unexplained = left.filter(
          l =>
            !blob
              .data()
              .subarray(l.start, l.end)
              .every(b => b === 0)
        )
        const where = unexplained
          .map(l => `${l.end - l.start} bytes at 0x${l.start.toString(16)}`)
          .join(', ')
        const share = Math.round((100 * explained) / size)
        return {
          ok: unexplained.length === 0,
          why: `${share}% decodes; ${where || 'the rest is zeros'}`,
        }
      })
    ),
})
