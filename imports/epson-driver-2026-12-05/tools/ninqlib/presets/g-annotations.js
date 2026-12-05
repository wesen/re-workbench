// Proposing names and comments
// Changes (renames, comments, tags) are proposed, not written, until you press Apply (and the server runs with
// --allow write-db). Here the stripped proto handlers get names worked out from the strings they print. The tray
// shows each change with its basis; Apply writes it to the annotation layer, and later runs show the new names.
import { ui } from 'ninq/ui'

const ps = bin('demo:proto-stripped')
const why = { by: 'agent', why: 'stripped proto: named from the string each handler prints and the command it serves' }

// each handler is a function that references one of these strings; name it accordingly
const guess = [
  { text: 'pong', name: 'cmd_ping' }, { text: 'speed %d', name: 'cmd_set_speed' },
  { text: 'start', name: 'cmd_start' }, { text: 'stop', name: 'cmd_stop' }, { text: 'status %d', name: 'cmd_status' },
]
const refs = ps.stringRefs().run()
const dispatchFn = (refs.find(r => r.text.includes('unknown command')) || { fns: ['main'] }).fns[0]
const changes = guess.flatMap(g => {
  const hit = refs.find(r => r.text.startsWith(g.text))
  return hit && hit.fns.length === 1 ? [ps.fn(hit.fns[0]).rename(g.name, { ...why, confidence: 0.8 })] : []
})

export default ui.bench('Proposing names: demo:proto-stripped', {
  strings: ps.stringRefs().where(s => s.uses > 0).select(s => ({ text: s.text, in: s.fns })).as(ui.table({ title: 'Strings → the function that prints them' })),
  changes: ui.tray({ title: 'Proposed renames (Apply writes them)' }).of(changes),
  layer: ps.annotations().as(ui.table({ title: 'The annotation layer so far' })),
  dispatch: ps.fn(dispatchFn).il('hlil').as(ui.listing({ title: `${dispatchFn}: the command loop (names update after Apply)` })),
}).state({
  layout: {
    split: 'row', sizes: [46, 54],
    children: [
      { split: 'col', sizes: [50, 50], children: [{ tabs: ['strings'], active: 'strings' }, { tabs: ['changes'], active: 'changes' }] },
      { split: 'col', sizes: [35, 65], children: [{ tabs: ['layer'], active: 'layer' }, { tabs: ['dispatch'], active: 'dispatch' }] },
    ],
  },
})
