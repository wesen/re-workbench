// Control flow of a state machine
// rx_byte() is the protocol's receive state machine: an if/else chain on rx_state. The graph shows its blocks and
// the conditions on its edges; click a block to see its instructions and where it goes.
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
const which = param.choice('function', ['rx_byte', 'crc16', 'dispatch', 'frame_done', 'main'], { value: 'rx_byte' })
const fn = proto.fn(which.value)
const cfg = fn.cfg()

// a selection may name a block from another function (after changing the choice); keep it only if it still exists
const nodes = cfg.pick('nodes').rows().run()
const sel = ui.selected('graph', null)
const block = sel && nodes.some(n => n.id === sel.id) ? sel : null

const blocks = cfg.pick('nodes').rows().select(n => ({ block: n.id, instructions: n.insns, events: n.lines }))
const picked = block ? cfg.pick('nodes').rows().where(n => n.id === block.id).first() : ui.note('Click a block in the graph.')
const out = block ? cfg.pick('edges').rows().where(e => e.from === block.id || e.to === block.id) : cfg.pick('edges').rows()

export default ui.bench('Control flow: demo:proto', {
  controls: ui.controls({ title: 'Function' }),
  graph: cfg.as(ui.graph({ title: `${which.value}: blocks`, dir: 'TB' })),
  block: block ? picked.as(ui.json({ title: `Block ${block.id}` })) : picked,
  edges: out.as(ui.table({ title: block ? `Edges of ${block.id}` : 'Edges' })),
  blocks: blocks.as(ui.table({ title: 'Blocks' })),
  code: fn.il('hlil').as(ui.listing({ title: 'Pseudo-C' })),
}).state({
  layout: {
    split: 'row', sizes: [58, 42],
    children: [
      { tabs: ['graph', 'code'], active: 'graph' },
      { split: 'col', sizes: [14, 30, 28, 28], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['block'], active: 'block' }, { tabs: ['edges'], active: 'edges' }, { tabs: ['blocks'], active: 'blocks' }] },
    ],
  },
})
