// A serial protocol, decoded
// The command table in demo:proto (struct command COMMANDS[]) is read from the file with a declared type; a
// capture of frames (0x7e, length, command, payload, crc16) is split and checked in JavaScript with the same CRC
// as the firmware's crc16(). Pick a frame: its bytes light up and its handler's code opens.
import { ui } from 'ninq/ui'

const proto = bin('demo:proto')
proto.types.declare('struct command { unsigned char cmd; void *fn; const char *name; };')
const table = proto.data('COMMANDS').read('struct command', { count: 5 })
const commands = table.run().map(c => ({ cmd: c.cmd, hex: '0x' + c.cmd.toString(16).padStart(2, '0'), name: c.name, handler: proto.at(c.fn).name.run() }))

function crc16(bytes) {
  let c = 0xffff
  for (const b of bytes) {
    c ^= b << 8
    for (let i = 0; i < 8; i++) c = (c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xffff
  }
  return c
}

const capture = files.bytes(ui.fixture('proto-frames.bin'))
const raw = capture.run().hex.match(/../g).map(x => parseInt(x, 16))
const frames = [], fields = []
for (let i = 0; i < raw.length;) {
  if (raw[i] !== 0x7e) { i++; continue }
  const len = raw[i + 1], cmd = raw[i + 2], payload = raw.slice(i + 3, i + 3 + len)
  const crc = raw[i + 3 + len] << 8 | raw[i + 4 + len]
  const known = commands.find(c => c.cmd === cmd)
  frames.push({ at: i, size: len + 5, command: known ? known.name : '?', handler: known ? known.handler : null,
    payload: payload.map(b => b.toString(16).padStart(2, '0')).join(' '), crc: '0x' + crc.toString(16), ok: crc16([cmd, ...payload]) === crc })
  const n = frames.length - 1
  fields.push({ name: `#${n} start`, offset: i, size: 1, value: '0x7e' }, { name: `#${n} length`, offset: i + 1, size: 1, value: len },
    { name: `#${n} ${known ? known.name : 'command'}`, offset: i + 2, size: 1, value: cmd })
  if (len) fields.push({ name: `#${n} payload`, offset: i + 3, size: len, value: frames[n].payload })
  fields.push({ name: `#${n} crc`, offset: i + 3 + len, size: 2, value: frames[n].crc })
  i += len + 5
}
const pick = ui.selected('frames', frames[1])

export default ui.bench('A serial protocol: demo:proto', {
  frames: ui.table({ title: 'Frames in the capture', columns: ['at', 'command', 'payload', 'crc', 'ok', 'handler'] }).of(frames),
  hex: capture.as(ui.hex({ title: 'proto-frames.bin', fields })),
  commands: ui.table({ title: 'COMMANDS[] (from the file)' }).of(commands),
  handler: pick.handler ? proto.fn(pick.handler).il('hlil').as(ui.listing({ title: `${pick.handler}()` })) : ui.note('No handler for this command.'),
  dispatch: proto.fn('dispatch').il('hlil').as(ui.listing({ title: 'dispatch()' })),
  crc: proto.fn('crc16').il('hlil').as(ui.listing({ title: 'crc16() (polynomial 0x1021 = 4129)' })),
}).state({
  layout: {
    split: 'row', sizes: [52, 48],
    children: [
      { split: 'col', sizes: [40, 60], children: [{ tabs: ['frames', 'commands'], active: 'frames' }, { tabs: ['hex'], active: 'hex' }] },
      { tabs: ['handler', 'dispatch', 'crc'], active: 'handler' },
    ],
  },
})
