// Aiko Tanaka, matching decompilation: the struct her functions need. What do
// the uses say, and how far is that from the source?
import { ui } from 'ninq/ui'

const shapes = bin('demo:shapes')
// the uses of the object in each Actor_* function: d-struct's analysis
const names = [
  'Actor_SetState',
  'Actor_UpdateHealth',
  'Actor_Heal',
  'Actor_Move',
  'Actor_Seek',
  'Soldier_Update',
  'Turret_Update',
  'Actor_Draw',
  'Actor_New',
  'World_Step',
]

// plain JavaScript over the listings (immediate mode: .run() works the query
// out now).
// The object is arg0, or what calloc() returned in the constructor.
const BASE = String.raw`(?:arg0|result\(calloc\(\)\))`
const READ = new RegExp(
  String.raw`load(8|16|32|64)\(\(?${BASE}(?: \+ (\d+))?\)`,
  'g'
)
const WRITE = new RegExp(
  String.raw`\*\(u?int(8|16|32|64)_t \*\)\(${BASE}(?: \+ (\d+))?\)`,
  'g'
)
const TEXT = new RegExp(
  String.raw`strncpy\(${BASE} \+ (\d+), [^,]+, (\d+)\)`,
  'g'
)
const uses = []
for (const fn of names) {
  for (const line of shapes.fn(fn).il('mlil').run()) {
    for (const m of line.text.matchAll(READ))
      uses.push({
        fn,
        offset: Number(m[2] || 0),
        bits: Number(m[1]),
        how: 'read',
        at: line.address,
      })
    for (const m of line.text.matchAll(WRITE))
      uses.push({
        fn,
        offset: Number(m[2] || 0),
        bits: Number(m[1]),
        how: 'write',
        at: line.address,
      })
    for (const m of line.text.matchAll(TEXT))
      uses.push({
        fn,
        offset: Number(m[1]),
        bits: 8 * (Number(m[2]) + 1),
        how: 'text',
        at: line.address,
      })
  }
}
const offsets = [...new Set(uses.map(u => u.offset))].sort((a, b) => a - b)
const fields = offsets.map(off => {
  const here = uses.filter(u => u.offset === off)
  const bits = Math.max(...here.map(u => u.bits))
  const text = here.some(u => u.how === 'text')
  return {
    offset: off,
    size: bits / 8,
    name: text ? `text_${off.toString(16)}` : `f_${off.toString(16)}`,
    type: text
      ? `char[${bits / 8}]`
      : bits === 64
        ? 'void *'
        : `int${bits}_t`,
    readers: [...new Set(here.filter(u => u.how === 'read').map(u => u.fn))]
      .length,
    writers: [
      ...new Set(here.filter(u => u.how === 'write').map(u => u.fn)),
    ].length,
  }
})
// struct Actor in shapes.c, laid out for x86-64: what a matching
// decompilation must arrive at
const source = [
  ['ops', 0, 8],
  ['state', 8, 2],
  ['team', 10, 2],
  ['hp', 12, 4],
  ['maxHp', 16, 4],
  ['x', 20, 4],
  ['y', 24, 4],
  ['vx', 28, 4],
  ['vy', 32, 4],
  ['name', 36, 16],
  ['target', 56, 8],
]
const key = off => `+0x${off.toString(16).padStart(2, '0')}`
const found = Object.fromEntries(
  fields.map(f => [key(f.offset), `${f.size} bytes`])
)
const truth = Object.fromEntries(
  source.map(([, off, size]) => [key(off), `${size} bytes`])
)

export default ui.bench('A struct, from uses to source', {
  matrix: ui
    .matrix({
      title: 'Functions × offsets (uses), clustered',
      rows: 'fn',
      cols: 'field',
      value: 'n',
      order: 'cluster',
    })
    .of(uses.map(u => ({ fn: u.fn, field: key(u.offset), n: 1 }))),
  layout: ui
    .ranges({
      title: 'Recovered and source layouts',
      label: 'name',
      lane: 'lane',
    })
    .of([
      ...fields.map(f => ({
        name: f.name,
        start: f.offset,
        size: f.size,
        lane: 'recovered',
      })),
      ...source.map(([name, offset, size]) => ({
        name,
        start: offset,
        size,
        lane: 'source',
      })),
    ]),
  diff: ui
    .structdiff({ title: 'Recovered → source, by offset' })
    .of({ before: found, after: truth }),
  score: ui.badge({ title: 'Every member at its offset and size?' }).of(
    check('Every member at its offset and size?', () => {
      const right = Object.keys(truth).filter(k => found[k] === truth[k])
      return {
        ok: right.length === source.length,
        why: `${right.length} of ${source.length} members, as in shapes.c`,
      }
    })
  ),
})
