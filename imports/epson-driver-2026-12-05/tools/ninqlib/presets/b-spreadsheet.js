// Tiles that read tiles
// Like a spreadsheet: some tiles are worked out from other tiles' values (s.tiles.fns) and from selectors (ui.select,
// pure, so the page works them out too, at once). A tile written as s => tile is built alone, and built again only
// when what it read changes; each tile's footer says what it read. Press [ and ] (or the buttons) to change the size
// threshold: the big-functions table is drawn here with no request, and only the summary goes to the server.
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
ui.cursor('nav', { fn: 'frame_done' })

// a slice of this bench: the size threshold, and what changes it
const min = ui.slice('min', {
  initial: 64,
  reducers: { more: n => n * 2, less: n => Math.max(8, Math.floor(n / 2)), set: (n, a) => a.value },
  keys: { ']': 'more', '[': 'less' },
})

// selectors: from the state and from other tiles' values, here and on the server
const big = ui.select('big', s => (s.tiles.fns || []).filter(f => f.size >= s.min))
ui.select('share', s => {
  const all = (s.tiles.fns || []).reduce((n, f) => n + f.size, 0)
  return all ? Math.round(100 * s.derived.big.reduce((n, f) => n + f.size, 0) / all) : 0
})

export default ui.bench('Tiles that read tiles: demo:proto', {
  fns: proto.fns().select(f => ({ name: f.name, size: f.size })).as(ui.table({ title: 'Every function', sync: true, provides: ['functions'] })),
  // drawn by the page from s.derived.big: no request when the threshold changes
  big: ui.table({ title: 'Big functions (s.derived.big)', sync: true }).of(big),
  // built on the server from the state, a selector and another tile: again only when one of those changes
  summary: s => ({ threshold: s.min, big: s.derived.big.length, of: s.tiles.fns.length, bytes: `${s.derived.share}% of the code` }),
  // built again when the cursor moves, and only then
  code: s => proto.fn(s.nav.fn).il('hlil').as(ui.listing({ title: `${s.nav.fn}()`, sync: true })),
  calls: s => {
    const name = s.nav.fn
    return proto.callgraph().edges().where(e => e.from === name).select(e => ({ name: e.to })).as(ui.table({ title: `${name} calls`, sync: true }))
  },
  knobs: ui.buttons([
    { label: '− smaller', do: min.less() },
    { label: '+ bigger', do: min.more() },
    { label: 'back to 64', do: min.set({ value: 64 }) },
  ]),
}).state({
  layout: {
    split: 'row', sizes: [34, 30, 36],
    children: [
      { split: 'col', sizes: [12, 88], children: [{ tabs: ['knobs'], active: 'knobs' }, { tabs: ['fns'], active: 'fns' }] },
      { split: 'col', sizes: [30, 70], children: [{ tabs: ['summary'], active: 'summary' }, { tabs: ['big', 'calls'], active: 'big' }] },
      { tabs: ['code'], active: 'code' },
    ],
  },
})
