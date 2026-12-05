// The answers that are refusals: a section that is not there, bytes past a segment, and the file itself as a value
// (the engine's json() has no printed form for it). All on demo:dwx.
import { ui } from 'ninq/ui'

const b = bin('demo:dwx')
const sections = b.sections()

export default ui.bench('dwx: what it refuses', {
  missing: ui.json({ title: 'A section that is not there' }).of(sections.where(s => s.name === '.nonesuch').first()),
  far: b.bytes('0x2000', 4096).as(ui.hex({ title: 'Past the segment' })),
  zero: b.bytes('0x0', 16).as(ui.hex({ title: 'At zero' })),
  whole: ui.json({ title: 'The file itself' }).of(b),
  count: sections.select(s => ({ name: s.name, size: s.size })).where(s => s.size === 0).as(ui.table({ title: 'Empty sections' })),
})
