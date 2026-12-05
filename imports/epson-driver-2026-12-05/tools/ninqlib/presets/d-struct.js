// Recovering a struct from its uses
// demo:shapes passes an Actor* as the first argument to its Actor_* functions. The script reads each function's
// events, collects the offsets and widths used on the object, and proposes a struct; the heat map shows who uses
// which field. The source has 11 members; see how many the uses find.
import { ui } from 'ninq/ui'

const shapes = bin('demo:shapes')
const declare = param.toggle('declare', { value: true, label: 'Declare the guessed struct' })
const names = ['Actor_SetState', 'Actor_UpdateHealth', 'Actor_Heal', 'Actor_Move', 'Actor_Seek', 'Soldier_Update',
  'Turret_Update', 'Actor_Draw', 'Actor_New', 'World_Step']

// plain JavaScript over the listings (immediate mode: .run() works the query out now).
// The object is arg0, or what calloc() returned in the constructor.
const BASE = String.raw`(?:arg0|result\(calloc\(\)\))`
const READ = new RegExp(String.raw`load(8|16|32|64)\(\(?${BASE}(?: \+ (\d+))?\)`, 'g')
const WRITE = new RegExp(String.raw`\*\(u?int(8|16|32|64)_t \*\)\(${BASE}(?: \+ (\d+))?\)`, 'g')
const TEXT = new RegExp(String.raw`strncpy\(${BASE} \+ (\d+), [^,]+, (\d+)\)`, 'g')
const uses = []
for (const fn of names) {
  for (const line of shapes.fn(fn).il('mlil').run()) {
    for (const m of line.text.matchAll(READ)) uses.push({ fn, offset: Number(m[2] || 0), bits: Number(m[1]), how: 'read', at: line.address })
    for (const m of line.text.matchAll(WRITE)) uses.push({ fn, offset: Number(m[2] || 0), bits: Number(m[1]), how: 'write', at: line.address })
    for (const m of line.text.matchAll(TEXT)) uses.push({ fn, offset: Number(m[1]), bits: 8 * (Number(m[2]) + 1), how: 'text', at: line.address })
  }
}
const offsets = [...new Set(uses.map(u => u.offset))].sort((a, b) => a - b)
const fields = offsets.map(off => {
  const here = uses.filter(u => u.offset === off)
  const bits = Math.max(...here.map(u => u.bits))
  const text = here.some(u => u.how === 'text')
  return {
    offset: off, size: bits / 8, name: text ? `text_${off.toString(16)}` : `f_${off.toString(16)}`,
    type: text ? `char[${bits / 8}]` : bits === 64 ? 'void *' : `int${bits}_t`,
    readers: [...new Set(here.filter(u => u.how === 'read').map(u => u.fn))].length,
    writers: [...new Set(here.filter(u => u.how === 'write').map(u => u.fn))].length,
  }
})
const lead = fields.length && fields[0].offset > 0 ? `  char gap_0[${fields[0].offset}];\n` : ''
const c = 'struct Actor {\n' + lead + fields.map((f, i) => {
  const next = fields[i + 1]
  const gap = next ? next.offset - (f.offset + f.size) : 0
  const decl = f.type.startsWith('char[') ? `char ${f.name}${f.type.slice(4)}` : `${f.type} ${f.name}`
  return `  ${decl};` + (gap > 0 ? `\n  char gap_${(f.offset + f.size).toString(16)}[${gap}];` : '')
}).join('\n') + '\n};'

const tiles = {
  heat: ui.heat({ title: 'Function × field (uses)', rows: 'fn', cols: 'field', value: 'n' }).of(
    names.flatMap(fn => offsets.map(off => ({ fn, field: `+0x${off.toString(16)}`, n: uses.filter(u => u.fn === fn && u.offset === off).length || null })))),
  fields: ui.table({ title: 'Offsets used on arg0' }).of(fields),
  c: ui.code({ title: 'Guessed C' }).of(c),
  uses: ui.table({ title: 'Every use', columns: ['fn', 'offset', 'bits', 'how', 'at'] }).of(uses),
}
if (declare.value) {
  const decl = shapes.types.declare(c, { by: 'wesen', why: 'offsets and widths used on arg0 in the Actor_* functions', confidence: 0.6 })
  tiles.layout = shapes.types.get('Actor').as(ui.struct({ title: 'struct Actor (declared)' }))
  tiles.hp = shapes.fn(ui.selected('heat', { row: 'Actor_Heal' }).row).il('hlil').as(ui.listing({ title: 'Pseudo-C with the struct' }))
  tiles.keep = ui.tray({ title: 'Keep the declaration' }).of(decl)
}
tiles.controls = ui.controls({ title: 'Controls' })

export default ui.bench('Recovering struct Actor', tiles).state({
  layout: {
    split: 'row', sizes: [50, 50],
    children: [
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['heat'], active: 'heat' }, { tabs: ['fields', 'uses'], active: 'fields' }] },
      { split: 'col', sizes: [45, 35, 20], children: [{ tabs: ['layout', 'c'], active: 'layout' }, { tabs: ['hp'], active: 'hp' }, { tabs: ['controls', 'keep'], active: 'controls' }] },
    ],
  },
})
