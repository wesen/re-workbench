// demo:libtlv@2.4.1: the c-sections preset's tiles on a demo binary — sections, their entropy, code sections, and bytes.
// Used by 03-record-answers.py (the original's answers) and web/src/test/cosplay-b.test.ts (the port's).
import { ui } from 'ninq/ui'

const b = bin('demo:libtlv@2.4.1')
const sections = b.sections().where(s => s.size > 0)
const rodata = sections.where(s => s.name === '.rodata').first().run()

export default ui.bench('demo:libtlv@2.4.1: sections and bytes', {
  ribbon: sections.as(ui.ribbon({ title: 'Sections (width: size, color: entropy)', value: 'entropy', max: 8, columns: ['name', 'address', 'size', 'kind', 'entropy'] })),
  entropy: sections.select(s => ({ name: s.name, entropy: s.entropy })).as(ui.bars({ title: 'Entropy per section', label: 'name', value: 'entropy' })),
  code: sections.where(s => s.kind === 'code').select(s => ({ name: s.name, size: s.size })).as(ui.table({ title: 'Code sections' })),
  big: sections.where(s => s.size > 4096).select(s => ({ name: s.name, size: s.size })).as(ui.table({ title: 'Sections over 4096 bytes' })),
  hex: b.bytes(rodata.address, 256).as(ui.hex({ title: `${rodata.name} @ ${rodata.address}` })),
  small: b.bytes(rodata.address, 32).as(ui.hex({ title: 'thirty-two bytes' })),
  picked: ui.json({ title: 'Picked section' }).of(rodata),
})
