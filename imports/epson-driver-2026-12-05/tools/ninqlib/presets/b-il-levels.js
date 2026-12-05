// One function, four levels
// The same function as instructions (asm), effects (llil), events (mlil: calls, stores, branches) and pseudo-C (hlil),
// in tabs. Choose the function in Controls; with NINQ_BACKEND=binja the last three are Binary Ninja's own.
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
const which = param.choice('function', ['crc16', 'rx_byte', 'frame_done', 'dispatch', 'cmd_set_speed', 'main'], { value: 'crc16' })
const fn = proto.fn(which.value)

export default ui.bench('One function, four levels', {
  controls: ui.controls({ title: 'Controls' }),
  asm: fn.il('asm').as(ui.listing({ title: 'asm' })),
  llil: fn.il('llil').select(r => ({ address: r.address, text: r.insn, effects: r.effects })).as(ui.listing({ title: 'llil' })),
  mlil: fn.il('mlil').as(ui.listing({ title: 'mlil' })),
  hlil: fn.il('hlil').as(ui.listing({ title: 'hlil' })),
  info: fn.info().as(ui.json({ title: 'Function' })),
}).state({
  layout: {
    split: 'row', sizes: [22, 78],
    children: [
      { split: 'col', sizes: [35, 65], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['info'], active: 'info' }] },
      { split: 'row', sizes: [50, 50], children: [{ tabs: ['asm', 'llil'], active: 'asm' }, { tabs: ['hlil', 'mlil'], active: 'hlil' }] },
    ],
  },
})
