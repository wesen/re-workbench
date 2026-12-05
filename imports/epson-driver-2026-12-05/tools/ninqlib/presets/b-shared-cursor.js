// One cursor, two benches
// ui.cursor('proto', { shared: true }) is a cursor of the project: every bench that declares it follows the same
// one. Make a second workspace from this preset (New → this one again), open each in its own browser tab or window,
// and move in either: the other follows. Each bench keeps its own view (pseudo-C, IL or asm) in a slice of its own.
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
const cur = ui.cursor('proto', { fn: 'dispatch', shared: true })
ui.effect('proto/goto', a => a.fn || !a.address ? a : { ...a, fn: proto.at(a.address).name })

// this bench's own choice: which listing to show
const view = ui.slice('view', { initial: 'hlil', reducers: { set: (v, a) => a.value } })

export default ui.bench('One cursor, two benches: demo:proto', {
  pick: ui.buttons([
    { label: 'pseudo-C', do: view.set({ value: 'hlil' }) },
    { label: 'IL', do: view.set({ value: 'mlil' }) },
    { label: 'asm', do: view.set({ value: 'asm' }) },
  ]),
  graph: proto.callgraph().edges()
    .where(e => e.from !== '_start' && e.to !== 'deregister_tm_clones' && e.to !== 'register_tm_clones')
    .as(ui.graph({ title: 'Call graph (shared cursor)', dir: 'LR', sync: 'proto' })),
  code: s => proto.fn(s.proto.fn).il(s.view).as(ui.listing({ title: `${s.proto.fn}: ${s.view}`, sync: 'proto' })),
}).state({
  layout: {
    split: 'row', sizes: [45, 55],
    children: [
      { split: 'col', sizes: [12, 88], children: [{ tabs: ['pick'], active: 'pick' }, { tabs: ['graph'], active: 'graph' }] },
      { tabs: ['code'], active: 'code' },
    ],
  },
})
