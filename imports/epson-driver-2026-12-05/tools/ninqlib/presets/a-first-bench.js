// Your first bench
// One small program (a serial protocol's receiver), four tiles. Click a function; drag a tab onto another tile's
// edge to dock it there, or into its tab row; drag the gutters. Open "Script" to see every change written into .state().
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
const name = ui.selected('fns', { name: 'rx_byte' }).name
const fn = proto.fn(name)

const about = `
# How a bench works
- The **script** (top right: Script) is the bench. Each tile is a query shown as a widget: \`fn.il('hlil').as(ui.listing())\`.
- **Click** a row, a line or a graph node: the selection is saved in the script and the other tiles follow it.
- **Drag** a tab to dock it left, right, above or below another tile, or into its tabs. Drag gutters to resize.
- **Close** a tile with ×; bring it back from *Tiles*.
- The **agent** (right) has one tool, \`eval()\`: it can query, add tiles, select, dock and make new workspaces.
  Switch it to **JS** to run the same code yourself.
`

export default ui.bench('Your first bench: demo:proto', {
  fns: proto.fns().select(f => ({ name: f.name, address: f.address, size: f.size })).as(ui.table({ title: 'Functions' })),
  code: fn.il('hlil').as(ui.listing({ title: `${name}()` })),
  callers: fn.callers().as(ui.table({ title: `Who calls ${name}` })),
  callees: fn.callees().as(ui.table({ title: `What ${name} calls` })),
  about: ui.note(about, { title: 'Read me' }),
}).state({
  layout: {
    split: 'row', sizes: [26, 44, 30],
    children: [
      { tabs: ['fns'], active: 'fns' },
      { tabs: ['code'], active: 'code' },
      { split: 'col', sizes: [50, 25, 25], children: [{ tabs: ['about'], active: 'about' }, { tabs: ['callers'], active: 'callers' }, { tabs: ['callees'], active: 'callees' }] },
    ],
  },
})
