// Who calls whom
// The call graph of a small game loop, and the paths from main to the function you pick. Calls through pointers
// (all[i]->ops->update) are not edges, so Actor_Seek has no path from main: the graph says only what it can see.
import { ui } from 'ninq/ui'

const shapes = bin('demo:shapes')
const target = ui.selected('fns', { name: 'Actor_New' }).name
const paths = shapes.callgraph().from('main').to(target).paths({ max: 6 })

export default ui.bench('Call graph: demo:shapes', {
  graph: shapes.callgraph().edges().where(e => e.from !== '_start' && e.to !== 'deregister_tm_clones' && e.to !== 'register_tm_clones').as(ui.graph({ title: 'Every direct call', dir: 'LR' })),
  fns: shapes.fns().select(f => ({ name: f.name, size: f.size })).as(ui.table({ title: 'Functions' })),
  paths: paths.as(ui.graph({ title: `main → ${target}`, dir: 'LR' })),
  list: paths.as(ui.table({ title: 'Paths' })),
  callers: shapes.fn(target).callers().as(ui.table({ title: `Who calls ${target}` })),
}).state({
  layout: {
    split: 'col', sizes: [55, 45],
    children: [
      { split: 'row', sizes: [72, 28], children: [{ tabs: ['graph'], active: 'graph' }, { tabs: ['fns'], active: 'fns' }] },
      { split: 'row', sizes: [60, 40], children: [{ tabs: ['paths', 'list'], active: 'paths' }, { tabs: ['callers'], active: 'callers' }] },
    ],
  },
})
