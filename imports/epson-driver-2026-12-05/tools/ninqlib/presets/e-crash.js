// Crash triage, joined to the code
// A crash report of the toy Epson filter (recorded under gdb when the bench started) is bound to the binary: frames
// become functions and call sites (basis observed). Pick a frame. Where does the NULL dictionary come from? Needs --toy.
import { ui } from 'ninq/ui'

const { epson } = require('./lib/epson')
const tool = bin('epson:rastertoescpII').use(epson)
const crash = evidence.ips(ui.fixture('crash.ips')).bind(tool)
const frames = crash.thread('crashed').frames()
const n = ui.selected('frames', { n: 2 }).n
const dict = crash.frame(1).arg(0)

export default ui.bench('Crash triage: toy rastertoescpII', {
  frames: frames.as(ui.table({ title: 'Crashed thread', columns: ['n', 'image', 'fn', 'call'] })),
  exception: crash.exception().as(ui.json({ title: 'Exception' })),
  code: n > 0 ? crash.frame(n).hlil.as(ui.code({ title: `Frame ${n}: the line` })) : ui.note('Frame 0 is in the library.'),
  fn: n > 0 ? tool.fn(frames.at(n).pick('fn').run()).il('hlil').as(ui.listing({ title: 'Its function', marks: { [frames.at(n).pick('call').run()]: 'hot' } })) : ui.note('No code for frame 0.'),
  origin: dict.origin({ depth: 3 }).as(ui.path({ title: 'Where the dictionary comes from' })),
  nullable: dict.canBe(0).as(ui.badge({ title: 'Can it be NULL?' })),
}).state({
  layout: {
    split: 'row', sizes: [44, 56],
    children: [
      { split: 'col', sizes: [40, 20, 40], children: [{ tabs: ['frames'], active: 'frames' }, { tabs: ['nullable', 'exception'], active: 'nullable' }, { tabs: ['code'], active: 'code' }] },
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['fn'], active: 'fn' }, { tabs: ['origin'], active: 'origin' }] },
    ],
  },
})
