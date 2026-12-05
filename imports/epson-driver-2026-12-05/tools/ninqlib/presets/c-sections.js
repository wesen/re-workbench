// Sections, entropy and bytes
// The file's sections as a ribbon colored by entropy (bits per byte: code ~6, text ~4, compressed or encrypted ~8).
// Pick a section for its bytes; shift-click in the hex view selects a range. Choose the file in Controls.
import { ui } from 'ninq/ui'

const file = param.choice('file', ['/usr/bin/ls', '/usr/bin/gzip', '/usr/bin/tar', 'demo:dwx', 'demo:libtlv'], { value: '/usr/bin/ls' })
const size = param.slider('bytes', { value: 512, min: 64, max: 4096, step: 64, label: 'Bytes to show' })
const b = bin(file.value)
const sections = b.sections().where(s => s.size > 0)
const pick = ui.selected('ribbon', sections.where(s => s.name === '.rodata').first().run())
const range = ui.selected('hex', null)

export default ui.bench('Sections and bytes', {
  controls: ui.controls({ title: 'Controls' }),
  ribbon: sections.as(ui.ribbon({ title: 'Sections (width: size, color: entropy)', value: 'entropy', max: 8, columns: ['name', 'address', 'size', 'kind', 'entropy'] })),
  entropy: sections.select(s => ({ name: s.name, entropy: s.entropy })).as(ui.bars({ title: 'Entropy per section', label: 'name', value: 'entropy' })),
  hex: b.bytes(pick.address, size.value).as(ui.hex({ title: `${pick.name} @ ${pick.address}` })),
  picked: ui.json({ title: 'Selected bytes' }).of(range || { hint: 'Click a byte; shift-click another to select a range.' }),
}).state({
  layout: {
    split: 'col', sizes: [40, 60],
    children: [
      { split: 'row', sizes: [20, 50, 30], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['ribbon'], active: 'ribbon' }, { tabs: ['entropy'], active: 'entropy' }] },
      { split: 'row', sizes: [72, 28], children: [{ tabs: ['hex'], active: 'hex' }, { tabs: ['picked'], active: 'picked' }] },
    ],
  },
})
