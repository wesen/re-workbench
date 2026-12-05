// Frames on a serial line
// demo:proto reads a byte stream of frames (0x7e, length, command, payload, CRC-16) one byte at a time in rx_byte()
// and checks each frame in frame_done(). The same frames, described with ninq/fmt: frames() cuts the stream, and when
// a frame is bad (a wrong CRC, bytes between frames) it reports it and looks for the next 0x7e. Turn on damage to
// flip a bit and put junk between frames; encode builds frames from values with the same grammar.
import { ui } from 'ninq/ui'
import { src, frames, param, decode, array } from 'ninq/fmt'
import { protoFrame } from 'ninq/fmt/formats'

const damage = param.toggle('damage', { value: false, doc: 'Insert junk bytes and flip one bit of a frame.' })
const stream = () => {
  const good = Array.from(src.file(ui.fixture('proto-frames.bin')).data())
  if (!damage.value) return src.bytes(good, { name: 'proto-frames.bin' })
  return src.bytes([0x55, 0x55, ...good.slice(0, 5), 0x12, ...good.slice(5, 12), ...good.slice(12).map((b, i) => i === 3 ? b ^ 0x40 : b)], { name: 'damaged stream' })
}
const proto = bin('demo:proto')

export default ui.bench('Frames on a serial line', {
  controls: ui.controls(),
  frames: s => frames(stream(), protoFrame).select(f => ({ n: f.n, at: f.at, size: f.size, ok: f.ok, cmd: f.cmd ?? '', payload: f.payload ? JSON.stringify(f.payload) : '', crc: f.crc ?? '', issue: f.issue ?? '' }))
    .as(ui.table({ title: 'Frames', doc: 'What frames() found: good frames, bad ones, and bytes skipped to find the next 0x7e.' })),
  hex: s => decode(stream(), protoFrame).as(ui.hex({ title: 'The first frame, in the stream', size: 64 })),
  encoded: ui.table({ title: 'Encoded with the same grammar', doc: 'Values in, bytes out: len and crc are worked out from the grammar.' })
    .of([{ cmd: 'ping' }, { cmd: 'setSpeed', payload: { speed: 1000 } }, { cmd: 'status' }]
      .map(v => ({ value: JSON.stringify(v), bytes: protoFrame.encode(v).hex(), roundtrip: protoFrame.roundtrip(protoFrame.encode(v)).same ? 'same bytes' : 'differs' }))),
  docs: ui.docs({ title: 'The frame: documentation' }).of(protoFrame),
  rx: proto.fn('rx_byte').il('hlil').as(ui.listing({ title: 'proto.c: rx_byte()', doc: 'The receive state machine the grammar describes.' })),
  check: proto.fn('frame_done').il('hlil').as(ui.listing({ title: 'proto.c: frame_done()', doc: 'Where the CRC is checked: crc16() over the command and payload.' })),
}).state({
  layout: {
    split: 'row', sizes: [48, 52],
    children: [
      { split: 'col', sizes: [11, 50, 41], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['frames'], active: 'frames' }, { tabs: ['encoded', 'hex'], active: 'encoded' }] },
      { split: 'col', sizes: [50, 50], children: [{ tabs: ['docs'], active: 'docs' }, { tabs: ['check', 'rx'], active: 'check' }] },
    ],
  },
})
