// Following one cursor, with bookmarks
// The bench's state is a store: actions, and pure reducers that run in the page and on the server. Every tile here
// follows the cursor (sync). The bookmarks are a slice of this script's own: press b to bookmark the cursor and
// Shift+B to clear them. Alt+← / Alt+→ go back and forward; Ctrl+Z undoes any of it. Open Script to watch .state().
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
ui.cursor('nav', { fn: 'rx_byte' })            // where the bench's cursor starts

// a slice of your own: its state, and reducers (pure: they get the state and the action, and use nothing else)
const marks = ui.slice('marks', {
  initial: [],
  reducers: {
    toggle: (list, a) => !a.address ? list
      : list.some(m => m.address === a.address) ? list.filter(m => m.address !== a.address)
      : [...list, { fn: a.fn, address: a.address }].slice(-20),
    clear: () => [],
  },
})

// keys: recorded once, filled with the state when pressed
ui.keys({
  b: s => marks.toggle({ fn: s.nav.fn, address: s.nav.address }),
  'Shift+B': () => marks.clear(),
})

// an effect runs on the server before the reducers, and may ask questions: a byte in the hex view → its function
ui.effect('nav/goto', a => a.fn || !a.address ? a : { ...a, fn: proto.at(a.address).name })

// each tile is built alone from the state (s => tile), and built again only when what it read changes: moving
// within a function changes nav.address, which no builder reads (the page marks it), so nothing is worked out again
const fnOf = s => proto.fn(s.nav.fn)
export default ui.bench('Following one cursor: demo:proto', {
  calls: proto.callgraph().edges()
    .where(e => e.from !== '_start' && e.to !== 'deregister_tm_clones' && e.to !== 'register_tm_clones')
    .as(ui.graph({ title: 'Call graph (click a function)', dir: 'LR', sync: true })),
  code: s => fnOf(s).il('hlil').as(ui.listing({ title: `${s.nav.fn}()`, sync: true })),
  asm: s => fnOf(s).il('asm').as(ui.listing({ title: `${s.nav.fn}: asm`, sync: true, marks: ui.bind('marks') })),
  flow: s => fnOf(s).cfg().as(ui.graph({ title: `${s.nav.fn}: blocks`, dir: 'TB', sync: true })),
  bytes: s => {
    const info = fnOf(s).info()
    return proto.bytes(info.pick('address'), info.pick('size')).as(ui.hex({ title: `${s.nav.fn}: bytes`, sync: true }))
  },
  // drawn by the page from the state: no request, no run
  marks: ui.table({ title: 'Bookmarks (b, Shift+B)', sync: true }).of(ui.bind('marks')),
  cursor: ui.json({ title: 'The cursor (state.nav)' }).of(ui.bind('nav')),
}).state({
  layout: {
    split: 'row', sizes: [30, 40, 30],
    children: [
      { split: 'col', sizes: [55, 25, 20], children: [{ tabs: ['calls'], active: 'calls' }, { tabs: ['marks'], active: 'marks' }, { tabs: ['cursor'], active: 'cursor' }] },
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['code', 'flow'], active: 'code' }, { tabs: ['bytes'], active: 'bytes' }] },
      { tabs: ['asm'], active: 'asm' },
    ],
  },
})
