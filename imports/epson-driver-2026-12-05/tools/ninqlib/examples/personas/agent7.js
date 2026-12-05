// Agent-7, the pair: what the agent runs through eval() in the i-dsp bench,
// asked "which message renames a preset, and
// what is in it?". Each define is an action in the bench's history, with its
// reason; the person can undo any of them.
const { session, src, explore } = __ninq_module('ninq/fmt')
const { capture } = __ninq_module('ninq/fmt/net')
const { frames, framing } = __ninq_module('ninq/fmt/tools')
const tcp = capture(src.file(ui.fixture('formats/dsp-session.pcap')))
  .conversations(c => c.server.endsWith(':2101'))
  .first()
const lx = framing.stx({
  escape: 0x1b,
  xor: 0x80,
  special: [2, 3, 6, 0x15, 0x1b],
})
const renames = tcp
  .messages({ framing: lx })
  .where(m => m.part === 'frame' && m.value[0] === 0x8e)
  .select(m => m.value)
// the 2 renames from the app and the 12 names the DSP sent back
const lined = explore.align(renames)
const s = session(
  'lx48',
  src.bytes(renames.first(), { name: 'the first rename' })
)
for (const g of lined.suggest())
  s.at(g.at < 0 ? renames.first().length + g.at : g.at).define(
    g.as,
    g.name,
    { why: g.why }
  )
return { lined: lined.run(), code: s.code(), coverage: s.coverage() }
