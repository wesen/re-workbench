# `ninq/fmt` — describing bytes, by example

These examples start with a fixed header and build up to firmware images, network captures, live serial links and an
agent that edits a format as it learns it. One grammar describes the bytes, and that same description decodes them,
encodes them, draws them, exports them, and can be edited step by step.

## What was built

This was written before the code. `js/fmt.js`, `js/fmt_formats.js` and `js/fmt_tools.js` build most of it; where the
code differs from an example, the code is right, and what wasn't built is said here.

| example | built | how it differs, or what is missing |
|---|---|---|
| 0–6 vocabulary, headers, byte order, counts, tags, offsets, checks | yes | `.endian()` takes `'le'`, `'be'`, a parameter, or `r => …` (r of the enclosing struct) |
| 7 transforms | yes | `sub(n).via(…).then(G)` as written, and `inflate(codec)` for a compressed stream that ends where its data ends (the host's codec says how much it used); zlib, deflate, gzip, lzma, xz and bz2 run on the host; `aes` is a stub that says so |
| 8–11 functions, fragments, parameters, diagnostics | yes | `param.slider/choice/hex/text/toggle`; a parameter is read with `.value` in builders |
| 12 Intel HEX, S-records | partly | `src.ihex()`, `src.srec()` give a memory image (`map()`, `gaps()`, `at(address)`, `flat()`, `entry`, `issues()`); no UF2, no `src.elf().segments()`, no `.code('thumb')` |
| 13 a raw flash dump, its base address | no | no `explore().bases()`, no `bin(dump, { map })`, no SVD peripherals |
| 14 carving | yes | `scan(source)` with built-in signatures (gzip, PNG, ELF, ZIP, ESC/P-R, pcap, JPEG, PDF, xz, 7z, bzip2, zstd, squashfs, uImage, DTB, cpio, SQLite), each validated by its grammar where there is one; `scan.signature(kind, { magic, grammar, size, align })` |
| 15 a container as a binary for ninq | no | no `loader()` |
| 16 standard formats | partly | ELF, PNG, gzip, ZIP, pcap, pcapng, Intel HEX, S-records, ESC/P-R; no PE, Mach-O, uImage or DTB grammars; ELF has no note table |
| 17 network captures | yes, differently | `capture(file)`: `.packets()` gives every layer by name (`p.Ipv4`, `p.has(G)`, `p.layer(G)`, `p.bytes()`), `.conversations()` the TCP connections and UDP flows, each with `sent('client')` (a source), `segments()` and `messages(grammar, { framing, between })` (both sides cut into messages, in time order); a grammar joins with `tables.udpPort.add(port, G)` (also `tcpPort`, `ipProto`, `ethertype`); no MQTT |
| 18 framing | partly | `frames(source, G, { framing, between, resync, max })`: a framing is a splitter and a codec, `framing.delimited(byte, codec)` or `framing.between(start, end, codec)`, with `slip()`, `cobs()`, `hdlc()`, `stx({ start, end, escape, xor, special })` as shortcuts; the codecs (`slip()`, `cobs()`, `hdlc()`, `escaped({ escape, xor, special })`) only stuff bytes; rows have `part: 'frame' | 'between'`, and `between: G` decodes what's between frames; `wrap(body)` builds a frame; preset `i-dsp` works a protocol out of a capture with them; no `src.serial()` or `src.tcp()` (nothing live) |
| 19 encoding | yes | `encode`, `.derive()`, defaults for magics, pads and checks, `roundtrip`, `mutate` |
| 20 exploring | yes | `entropy`, `strings`, `strides`, `counts`, `draft`, `explore.diff`, `explore.checksum` |
| 21 the grammar as data | partly | `.ir()` (lambdas with the fields they read), `.deps()`, `.docs()`, `toMarkdown`, `toKaitai`, `toC`; no grammar diff, `fromKaitai` or Wireshark export |
| 22 a session | yes | `session(name, source)`: `at(n).define()`, `remove`, `rename`, `type(name, size)`, `note`, `try`, `code()`, `coverage()`, `log()`; each step is an action of the bench (undo is the bench's) |
| 23 a live device | no | no `channel()` |
| 24 a bench | yes | `.as(ui.hex())` colors fields and its selection defines fields in a session; `ui.tree()`, `ui.docs()`; and the general-purpose widgets (`ui.treemap()`, `ui.ranges()`, …) take decoded values too |
| (added) docs | yes | `.doc(text \| object \| (value, r) => text)` on every component, `.docs()` doc-shaped data with cross-references |

## 0. The vocabulary

```js
import {
  u8, u16, u32, u64, i8, i16, i32, i64, f32, f64,      // numbers: .le / .be, or the struct's .endian()
  bits, bool, varint, leb128, bytes, str, cstr,         // sub-byte fields, variable-size numbers, bytes, text
  magic, pad, align, rest,                              // constants, padding, alignment, the rest of the stream
  struct, fields, array, choice, table, union,          // composition
  at, ptr, sub, lazy, when,                             // where things are, and when they are read
  computed, enumOf, flagsOf, expect,                    // values derived from what was read
  zlib, lzma, xor, aes, crc16, crc32, fletcher16,       // transforms (.via) and checks (.check)
  frames, framing, channel,                             // streams of messages
  src, param, fragment, component, transform, loader,   // sources, parameters, extensions
  decode, encode, scan, explore, session,               // running it: as a DAG, or step by step
} from 'ninq/fmt'

// There are two kinds of lambda, and where a lambda appears decides which kind it is:
//   r => …   runs while decoding or encoding. r is what has been read so far in this struct, plus
//            r.$up (the parent), r.$root, r.$pos, r.$index, r.$last (in arrays) and r.$param (parameters).
//   p => …   runs while the grammar is built. p holds the parameters, and the lambda returns a component.
//            The grammar is built again whenever one of the parameters it read changes.
```

## 1. A fixed header

```js
const Header = struct('Header', {
  magic:    magic('FWPK'),
  version:  u16.le,
  count:    u16.le,
  size:     u32.le,
  flags:    u8,
  reserved: pad(3),
})

const fw = src.file('firmware.pak')
const h = decode(fw, Header)          // a node in the DAG: nothing is read until .run() or a tile asks for it
h.run()
// → { magic: 'FWPK', version: 3, count: 12, size: 16864, flags: 1 }
h.version.run()                       // → 3
h.version.span()                      // → { start: 4, end: 6 }
h.as(ui.hex({ overlay: true }))       // a tile: the bytes, each field colored and named
```

## 2. Byte order, bit fields, enums and flags

```js
const Kind  = enumOf(u8, { app: 1, boot: 2, config: 3 })
const Flags = flagsOf(u8, { signed: 0x01, compressed: 0x02, encrypted: 0x04 })

const Header = struct('Header', {
  magic:   magic('FWPK'),
  version: bits(u8, { major: 4, minor: 4 }),     // high nibble first; bits(u16.le, …, { order: 'lsb' }) also works
  kind:    Kind,
  flags:   Flags,
  size:    u32,                                  // big-endian, from .endian() below
  crc:     u32.le,                               // except this one
}).endian('be')

decode(fw, Header).run()
// → { magic: 'FWPK', version: { major: 1, minor: 2 }, kind: 'app', flags: ['signed', 'compressed'],
//     size: 16864, crc: 0x9a3c51e0 }
// a value the enum doesn't know stays a number and becomes an issue: kind: 7 ⚠ 'not one of app, boot, config'
```

## 3. Sizes and counts that come from earlier fields

```js
const Entry = struct('Entry', {
  nameLen: u8,
  name:    str(r => r.nameLen, 'ascii'),     // r: what this struct has read so far
  offset:  u32.le,
  size:    u32.le,
})

const Pak = struct('Pak', {
  header:  Header,
  entries: array(Entry).count(r => r.header.count),
  data:    rest(),
})

// other ways for an array to end
array(Entry).untilEnd()                         // until the stream (or the sized parent) ends
array(Entry).until(r => r.$last.nameLen === 0)  // including the element that ends it
array(u8).while(b => b !== 0)                   // excluding it
array(Entry).size(r => r.header.size)           // as many as fit in this many bytes
```

## 4. Choosing by a tag (TLV)

```js
const Tlv = struct('Tlv', {
  tag:   u8,
  len:   u16.be,
  value: choice(r => r.tag, {
    0x01:    str('utf8').named('name'),                 // no length: the rest of value's len bytes
    0x02:    u32.be.named('serial'),
    0x10:    array(u16.be).untilEnd().named('ports'),
    default: bytes(),
  }).size(r => r.len),          // whichever case is picked, value is exactly len bytes, and the case reads inside them
})

decode(src.file('cfg.bin'), array(Tlv).untilEnd()).run()
// → [ { tag: 1, len: 6, value: { name: 'node-7' } }, { tag: 16, len: 4, value: { ports: [80, 443] } }, … ]
// a case that reads less than len: the rest shows as ‹2 bytes left›; reading more stops at len, with an issue
```

## 5. Offsets, pointers and lazy parts

```js
const Entry = struct('Entry', {
  nameLen: u8,
  name:    str(r => r.nameLen),
  offset:  u32.le,
  size:    u32.le,
  // read out of order, at the offset given, and only when someone asks (like Kaitai's instances)
  body:    at(r => r.offset, bytes(r => r.size)).lazy(),
})

const pak = decode(fw, Pak)
pak.entries.run()               // the table; each body shows as ‹lazy 0x1a40 +0x2c›
pak.entries[3].body.run()       // reads those 0x2c bytes, and nothing else

// pointers: an offset is read, then what it points to is decoded
const Sym = struct('Sym', {
  name: ptr(u32.le, cstr).base(r => r.$root.strtab.$start),   // offsets are relative to the string table
  addr: u32.le,
})
// at() is relative to the root by default: .from('parent'), .from('stream') or .from(r => …) change that
```

## 6. Checks that report instead of throwing

```js
const Record = struct('Record', {
  len:  u16.le,
  body: bytes(r => r.len),
  crc:  u16.le.check(crc16('ccitt-false').over('len', 'body')),
  end:  expect(u8, 0x0a),
})

const log = decode(src.file('log.bin'), array(Record).untilEnd())
log.issues()
// → [ { path: '[17].crc', span: [0x3f2, 0x3f4], kind: 'check', said: 0x1d0f, computed: 0x8812 },
//     { path: '[40].end', span: [0x9a1, 0x9a2], kind: 'expect', got: 0x00, wanted: 0x0a } ]
log.ok()                        // → false, but every record before and after is still decoded
log.where(r => r.crc.ok()).count()
```

## 7. Transforms: decompress, decrypt, unescape

```js
const Section = struct('Section', {
  method: enumOf(u8, { raw: 0, zlib: 1, xor: 2, aes: 3 }),
  iv:     when(r => r.method === 'aes', bytes(16)),
  len:    u32.le,
  data:   sub(r => r.len)                       // the next len bytes, as a stream of their own…
            .via(r => ({
              raw:  null,
              zlib: zlib(),
              xor:  xor(r.$param.key),
              aes:  aes.cbc(r.$param.aesKey, r.iv),
            })[r.method])
            .then(array(Tlv).untilEnd()),       // …decoded after the transform
})

const sec = decode(fw, Section)
sec.data[2].span()     // → { stream: 'Section.data (zlib)', start: 0x12, end: 0x18 }: an offset in the transformed bytes
sec.data.bytes()       // the decompressed bytes, as a source of their own: decode(sec.data.bytes(), Other)
// chained: .via(base64(), zlib()); transforms run both ways when encoding (example 19)
```

## 8. Grammars from functions, and components of your own

```js
// build-time composition is plain JS: a function that returns a grammar is a generic type
const lenPrefixed = (len, T) => struct(`LenPrefixed<${T.name}>`, { n: len, v: T.size(r => r.n) })
const List = T => struct(`List<${T.name}>`, { count: u16.le, items: array(T).count(r => r.count) })
const Names = List(lenPrefixed(u8, str('utf8')))          // a u16 count, then that many u8-length-prefixed strings

// a primitive the library doesn't have: decode, encode and a size, in plain JS
const bcd = component('bcd', {
  args:   digits => ({ digits }),
  size:   ({ digits }) => Math.ceil(digits / 2),
  decode: (b, { digits }) => Number([...b].map(x => `${x >> 4}${x & 15}`).join('').slice(0, digits)),
  encode: (v, { digits }) => String(v).padStart(digits, '0').match(/../g).map(d => (d[0] << 4) | d[1]),
  show:   v => String(v),
})
const Stamp = struct('Stamp', { date: bcd(6), time: bcd(6) })     // 25 12 05 06 56 00 → 251205, 65600

// a transform the library doesn't have (the vendor's LZ variant), usable in .via() both ways
const vlz = transform('vendor-lz', { decode: bytes => unvlz(bytes), encode: bytes => vlzPack(bytes) })
```

## 9. Fragments: shared fields, new methods, attribute bundles

```js
// a group of fields, spread into any struct
const Stamped = fields({ secs: u32.le, usecs: u32.le })

// methods added to a kind of component: every u32 and u64 gains .unix()
fragment('time', {
  on: ['u32', 'u64'],
  methods: {
    unix(unit = 's') { return this.map(v => new Date(v * (unit === 'ms' ? 1 : 1000))).show('date') },
  },
})
fragment('net', {
  on: ['u32', 'bytes'],
  methods: {
    ipv4() { return this.show(v => [24, 16, 8, 0].map(s => (v >>> s) & 255).join('.')) },
    mac()  { return this.size(6).show(b => [...b].map(x => x.toString(16).padStart(2, '0')).join(':')) },
  },
})

// attributes bundled once, then applied: how it looks, how it's checked
const secret = fragment.attrs({ color: 'red', show: 'redacted', note: 'key material' })

const Event = struct('Event', {
  ...Stamped,
  at:   u32.le.unix(),
  from: u32.be.ipv4(),
  key:  bytes(16).with(secret),
})

// methods on decoded values of one grammar
Header.methods({ signed: h => h.flags.includes('signed'), label: h => `v${h.version.major}.${h.version.minor}` })
decode(fw, Header).label()       // → 'v1.2'
```

## 10. Parameters: sliders and choices

```js
const key   = param.hex('key', 0x5a, { bytes: 1 })
const order = param.choice('order', ['le', 'be'])
const width = param.slider('width', { min: 1, max: 64, value: 16 })
const skip  = param.slider('skip', { min: 0, max: 0x400, step: 4, value: 0, hex: true })

// a build-time lambda: the grammar itself depends on parameters, and is built again when they move
const Row = struct('Row', p => ({ cells: array(u16).count(p.width) })).endian(p => p.order)

// a runtime lambda can read parameters too
const Body = sub(r => r.len).via(r => xor(r.$param.key))

export default ui.bench('Find the row width', {
  rows: decode(fw.from(skip), array(Row).count(32)).as(ui.table()),
  hex:  decode(fw.from(skip), array(Row).count(32)).as(ui.hex({ overlay: true })),
})
// the bench shows key, order, width and skip as controls: dragging width rebuilds Row, then decodes again
```

## 11. When it's used wrong

Each component is a proxy, so a mistake gets an error that names the field it's in and suggests a fix.

```js
struct('Entry', { nameLen: u8, name: str(r => r.namelen) })
// FormatError in Entry.name: r.namelen is not a field read so far. Did you mean nameLen?
//   Read so far: nameLen.

struct('Pak', { entries: array(Entry).count(r => r.header.count), header: Header })
// FormatError in Pak.entries: header is read after entries. Read header first, or say where it is: at(0, Header).

u32.le.be
// FormatError: u32.le already has a byte order. Use u32.be.

struct('Row', p => ({ cells: array(u16).count(r => r.width) }))
// FormatError in Row.cells: width is a parameter, not a field: use p.width here (the grammar is built again when
//   it changes), or r.$param.width.

u16.unix()
// FormatError: u16 has no method unix(). The fragment 'time' adds unix() to u32 and u64.

choice(r => r.tag, { 1: u8 }).count(4)
// FormatError: count() is a method of arrays. Did you mean array(choice(…)).count(4)?

decode(fw, Pak).entries[3].nmae
// FormatError: Entry has no field nmae. Fields: nameLen, name, offset, size, body.

// and while decoding, as issues rather than exceptions:
array(Entry).count(r => r.header.size)
// issue at 0x0c in Pak.entries: a count of 16864 can't fit, because it needs at least 168640 bytes and only 300 are left.
//   Stopped after entry 29.
```

## 12. Intel HEX, S-records, UF2: a memory map, not a file

```js
const img = src.ihex('fw.hex')                    // also src.srec(), src.uf2(), src.elf('x.elf').segments()
img.map()
// → [ { at: 0x08000000, size: 0x6a40 }, { at: 0x0800c000, size: 0x400 }, { at: 0x1fff7800, size: 0x10 } ]
img.gaps()                                        // holes are reported, and never read as zeros

const Vectors = struct('Vectors', {
  sp:        u32.le.show('address'),
  reset:     u32.le.code('thumb'),                // a code pointer: bit 0 is the Thumb bit, and disassembly starts here
  nmi:       u32.le.code('thumb'),
  hardFault: u32.le.code('thumb'),
  system:    array(u32.le.code('thumb')).count(12),
  irq:       array(u32.le.code('thumb')).count(82),
})
decode(img.at(0x08000000), Vectors).reset.run()   // → 0x08000189 (Thumb, so the code starts at 0x08000188)
decode(img.at(0x0800c000), Config)
```

## 13. A raw flash dump: find the base address, then the code

```js
const dump = src.file('spi-flash.bin')
explore(dump).bases({ arch: 'thumb', vectors: Vectors })
// → [ { base: 0x08000000, score: 0.97, why: '84 of 96 vectors point at Thumb code inside the image' },
//     { base: 0x00000000, score: 0.12, why: 'reset points past the end' } ]

const base = param.hex('base', 0x08000000)
const fw = bin(dump, {
  arch: 'thumb2',
  map: [
    { name: 'flash', at: p => p.base, size: dump.size(), from: 0, perm: 'rx' },
    { name: 'sram',  at: 0x2000_0000, size: 0x2_0000, perm: 'rw' },
  ],
  periph: svd('STM32F407.svd'),            // peripheral names and typed registers at 0x4000_0000…
  entry:  decode(dump, Vectors).reset,
})
fw.fn('Reset_Handler').il('hlil')          // from here, the rest of ninq works on it
fw.periph('USART2').refs()                 // which functions touch USART2, and through which registers
```

## 14. Carving: what's inside a firmware image

```js
const parts = scan(src.file('router.bin'))
// → [ { at: 0x000000, kind: 'uImage', size: 0x40 },
//     { at: 0x000040, kind: 'lzma',   size: 0x18f2c0 },
//     { at: 0x1a0000, kind: 'squashfs', size: 0x5c0000 },
//     { at: 0x7f0000, kind: 'unknown', entropy: 0.99 } ]     // high entropy, no signature: compressed or encrypted
parts.each(p => p.decode())                 // each with its own grammar, recursively (lzma → kernel → cpio …)
explore(src.file('router.bin')).entropy({ window: 4096 }).as(ui.heat())

// a signature of your own: where to look, what to decode, how big it is
scan.signature('vendor-config', { magic: 'CFG1', align: 0x1000, grammar: Config, size: r => r.len + 16 })
```

## 15. Your own container, as a binary for the rest of ninq

```js
loader('vendor-pak', {
  detect:   magic('FWPK'),                 // bin('x.pak') chooses this loader from the first bytes
  grammar:  Pak,
  arch:     r => ({ 1: 'thumb2', 2: 'mips32el' })[r.header.cpu],
  segments: r => r.entries.filter(e => e.kind === 'code')                // r: the decoded Pak
                 .map(e => ({ name: e.name, at: e.load, bytes: e.body, perm: 'rx' })),
  symbols:  r => r.entries.find(e => e.name === 'symtab')?.body.decode(array(Sym).untilEnd()),
  entry:    r => r.header.entry,
})

const app = bin('update.pak')     // a Binary, like an ELF: fns(), il(), callgraph(), strings()…
app.fns().count()
```

## 16. Standard formats are grammars too, with tables to extend

```js
import { elf, pe, macho, uimage, dtb } from 'ninq/fmt/formats'

decode(src.file('/bin/ls'), elf).sections.where(s => s.type === 'NOTE').run()

// a table is a choice that can be added to from anywhere (like Wireshark's dissector tables)
elf.tables.note.add({ owner: 'ACME', type: 1 }, struct('AcmeBuild', { build: u32.le, signature: bytes(64) }))
pe.tables.resource.add('RT_RCDATA', r => r.name === 'CONFIG' ? Config : bytes())
```

## 17. Network captures: layers and dissector tables

```js
import { eth, ipv4, udp, tcp, mqtt } from 'ninq/fmt/net'

const Telemetry = struct('Telemetry', {
  magic: magic('TM'),
  seq:   u16.be,
  kind:  enumOf(u8, { temp: 1, volts: 2 }),
  value: choice(r => r.kind, { temp: i16.be.scale(0.01), volts: u16.be.scale(0.001) }),
})
udp.table.add({ port: 47000 }, Telemetry)
udp.heuristics.add(Telemetry, r => r.magic.ok())   // also tried on any UDP payload that starts with 'TM'

const cap = src.pcap('field.pcapng')
const pkts = cap.packets().decode(eth)              // eth → ipv4 → udp → Telemetry, as far as the tables go
pkts.where(p => p.has(Telemetry))
    .select(p => ({ t: p.time, seq: p.get(Telemetry).seq, value: p.get(Telemetry).value }))
    .as(ui.table())

// TCP: reassembled byte streams, then messages in each direction
cap.streams(tcp.port(1883)).each(s => s.client.decode(array(mqtt.packet).untilEnd()))
```

## 18. A serial line: framing, resync, live

```js
// u-blox UBX frames from a GPS receiver
const Ubx = struct('Ubx', {
  sync:    magic([0xb5, 0x62]),
  cls:     u8,
  id:      u8,
  len:     u16.le,
  payload: choice(r => `${r.cls}.${r.id}`, { '1.7': NavPvt, '5.1': AckAck, default: bytes() }).size(r => r.len),
  ck:      u16.le.check(fletcher16.ubx().over('cls', 'id', 'len', 'payload')),
})

const port = src.serial('/dev/ttyACM0', { baud: 115200 })     // or src.file('capture.bin'), src.tcp('sim:9000')
const live = frames(port, Ubx, { resync: 'sync', maxLen: 1024 })
// on a bad check: report, step one byte past the sync, look for the next one
live.where(f => f.payload.is(NavPvt)).select(f => f.payload.pick('lat', 'lon', 'fixType')).as(ui.table({ follow: true }))

// escape-based framings
frames(port, Frame, { framing: framing.slip() })     // also framing.cobs(), framing.hdlc() (0x7e flags, 0x7d escapes),
                                                     // framing.stx({ start: 0x02, end: 0x03, escape: 0x1b, xor: 0x80 })
```

## 19. Encoding: the same grammar, the other way

```js
const Frame = struct('Frame', {
  sync: magic([0xaa, 0x55]),
  len:  u8.derive(r => r.body.length),                          // written from body when encoding
  cmd:  enumOf(u8, { ping: 1, read: 2, write: 3 }),
  body: bytes(r => r.len),
  crc:  u16.be.check(crc16('modbus').over('len', 'cmd', 'body')),  // verified when decoding, computed when encoding
})

Frame.encode({ cmd: 'read', body: [0x00, 0x10] })
// → aa 55 02 02 00 10 90 a1
Frame.roundtrip(sample)        // decode, encode, compare: the first differing byte and the field it belongs to
Frame.mutate({ cmd: 'write', body: [0, 0x10, 1] }, { fields: ['len', 'crc'], cases: 'boundaries' }).take(50)
// → frames with len 0, 1, 255, len ≠ body, a wrong crc …: test cases for a parser, run against a simulator
```

## 20. Exploring a format nobody has described

```js
const blob = src.file('unknown.dat')
explore(blob).entropy({ window: 256 }).as(ui.heat())
explore(blob).strings({ min: 4 })
explore(blob).strides()
// → [ { stride: 24, from: 0x40, count: 113, score: 0.91 } ]         records of 24 bytes, from 0x40
explore(blob).counts()
// → [ { at: 0x08, as: 'u16.le', value: 113, means: 'the number of 24-byte records' } ]

// two captures that differ in one thing you changed (the device's setpoint, 20 → 21)
explore.diff(src.file('set-20.bin'), src.file('set-21.bin'))
// → [ { at: 0x4a, a: 0x14, b: 0x15 }, { at: 0x7e, a: 0x2c91, b: 0x18b0 } ]     a value, then probably a checksum
explore.checksum(src.file('set-20.bin'), { at: 0x7e, size: 2 })
// → [ { algo: crc16('ccitt-false'), over: [0x00, 0x7e], matches: 'both files' } ]

// a draft grammar from what was found, as code to edit
explore(blob).draft().code()
// → struct('Draft', { head: bytes(8), count: u16.le, … records: array(struct('Rec', { f0: u32.le, … })).count(r => r.count) })
```

## 21. The grammar is data: IR, dependencies, exports

```js
Tlv.ir()
// → { kind: 'struct', name: 'Tlv', fields: [
//      { name: 'tag', type: { kind: 'int', bits: 8 } },
//      { name: 'len', type: { kind: 'int', bits: 16, endian: 'be' } },
//      { name: 'value', type: { kind: 'choice', on: { src: 'r => r.tag', reads: ['tag'] }, cases: { … } },
//        size: { src: 'r => r.len', reads: ['len'] } } ] }
// reads are traced once, when the grammar is built, by running each lambda on a proxy that records what it touches

Pak.deps().as(ui.graph())     // the DAG: entries ← header.count; body ← offset, size; crc ← len, body
Pak.diff(PakV2)               // what changed between two versions of a grammar

toKaitai(Pak)                 // .ksy, where the lambdas are simple enough to translate (the others are listed)
fromKaitai(readText('png.ksy'))
toC(Header)                   // packed C structs
toWiresharkLua(Telemetry)     // a dissector for the person who lives in Wireshark
```

## 22. The agent, step by step: a session over bytes

In a session every call is a mutation, an action on the grammar's IR. It goes through the same dispatch as the bench
(logged with who did it and why, and it can be undone), and a proposal can hold an agent's mutations for review.

```js
const s = session(src.file('unknown.dat'), { from: explore(src.file('unknown.dat')).draft() })

s.at(0x00).define(magic('KDAT'))
s.at(0x04).define(u16.le, 'version', { why: 'equals 2 in all 9 samples' })
s.at(0x08).define(u16.le, 'count')
s.at(0x40).define(array(s.struct('Rec', 24)).count(r => r.count), 'records')
s.type('Rec').at(0).define(u32.le.unix(), 'time', { why: 'every value is a date in 2024–2025 as Unix time' })
s.type('Rec').at(4).define(i16.le.scale(0.1), 'temp')

s.try(t => t.type('Rec').at(6).define(u16.le, 'humidity'))      // a preview: values and issues, nothing kept
// → { values: [412, 409, 415, …], issues: [], shape: 'smooth, 0..1000: plausibly tenths of a percent' }

s.log()
// → [ { n: 1, type: 'fmt/define', at: 0x00, as: "magic('KDAT')", by: 'agent' },
//     { n: 2, type: 'fmt/define', at: 0x04, as: 'u16.le', name: 'version', why: 'equals 2 in all 9 samples' }, … ]
s.undo()
s.coverage()        // → described: 0x00–0x0a, 0x40–0xa98; not yet: 0x0a–0x40
s.code()            // the grammar so far, as code for a script (and the IR, as s.ir())
```

## 23. The agent, live: a device behind a protocol (on a simulator)

```js
const link = channel(src.tcp('localhost:9000'), { send: Frame, receive: frames(Frame) })   // the simulator, not hardware

link.request({ cmd: 'read', body: [0x00, 0x10] }, { timeout: 500, match: r => r.cmd === 'read' })
// → { cmd: 'read', len: 4, body: <2c 01 00 00>, crc: ✓ }

// probing the commands it doesn't document, slowly, and noting what each one did
for (const c of range(0x04, 0x40)) {
  const reply = link.request({ cmd: c, body: [] }, { timeout: 200 })
  s.note(`cmd 0x${c.toString(16)}`, reply ? { len: reply.len, first: reply.body.slice(0, 4) } : 'no reply')
}
link.log().as(ui.table())     // every frame both ways, decoded, with timing
```

## 24. All of it in a bench

```js
const pak = decode(src.file('update.pak'), Pak)

export default ui.bench('Vendor update file', {
  hex:    pak.as(ui.hex({ overlay: true, sync: true })),      // click a byte to see its field, or a field to see its bytes
  tree:   pak.as(ui.tree({ sync: true })),
  files:  pak.entries.select(e => ({ name: e.name, at: e.offset, size: e.size, ok: e.body.ok() })).as(ui.table()),
  issues: pak.issues().as(ui.table()),
  deps:   Pak.deps().as(ui.graph()),
  code:   s => bin('update.pak').fn(s.nav.fn).il('hlil').as(ui.listing({ sync: true })),
})
// the parameters the grammar uses (key, base, width…) show as controls; selecting bytes in the hex view and choosing
// "define as u32" dispatches the same fmt/define action as the agent's session
```
