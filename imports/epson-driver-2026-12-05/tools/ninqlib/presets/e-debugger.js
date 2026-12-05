// Watching it run
// demo:proto runs under gdb with the frame capture on stdin. Breakpoints are patterns (the call to dispatch in
// frame_done), so the stops read the call's holes from registers: basis observed. Needs the server's --allow debug.
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
const calls = proto.fn('frame_done').calls(code.call('dispatch', $.cmd, $.payload, $.n))
const limit = param.slider('stops', { value: 10, min: 1, max: 20, label: 'Stops to record' })

const seen = debug(proto, { stdin: ui.fixture('proto-frames.bin') }, d => {
  d.breakAt(calls)
  const out = []
  for (let i = 0; i < limit.value; i++) {
    const s = d.continue()
    if (s.reason !== 'breakpoint') { out.push({ stop: s.reason, code: s.code ?? null }); break }
    const cmd = s.value('cmd').value, n = s.value('n').value
    out.push({ stop: 'dispatch', at: s.pc, cmd: '0x' + cmd.toString(16), n, payload: n ? s.read(s.arg(1), n) : '' })
  }
  return out
})

export default ui.bench('Watching demo:proto run', {
  stops: ui.table({ title: 'Stops (observed)' }).of(seen),
  where: calls.select(m => ({ at: m.address, cmd: m.cmd.text(), n: m.n.text() })).as(ui.table({ title: 'Breakpoints (from the pattern)' })),
  code: proto.fn('frame_done').il('hlil').as(ui.listing({ title: 'frame_done()' })),
  controls: ui.controls({ title: 'Controls' }),
}).state({
  layout: {
    split: 'row', sizes: [55, 45],
    children: [
      { split: 'col', sizes: [70, 30], children: [{ tabs: ['stops'], active: 'stops' }, { tabs: ['controls', 'where'], active: 'controls' }] },
      { tabs: ['code'], active: 'code' },
    ],
  },
})
