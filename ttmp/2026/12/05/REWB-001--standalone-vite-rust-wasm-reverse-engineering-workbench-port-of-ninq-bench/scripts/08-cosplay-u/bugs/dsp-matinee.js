// Renaming a preset on an old DSP
// A capture of a vendor's control app talking to an LX-48 (a made-up 2000s installed-sound DSP, on TCP port 2101) while
// the operator renamed preset 3 to "Wedding" and preset 5 to "Sunday AM". Nothing in ninq knows the protocol. From the
// capture: find the names in the bytes, see the frames around them (0x02 … 0x03, with 0x1b escapes), cut the stream
// into frames, line up messages of one kind, find the checksum, write the grammar and check it against every frame both
// ways, then build the bytes that rename another preset (the captured rename must come out byte for byte).
import { ui } from 'ninq/ui'
import { src, struct, array, u8, u16, i32, u32, bits, enumOf, choice, str, bytes, xor8, decode, toHex, session } from 'ninq/fmt'
import { capture } from 'ninq/fmt/net'
import { explore, frames, framing } from 'ninq/fmt/tools'

const cap = capture(src.file(ui.fixture('formats/dsp-session.pcap')))
const tcp = () => cap.conversations(c => c.server.endsWith(':2101')).first()
const app = () => tcp().sent('client')                   // what the control app sent, joined
const dsp = () => tcp().sent('server')                   // what the DSP sent back

// a frame is 0x02, a body, 0x03; in the body, 0x1b then the byte + 0x80 stands for a byte that would look like framing
const lx = framing.stx({ start: 0x02, end: 0x03, escape: 0x1b, xor: 0x80, special: [0x02, 0x03, 0x06, 0x15, 0x1b] })
const bodies = x => frames(x, { framing: lx }).where(f => f.part === 'frame')
const Acks = array(enumOf(u8, { ack: 0x06, nak: 0x15 })).untilEnd().doc('What the DSP sends between frames: one 0x06 for each frame it accepted.')

// the first rename, described field by field: each define is an action (select bytes in the hex view, or ask the agent)
const wedding = bodies(app()).where(f => f.value[0] === 0x8e).first().value
const s = session('lx48', src.bytes(wedding, { name: 'the first rename, unescaped' }), { doc: 'The rename message, described so far.' })

// the grammar, as it stood after the steps the tiles show
const Msg = struct('Lx48Msg', {
  msg: enumOf(u8, { set: 0x88, subscribe: 0x89, unsubscribe: 0x8a, recall: 0x8b, setString: 0x8e, getString: 0x8f }).doc('What to do; the DSP answers a set with nothing, a getString or setString with a setString.'),
  node: u16.hex().doc('The device: 0x0103 in every frame, and in its UDP announcements on port 2102.'),
  address: bits(u32, { vd: 8, object: 24 }).doc('Which block (vd 3: audio, vd 5: presets) and which object in it.'),
  param: u16.doc('Which parameter of the object; for preset names, the preset number.'),
  data: choice(r => r.msg, {
    set: i32.named('value'), subscribe: i32.units('ms').named('period'), unsubscribe: i32, recall: u32.named('preset'),
    setString: struct('Text', { len: u8.derive(r => r.text.length), text: str(r => r.len, 'latin1') }),
    getString: bytes(0),
  }),
  sum: u8.hex().check(xor8()).doc('xor of every byte before it (explore.checksum found it in every body).'),
}).endian('be').doc({ summary: 'A message to or from the LX-48: what is between 0x02 and 0x03, unescaped.' })

const what = f => f.part === 'between' ? (Array.isArray(f.value) ? f.value.map(x => x.toUpperCase()).join(' ') : `(${f.bytes})`)
  : f.msg === 'setString' ? `name of preset ${f.param} = "${f.data.text}"`
  : f.msg === 'getString' ? `name of preset ${f.param}?` : `${f.msg} ${where(f)} ${Object.values(f.data || {}).join(' ')}`
const where = f => `${f.address.vd}/${f.address.object.toString(16)}.${f.param}`        // block/object.param
const metering = f => f.msg === 'set' && f.address && f.address.vd === 3 && (f.address.object >> 8) === 2
const kinds = ['8e', '8f', '88', '89', '8a', '8b']
const name = param.text('name', { value: 'Graduation', doc: 'The new name.' })
const preset = param.slider('preset', { min: 1, max: 16, value: 7, doc: 'The preset to rename.' })
const meters = param.toggle('meters', { value: false, doc: 'Show the meter values the DSP streams back (110 frames).' })
const kind = param.choice('kind', kinds, { value: '8f', doc: 'Which messages (by first byte) to line up.' })
const rename = (n, text) => lx.wrap(Msg.encode({ msg: 'setString', node: 0x0103, address: { vd: 5, object: 1 }, param: n, data: { text } }))

export default ui.bench('Renaming a preset on an old DSP', {
  controls: ui.controls(),
  conversations: cap.conversations().as(ui.table({ title: 'Conversations', doc: 'A TCP connection to port 2101 that no dissector claims, and the DSP announcing itself over UDP.' })),
  names: s => explore(app()).strings({ min: 4 }).as(ui.table({ title: 'Text the app sent', doc: 'The two new names, each about a dozen bytes after an 0x8e.' })),
  bytes: s => decode(app(), bytes()).as(ui.hex({ title: 'App → DSP, raw', size: 512 })),
  frames: s => bodies(app()).select(f => ({ n: f.n, at: f.at, size: f.size, first: toHex([f.value[0]]), body: toHex(f.value, ' ') }))
    .as(ui.table({ title: 'App → DSP, cut at 0x02 … 0x03', doc: 'Bodies after undoing the 0x1b escapes: every one starts 01 03 after its first byte.' })),
  kinds: s => ui.pivot({ title: 'Frames by first byte and size', rows: ['side', 'first'], cols: ['size'], value: 'n', agg: 'count' })
    .of(tcp().messages({ framing: lx }).where(f => f.part === 'frame').select(f => ({ side: f.side === 'client' ? 'app' : 'dsp', first: toHex([f.value[0]]), size: f.value.length, n: 1 })).run()),
  align: s => explore.align(tcp().messages({ framing: lx }).where(f => f.part === 'frame' && toHex([f.value[0]]) === kind.value).select(f => f.value))
    .as(ui.table({ title: `Messages starting ${kind.value}, lined up`, doc: 'What each offset holds across them: constant, a few values, a count, a length, text, a checksum.' })),
  checksum: s => explore.checksum(bodies(app()).select(f => f.value), { at: -1, size: 1 })
    .as(ui.table({ title: 'Which checksum? (every body the app sent)', doc: 'Each algorithm and range that gives the last byte in every body, whatever its length.' })),
  decoded: s => tcp().messages(Msg, { framing: lx, between: Acks }).select(f => ({ n: f.n, ms: f.ms, side: f.side === 'client' ? 'app' : 'dsp', ok: f.ok, what: what(f), issue: f.issue ?? '' }))
    .as(ui.table({ title: 'Every message, both ways, in time', doc: 'The DSP answers each frame it accepts with 0x06.' })),
  talk: s => ui.sequence({ title: 'Who said what, in time', from: 'from', to: 'to', at: 'ms', label: 'what', doc: 'Turn on meters for the DSP\'s level stream.' })
    .of(tcp().messages(Msg, { framing: lx, between: Acks }).where(f => meters.value || !metering(f))
      .select(f => ({ ms: f.ms, from: f.side === 'client' ? 'app' : 'dsp', to: f.side === 'client' ? 'dsp' : 'app', what: what(f) })).run()),
  describe: st => s.decode().as(ui.hex({ title: 'Describe the rename (select bytes, then define them)', session: 'lx48', follow: 'grammar' })),
  described: st => ui.code({ title: 'Described so far' }).of(s.code()),
  grammar: ui.docs({ title: 'Lx48Msg: documentation' }).of(Msg),
  same: s => {
    const f = bodies(app()).where(f => f.value[0] === 0x8e).first()
    return ui.badge({ title: 'Our "Wedding" = the app\'s?' }).of(check.same(rename(3, 'Wedding'), app().slice(f.at, f.size)))
  },
  rename: s => {
    const wire = rename(preset.value, name.value)
    return ui.table({ title: `Rename preset ${preset.value} to "${name.value}"`, doc: 'Built from the grammar: len and sum are worked out; then escaped and framed.' }).of([
      { what: 'on the wire', bytes: wire.hex() },
      { what: 'read back', bytes: what(frames(wire, Msg, { framing: lx }).first()) }])
  },
}).state({
  params: { preset: 12, name: 'Matinee' },
  layout: {
    split: 'row', sizes: [36, 34, 30],
    children: [
      { split: 'col', sizes: [21, 36, 43], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['names', 'conversations', 'bytes'], active: 'names' }, { tabs: ['frames', 'decoded'], active: 'frames' }] },
      { split: 'col', sizes: [50, 50], children: [{ tabs: ['align', 'checksum', 'kinds'], active: 'align' }, { tabs: ['describe', 'described'], active: 'describe' }] },
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['talk'], active: 'talk' }, { tabs: ['same', 'rename', 'grammar'], active: 'same' }] },
    ],
  },
})
