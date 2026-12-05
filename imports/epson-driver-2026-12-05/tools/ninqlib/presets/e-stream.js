// Stops, as they happen
// A feed is a list in the bench's state that the server appends to while its producer runs. Here the producer runs
// demo:proto under gdb and emits each stop when it happens; the page draws them as they arrive, and a selector
// counts them by command. Start and Stop are actions (feeds/start, feeds/stop), so the agent can press them too,
// and History shows the stream. Click a stop to read the code there. Needs the server's --allow debug.
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
const calls = proto.fn('frame_done').calls(code.call('dispatch', $.cmd, $.payload, $.n))
const stops = ui.feed('stops', { max: 200 })
ui.cursor('nav', { fn: 'frame_done' })

// runs on the server when the feed starts: emit() appends to the feed (and fails once it is stopped)
ui.producer(stops, emit => {
  debug(proto, { stdin: ui.fixture('proto-frames.bin') }, d => {
    d.breakAt(calls)
    for (let i = 0; i < 50; i++) {
      const s = d.continue()
      if (s.reason !== 'breakpoint') { emit({ stop: s.reason, code: s.code ?? null }); break }
      const cmd = s.value('cmd').value, n = s.value('n').value
      emit({ stop: 'dispatch', at: s.pc, cmd: '0x' + cmd.toString(16), n, payload: n ? s.read(s.arg(1), n) : '' })
    }
  })
})

// a stop's address, from a click: its function
ui.effect('nav/goto', a => a.fn || !a.address ? a : { ...a, fn: proto.at(a.address).name })

const byCmd = ui.select('byCmd', s => {
  const seen = {}
  for (const x of s.stops) if (x.cmd) seen[x.cmd] = (seen[x.cmd] || 0) + 1
  return Object.entries(seen).map(([cmd, n]) => ({ cmd, n }))
})

export default ui.bench('Stops, as they happen: demo:proto', {
  run: ui.buttons([{ feed: stops, label: 'gdb on demo:proto' }, { label: 'Clear', do: stops.clear() }]),
  stops: ui.table({ title: 'Stops (live)', sync: true }).of(ui.bind('stops')),
  cmds: ui.bars({ title: 'Stops by command (s.derived.byCmd)' }).of(byCmd),
  code: s => proto.fn(s.nav.fn).il('hlil').as(ui.listing({ title: `${s.nav.fn}()`, sync: true })),
}).state({
  layout: {
    split: 'row', sizes: [52, 48],
    children: [
      { split: 'col', sizes: [12, 58, 30], children: [{ tabs: ['run'], active: 'run' }, { tabs: ['stops'], active: 'stops' }, { tabs: ['cmds'], active: 'cmds' }] },
      { tabs: ['code'], active: 'code' },
    ],
  },
})
