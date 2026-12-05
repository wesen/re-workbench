// logger-dump.bin: a format nobody documented, described with ninq/fmt
//
// A data logger's memory dump: a 32-byte header, one 8-byte entry per channel (its scale and where its name and
// unit are), 144 10-byte records, and a block of strings ending with WEND. Every part is documented; the record
// has a sum8 and the header a crc16, so the description can be checked against the bytes instead of believed.
// The tiles below show the header, the channels, the records in physical units with their time, and every problem
// the file has (one record whose sum is wrong, three records flagged faulty).
//
// Read it against the file: hex + tree show the same bytes with each field's span and doc; docs is the grammar's
// own documentation; tools shows how the two checksums were found (explore.checksum).
import { ui } from 'ninq/ui'
import { struct, array, at, magic, u8, i8, u16, u32, bytes, computed, decode, src, crc16, sum8, explore } from 'ninq/fmt'

const PATH = ui.fixture('formats/logger-dump.bin')

// --- the header ------------------------------------------------------------------------------------------------
const Header = struct('LoggerDumpHeader', {
  magic: magic('WXL7').doc('The file type: the four bytes WXL7 open every dump. WXL7 is also the only name in the file.'),
  version: u16.doc('The format version. 3 here; no other version was seen, so whether a reader must reject 2 or 4 is unknown.'),
  headerSize: u16.doc('How long the header is, and so where the channel table starts: 0x20 = 32.'),
  station: u32.doc('40417: a number nothing else in the file refers to. The best reading is the station (or the logger\'s serial); the file never says which.'),
  start: u32.unix().doc('Unix seconds of the first record: 1782000000 = 2026-06-21T00:00:00Z. Records hold no time of their own.'),
  interval: u16.units('s').doc('Seconds between records: 600 = 10 min. A record\'s time = start + n × interval.'),
  channelCount: u8.doc('How many channels there are: 4. It is also how many 8-byte entries the channel table has and how many names and units the string block holds.'),
  recordFormat: u8.doc('1. Nothing in the file varies it and nothing explains it; most likely the layout version of one record.'),
  recordCount: u32.doc('How many records follow the channel table: 144 = 24 h at 10 min. The footer repeats it.'),
  stringsOffset: u32.hex().doc('Where the channel names and units are, from the start of the file: 0x5e0.'),
  reserved: u16.hex().doc('0. The same in every dump seen; reserved.'),
  crc: u16.hex().check(crc16()).doc('crc16/ccitt-false (polynomial 0x1021, init 0xffff, no final xor) of the 30 bytes before it, 0x00–0x1d, stored little-endian.'),
}).endian('le').doc({
  summary: 'A 32-byte header: the file type, the version of the format, which station and when the log starts, how often and how many records, and where the strings are. It ends with a crc16 over itself.',
  spec: 'the bytes at 0x00–0x1f of ui/fixtures/formats/logger-dump.bin',
})

// --- the strings the channel table points at ---------------------------------------------------------------------
// The block is not self-describing: the channel entries carry offsets into it, so the block is one run of bytes here
// and the entries say what each part means.
const Strings = struct('ChannelStrings', {
  text: bytes(75).doc('The names first (offsets 0–59: "Air temperature", "Relative humidity", "Pressure (QFE)", "Wind speed", each NUL-terminated), then their units (60–74: "degC", "%", "hPa", "m/s"). Which offset belongs to which channel is in the channel table.'),
}).doc('The channel names and units, 75 bytes of NUL-terminated text, read through the offsets in the channel table.')

// a C string inside the string block
const strAt = (block, off) => {
  let s = ''
  for (let i = off; i < block.length && block[i] !== 0; i++) s += String.fromCharCode(block[i])
  return s
}

// --- the channel table -------------------------------------------------------------------------------------------
const Channel = struct('ChannelEntry', {
  number: u8.doc('The channel: 1..4, in the order the four values of a record are stored.'),
  slot: u8.doc('The value of a record this entry describes. The same as number in every entry of this file.'),
  exponent: i8.doc('Power of ten for the raw value: -1 = tenths (raw × 0.1), 0 = the raw value as it is. 0xff is stored, which as a signed byte is -1.'),
  reserved: u8.doc('0 in every entry: the exponent is one signed byte, so this byte only pads it.'),
  nameOffset: u16.doc('Where the name is, counted from the start of the string block (header.stringsOffset).'),
  unitOffset: u16.doc('Where the unit is, counted from the same start.'),
  name: computed(r => strAt(r.$root.strings.text, r.nameOffset)),
  unit: computed(r => strAt(r.$root.strings.text, r.unitOffset)),
  scale: computed(r => Math.pow(10, r.exponent)),
}).endian('le').doc({
  summary: 'One 8-byte entry per channel: which channel and which value of a record, the power of ten its raw value is scaled by, and where its name and unit are in the string block.',
  see: ['ChannelStrings', 'LoggerDumpRecord'],
})

// --- one record --------------------------------------------------------------------------------------------------
const Record = struct('LoggerDumpRecord', {
  flags: u8.hex().valid(v => v === 0, 'the record is marked faulty: its readings must not be believed').doc('0x00 = an ordinary record. 0x02 = the record is marked faulty (records 40, 41, 42); no other bit is ever set. There is no other status field in a record.'),
  faulty: computed(r => (r.flags & 0x02) !== 0).doc('Is the 0x02 bit of flags set?'),
  temperature: u16.scale(0.1).units('°C').doc('Air temperature, in tenths of a degree: 0x00d1 = 209 = 20.9 °C. Channel 1.'),
  humidity: u16.units('%').doc('Relative humidity in whole per cent: 0x0033 = 51 = 51 %. Channel 2. 0x7fff (32767) is not a reading: it is what the sensor wrote when it had none, and the three faulty records hold it.'),
  pressure: u16.scale(0.1).units('hPa').doc('Pressure (QFE) in tenths of a hPa: 0x2784 = 10116 = 1011.6 hPa. Channel 3.'),
  wind: u16.scale(0.1).units('m/s').doc('Wind speed in tenths of a m/s: 0x0031 = 49 = 4.9 m/s. Channel 4.'),
  sum: u8.hex().check(sum8()).doc('sum8 of the nine bytes before it (flags and the four values), added up mod 256. Records whose sum is wrong are reported by .issues(), not thrown.'),
  index: computed(r => r.$index).doc('The record number, counted from 0. The file stores no number: it is the position after the channel table.'),
  time: computed(r => new Date(r.$root.header.start.getTime() + r.$index * r.$root.header.interval * 1000)).doc('When the record was written: header.start + index × header.interval. The file stores no time in a record.'),
}).endian('le').doc({
  summary: 'One 10-byte record: a flag byte, the four channel values as little-endian u16 (scaled as the channel table says), and a sum8 of the nine bytes before it.',
  details: 'The four values come in the order of the channel table: temperature, humidity, pressure, wind speed. Values are kept as integers and are multiplied by the channel\'s 10^exponent, so temperature 0x00d1 is 20.9 °C.',
  see: ['ChannelEntry'],
})

// --- the end of the file ------------------------------------------------------------------------------------------
const Footer = struct('LoggerDumpFooter', {
  magic: magic('WEND').doc('The end marker: a dump ends with WEND, right after the last name and unit.'),
  recordCount: u32.doc('How many records the file holds, again (144): a reader that trusts the header can check it, and a reader that starts from the end can find the count without the header.'),
}).endian('le').doc('The four bytes WEND and the record count once more, at the very end of the file.')

// --- the whole file ----------------------------------------------------------------------------------------------
const Dump = struct('LoggerDump', {
  header: Header.doc('The 32-byte header, at offset 0.'),
  strings: at(r => r.header.stringsOffset, Strings).doc('The names and units, before the channel table in the reading order because the entries point into it; at 0x5e0 in the file.'),
  channels: at(r => r.header.headerSize, array(Channel).count(r => r.header.channelCount)).doc('The channel table: channelCount × 8 bytes, right after the header (0x20).'),
  records: at(r => r.header.headerSize + r.header.channelCount * 8, array(Record).count(r => r.header.recordCount)).doc('The records: recordCount × 10 bytes, right after the channel table (0x40).'),
  footer: at(r => r.header.stringsOffset + 75, Footer).doc('WEND and the record count again, at the end (0x62b).'),
}).doc({
  summary: 'A logger dump: a 32-byte header, a table of 8-byte channel entries, a run of 10-byte records, a block of channel names and units, and WEND with the record count at the end.',
  details: 'Every integer is little-endian. The header carries a crc16 of itself and every record a sum8 of its own bytes; both are checked when the file is decoded, so a dump that was damaged on the way out says so.',
  spec: 'ui/fixtures/formats/logger-dump.bin (1587 bytes)',
  see: ['LoggerDumpHeader', 'ChannelEntry', 'LoggerDumpRecord'],
})

const dump = () => decode(src.file(PATH), Dump)
const rawBytes = () => src.file(PATH).data()
const iso = t => new Date(t).toISOString().replace('.000Z', 'Z')
const hex2 = v => '0x' + v.toString(16).padStart(2, '0')

// the record numbers the decoder complained about, by kind of complaint
const questioned = kind => dump().issues().filter(i => i.kind === kind).map(i => Number((i.path.match(/records\[(\d+)\]/) || [])[1])).filter(n => !Number.isNaN(n))

export default ui.bench('logger-dump.bin: a format nobody documented', {
  summary: s => {
    const d = dump().run()
    const h = d.header
    const ch = d.channels.map(c => `${c.number}. ${c.name} (${c.unit}, ×${c.scale})`).join('; ')
    const faulty = d.records.filter(r => r.faulty).map(r => `${r.index} (${iso(r.time)})`).join(', ')
    const bad = dump().issues().filter(i => i.kind === 'check')
    const skip = new Set([...questioned('valid'), ...questioned('check')])
    const good = d.records.filter(r => !skip.has(r.index))
    const hi = good.reduce((a, r) => (r.temperature > a.temperature ? r : a))
    const lo = good.reduce((a, r) => (r.temperature < a.temperature ? r : a))
    return ui.note([
      `**The file** is a \`${h.magic}\` dump of ${h.recordCount} records, format version ${h.version}, ${d.channels.length} channels.`,
      '',
      `- **Station:** \`${h.magic}\` — the only name in the file. The u32 at 0x08 is ${h.station}; nothing in the file says whether that is the station's number or a serial.`,
      `- **Start:** ${iso(h.start)} (Unix ${Math.round(h.start.getTime() / 1000)}), and then every ${h.interval} s, so the last record is ${iso(d.records[d.records.length - 1].time)} — one day.`,
      `- **Records:** ${h.recordCount} × 10 bytes at 0x40; a record stores no time and no number (index × interval).`,
      `- **Channels:** ${ch}.`,
      `- **Checksums:** the header ends with crc16/ccitt-false of its first 30 bytes (0x1e), every record with sum8 of its first nine bytes (0x09).`,
      `- **Marked faulty:** ${faulty} — the 0x02 bit of the record's flag byte, and the humidity in those three is 0x7fff, \"no reading\".`,
      `- **Failing their checksum:** ${bad.length ? bad.map(i => i.path.replace('LoggerDump.records', 'record')).join(', ') + ' — stored ' + hex2(bad[0].said) + ', its bytes add up to ' + hex2(bad[0].computed) : 'none'}.`,
      `- **Air temperature:** highest ${hi.temperature.toFixed(1)} °C at ${iso(hi.time)} (record ${hi.index}), lowest ${lo.temperature.toFixed(1)} °C at ${iso(lo.time)} (record ${lo.index}), leaving out the faulty and the damaged record.`,
    ].join('\n'), { title: 'What this file says' })
  },
  hex: s => dump().as(ui.hex({ title: 'The bytes, each field coloured', follow: 'tree', doc: 'Hover a byte for its field, its value and its doc; click a field in the tree to see it here.' })),
  tree: s => dump().as(ui.tree({ title: 'The structure', open: 2, doc: 'Header, channel table, records, string block, footer — as the grammar reads them.' })),
  header: s => ui.table({ title: 'The header: 32 bytes', doc: 'Every field of the header: offset, size, type, value and the doc the grammar gives it.' }).of(
    dump().leaves().filter(l => l.path.startsWith('LoggerDump.header.')).map(l => ({ at: '0x' + l.start.toString(16).padStart(2, '0'), size: l.end - l.start, type: l.kind, field: l.name, value: l.value instanceof Date ? iso(l.value) : l.show === 'hex' && typeof l.value === 'number' ? '0x' + l.value.toString(16) : String(l.value), doc: l.doc, issue: l.issue || '' }))
  ),
  layout: s => ui.table({ title: 'The parts of the file', doc: 'What sits where, read off the grammar\'s own tree: the header, the channel table, the records, the strings, the end marker. Nothing in a record separates one from the next but their sizes.' }).of(
    dump().tree().children.slice().sort((a, b) => a.start - b.start).map(c => ({ at: '0x' + c.start.toString(16).padStart(4, '0'), size: c.end - c.start, part: c.name, what: c.kind, doc: c.doc }))
  ),
  recordLayout: s => ui.table({ title: 'One record: 10 bytes', doc: 'The fields of one record (record 0), from the grammar\'s leaves: offset within the record, size, type, value and doc. A record holds no time and no number: its position after the channel table gives both.' }).of(
    dump().leaves().filter(l => l.path.startsWith('LoggerDump.records[0].')).map(l => ({ at: '+' + (l.start - 0x40), size: l.end - l.start, type: l.kind, field: l.name, value: l.value instanceof Date ? iso(l.value) : typeof l.value === 'number' && !Number.isInteger(l.value) ? l.value.toFixed(1) : String(l.value), doc: l.doc }))
  ),
  channels: s => ui.table({ title: 'The channels', doc: 'From the 8-byte entries at 0x20 plus the string block at 0x5e0: the value\'s slot in a record, its scale, its name and its unit.' }).of(
    dump().run().channels.map(c => ({ number: c.number, slot: c.slot, exponent: c.exponent, scale: c.scale, name: c.name, unit: c.unit, nameAt: '0x' + (0x5e0 + c.nameOffset).toString(16), unitAt: '0x' + (0x5e0 + c.unitOffset).toString(16) }))
  ),
  records: s => ui.table({ title: 'The records, in physical units, with their time', doc: 'Every record with the units the channel table gives it. flags is the fault mark; sum is the sum8 the record stores. Records whose sum8 does not match are in the problems tile.' }).of(
    dump().run().records.map(r => ({ n: r.index, time: iso(r.time), 'temperature °C': Number(r.temperature.toFixed(1)), 'humidity %': r.humidity === 0x7fff ? '0x7fff (no reading)' : r.humidity, 'pressure hPa': Number(r.pressure.toFixed(1)), 'wind m/s': Number(r.wind.toFixed(1)), flags: hex2(r.flags), faulty: r.faulty ? 'faulty' : '', sum: hex2(r.sum) }))
  ),
  problems: s => ui.table({ title: 'The problems in the file', doc: 'What decoding reported: a record marked faulty (valid), or a checksum that does not cover the bytes (check). Nothing is thrown: the file is reported, not rejected.' }).of(
    dump().issues().map(i => ({ at: '0x' + (i.start || 0).toString(16), path: i.path, what: i.kind, said: i.said !== undefined ? hex2(i.said) : '', computed: i.computed !== undefined ? hex2(i.computed) : '', message: i.message }))
  ),
  sums: s => {
    const d = dump().run()
    const raw = rawBytes()
    const base = d.header.headerSize + d.header.channelCount * 8
    const rows = d.records.map(r => {
      const b = raw.subarray(base + r.index * 10, base + r.index * 10 + 10)
      const sum = sum8().compute(b.subarray(0, 9))
      return { n: r.index, time: iso(r.time), stored: hex2(r.sum), computed: hex2(sum), ok: sum === r.sum }
    })
    return ui.table({ title: 'Every record\'s sum8, stored and computed', doc: 'sum8 of the nine bytes before the sum. Only the records listed here as ok === false disagree.' }).of(rows.filter(r => !r.ok).concat([{ n: '', time: '', stored: `${rows.filter(r => r.ok).length} of ${rows.length} records agree`, computed: '', ok: '' }]))
  },
  headerCrc: s => {
    const raw = rawBytes()
    const said = raw[0x1e] | (raw[0x1f] << 8)
    const computed = crc16().compute(raw.subarray(0, 0x1e))
    return ui.table({ title: 'The header\'s crc16', doc: 'crc16/ccitt-false over 0x00–0x1d, compared with the u16 stored at 0x1e.' }).of([{ at: '0x1e', said: '0x' + said.toString(16), computed: '0x' + computed.toString(16), ok: said === computed }])
  },
  damaged: s => {
    const d = dump().run()
    const raw = rawBytes()
    const base = d.header.headerSize + d.header.channelCount * 8
    const bytesOf = n => Array.from(raw.subarray(base + n * 10, base + n * 10 + 10)).map(b => b.toString(16).padStart(2, '0')).join(' ')
    const ok = new Set(dump().issues().filter(i => i.kind === 'check').map(i => Number((i.path.match(/records\[(\d+)\]/) || [])[1])))
    return ui.table({ title: 'The record whose sum8 is wrong, and its neighbours', doc: 'sum8 of record 97 is 0xed but its nine bytes add up to 0xe9: one byte is 4 (one bit, 0x04) lower than what was summed. Records 96 and 99 both store 0x2784 as the pressure (1011.6 hPa); with 0x2780 record 97 reads 1011.2 hPa. So the damaged byte is most likely the pressure low byte 0x80, which was 0x84.' }).of(
      [95, 96, 97, 98, 99].map(n => {
        const r = d.records[n]
        return { n, time: iso(r.time), bytes: bytesOf(n), 'temperature °C': Number(r.temperature.toFixed(1)), 'humidity %': r.humidity, 'pressure raw': '0x' + ((raw[base + n * 10 + 5] | (raw[base + n * 10 + 6] << 8))).toString(16), 'pressure hPa': Number(r.pressure.toFixed(1)), 'wind m/s': Number(r.wind.toFixed(1)), 'sum ok': ok.has(n) ? 'NO' : 'yes' }
      }))
  },
  faults: s => ui.table({ title: 'The records marked faulty', doc: 'The 0x02 bit of a record\'s first byte: the logger wrote the record but says it should not be believed. Their sums are correct — the flag, not damage, is what marks them.' }).of(
    dump().run().records.filter(r => r.faulty).map(r => ({ n: r.index, time: iso(r.time), flags: hex2(r.flags), 'the record says': `temp ${r.temperature.toFixed(1)} °C, humidity ${r.humidity === 0x7fff ? '0x7fff (no reading)' : r.humidity + ' %'}, pressure ${r.pressure.toFixed(1)} hPa, wind ${r.wind.toFixed(1)} m/s` }))
  ),
  extrema: s => {
    const d = dump().run()
    const skip = new Set([...questioned('valid'), ...questioned('check')])
    const good = d.records.filter(r => !skip.has(r.index))
    const hi = good.reduce((a, r) => (r.temperature > a.temperature ? r : a))
    const lo = good.reduce((a, r) => (r.temperature < a.temperature ? r : a))
    return ui.table({ title: 'The air temperature: highest and lowest', doc: 'From the records that are neither marked faulty nor failing their sum8 (see the problems tile).' }).of([
      { what: 'highest', 'temperature °C': Number(hi.temperature.toFixed(1)), time: iso(hi.time), n: hi.index },
      { what: 'lowest', 'temperature °C': Number(lo.temperature.toFixed(1)), time: iso(lo.time), n: lo.index },
    ])
  },
  tools: s => {
    const raw = rawBytes()
    const base = 0x40
    const recs = Array.from({ length: 144 }, (_, i) => raw.subarray(base + i * 10, base + i * 10 + 10))
    const good = []
    for (const b of recs) if (sum8().compute(b.subarray(0, 9)) === b[9]) good.push(b)
    return ui.table({ title: 'How the checksums were found (explore.checksum)', doc: 'explore.checksum asks which known algorithm over which bytes gives the value stored at an offset, in every sample given. It was run on the 143 records whose sums agree and on the header.' }).of([
      ...explore.checksum(good, { at: -1, size: 1 }).run().map(h => ({ 'stored in': 'a record\'s last byte', found: `${h.algo} over bytes ${h.from}…the checksum`, samples: h.samples })),
      ...explore.checksum([raw.subarray(0, 0x20)], { at: 0x1e, size: 2 }).run().map(h => ({ 'stored in': 'the header at 0x1e', found: `${h.algo} over 0x${h.from.toString(16)}…0x${Number(h.to).toString(16)} (${h.endian})`, samples: h.samples })),
    ])
  },
  docs: ui.docs({ title: 'Documentation', doc: 'The grammar\'s own docs: every part, its summary and what it refers to.' }).of(Dump),
  deps: ui.graph({ title: 'What refers to what' }).of(Dump),
}).state({
  layout: {
    split: 'row', sizes: [38, 40, 22],
    children: [
      { split: 'col', sizes: [56, 44], children: [{ tabs: ['summary', 'hex'], active: 'summary' }, { tabs: ['records', 'problems', 'faults', 'damaged', 'extrema'], active: 'records' }] },
      { tabs: ['tree', 'channels', 'header', 'layout', 'recordLayout'], active: 'tree' },
      { tabs: ['docs', 'tools', 'sums', 'headerCrc', 'deps'], active: 'docs' },
    ],
  },
})
