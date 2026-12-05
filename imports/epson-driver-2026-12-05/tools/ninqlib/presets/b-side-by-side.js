// Two functions side by side
// Each side has a cursor of its own (ui.cursor): its function list, pseudo-C, asm and bytes follow it, and clicking
// on one side never moves the other. Here libtlv 2.4.1's patched ParseTlvRecord, and its unpatched sibling
// ParseExtRecord: the length check is on one side only. Alt+← goes back on the side you used last.
import { ui } from 'ninq/ui'

const lib = bin('demo:libtlv@2.4.1')
ui.cursor('left', { fn: 'ParseTlvRecord', color: 'blue' })      // each side, and its cursor marks, in its color
ui.cursor('right', { fn: 'ParseExtRecord', color: 'amber' })   

// a byte in a hex view gives an address alone: find its function, on either side
ui.effect(['left/goto', 'right/goto'], a => a.fn || !a.address ? a : { ...a, fn: lib.at(a.address).name })

// one side of the bench: four tiles that follow one cursor. Each is built alone (s => tile), so a jump on the left
// builds only the left's tiles again; the right's stay as they are.
function side(id) {
  const name = s => s[id].fn
  return {
    [`${id}_fns`]: lib.fns().select(f => ({ name: f.name, size: f.size })).as(ui.table({ title: 'Functions', sync: id })),
    [`${id}_code`]: s => lib.fn(name(s)).il('hlil').as(ui.listing({ title: `${name(s)}()`, sync: id })),
    [`${id}_asm`]: s => lib.fn(name(s)).il('asm').as(ui.listing({ title: `${name(s)}: asm`, sync: id })),
    [`${id}_hex`]: s => {
      const info = lib.fn(name(s)).info()
      return lib.bytes(info.pick('address'), info.pick('size')).as(ui.hex({ title: `${name(s)}: bytes`, sync: id }))
    },
  }
}

export default ui.bench('Two functions side by side', { ...side('left'), ...side('right') }, { look: { by: 'cursor', names: true } }).state({
  layout: {
    split: 'row', sizes: [50, 50],
    children: [
      { split: 'col', sizes: [52, 48], children: [
        { split: 'row', sizes: [30, 70], children: [{ tabs: ['left_fns'], active: 'left_fns' }, { tabs: ['left_code'], active: 'left_code' }] },
        { split: 'row', sizes: [55, 45], children: [{ tabs: ['left_asm'], active: 'left_asm' }, { tabs: ['left_hex'], active: 'left_hex' }] },
      ] },
      { split: 'col', sizes: [52, 48], children: [
        { split: 'row', sizes: [30, 70], children: [{ tabs: ['right_fns'], active: 'right_fns' }, { tabs: ['right_code'], active: 'right_code' }] },
        { split: 'row', sizes: [55, 45], children: [{ tabs: ['right_asm'], active: 'right_asm' }, { tabs: ['right_hex'], active: 'right_hex' }] },
      ] },
    ],
  },
})
