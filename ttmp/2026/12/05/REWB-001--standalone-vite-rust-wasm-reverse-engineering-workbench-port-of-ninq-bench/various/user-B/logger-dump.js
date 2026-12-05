// An undocumented data logger's memory dump, described with the workbench's own tools.
//
// Everything below comes from the file itself:
//   * explore().strings()      found "WXL7" and the trailer strings (channel names, units, "WEND");
//   * explore().strides()      found the 10-byte record stride;
//   * explore.checksum()       found the header's CRC-16/CCITT-FALSE (at 0x1e, over bytes 0x00..0x1d);
//   * the grammar's .check()   found the record checksum (sum8 over the first 8 bytes, stored in byte 9)
//                              and reports the one record whose sum does not match.
// The grammar decodes the header, the channel table (names and units are read from the trailer through the
// offsets in each descriptor), the records and the trailer.
import { ui } from 'ninq/ui'
import { src, struct, array, at, magic, u8, u16, u32, i8, cstr, sum8, crc16, decode } from 'ninq/fmt'

const file = src.file(ui.fixture('formats/logger-dump.bin'))
const data = file.data()

// --- the grammar ----------------------------------------------------------------------------------------------------
const Header = struct('WxlHeader', {
  magic: magic('WXL7').doc('File signature: the four bytes "WXL7".'),
  version: u16.le.doc('Format version; 3 in this file.'),
  headerSize: u16.le.doc('Size of this header in bytes; 32. The channel table follows it.'),
  station: u32.le.doc('Station / logger serial number; 40417 here.'),
  start: u32.le.unix().doc('Time of record 0 as Unix seconds (UTC); 2026-06-21T00:00:00Z.'),
  interval: u16.le.units('s').doc('Seconds between records; 600 (10 minutes).'),
  channelCount: u8.doc('Number of 8-byte channel descriptors that follow the header; 4.'),
  flags: u8.doc('Format flags; bit 0 is set here (1). The meaning is not documented in the file.'),
  recordCount: u32.le.doc('Number of 10-byte records; 144.'),
  trailerAt: u32.le.doc('Offset of the trailer (names, units, end marker); 1504 = 0x5e0.'),
  reserved: u16.le.doc('Reserved; 0.'),
  checksum: u16.le.check(crc16().over('magic', 'version', 'headerSize', 'station', 'start', 'interval', 'channelCount', 'flags', 'recordCount', 'trailerAt', 'reserved')).doc('CRC-16/CCITT-FALSE over the first 30 bytes of the header, stored little-endian.'),
}).doc('The 32-byte header.')

const Channel = struct('WxlChannel', {
  id: u8.doc('1-based channel number; 1..4.'),
  kind: u8.doc('Sensor type code; equals id in this file.'),
  exponent: i8.doc('Signed scale exponent: 0xff (-1) or 0x00 (0). Inferred; see the report.'),
  reserved: u8.doc('Reserved; 0.'),
  nameAt: u16.le.doc('Offset of the NUL-terminated channel name from the start of the trailer.'),
  unitAt: u16.le.doc('Offset of the NUL-terminated unit from the start of the trailer.'),
  name: at(r => r.$root.header.trailerAt + r.nameAt, cstr()).doc('The channel name, read from the trailer at nameAt.'),
  unit: at(r => r.$root.header.trailerAt + r.unitAt, cstr()).doc('The unit, read from the trailer at unitAt.'),
}).doc('An 8-byte channel descriptor (the name and unit live in the trailer; the descriptor holds their offsets).')

const Record = struct('WxlRecord', {
  temperature: u16.be.scale(0.1).units('°C').doc('Air temperature: raw value is tenths of a °C. A failed sensor sets the high byte to a fault code (0x02 in this file).'),
  humidity: u16.be.scale(1).units('%').doc('Relative humidity in whole percent. A failed reading is 0x00ff (255).'),
  pressure: u16.be.map(v => 1000 + v * 0.1, v => Math.round((v - 1000) * 10)).units('hPa').doc('QFE pressure: raw value is tenths of a hPa above 1000 hPa. A failed sensor sets the high byte to a fault code (0x7f in this file).'),
  wind: u16.be.scale(0.001).units('m/s').doc('Wind speed: raw value is thousandths of a m/s.'),
  status: u8.doc('Status/quality byte; 0 in every record of this file (so it does not mark the faulty records).'),
  checksum: u8.check(sum8().over('temperature', 'humidity', 'pressure', 'wind')).doc('sum8 of the first 8 bytes of the record, stored in the last byte.'),
}).doc('A 10-byte record: four 16-bit big-endian samples, a zero status byte and a sum8 checksum.')

const Trailer = struct('WxlTrailer', {
  names: array(cstr()).count(r => r.$root.header.channelCount).doc('NUL-terminated channel names, in channel order.'),
  units: array(cstr()).count(r => r.$root.header.channelCount).doc('NUL-terminated units, in channel order.'),
  end: magic('WEND').doc('End marker of the trailer.'),
  recordCount: u32.le.doc('The record count again (144), as a footer.'),
}).doc('Trailer at header.trailerAt: names, units, WEND, record count.')

const Dump = struct('WxlLoggerDump', {
  header: Header.doc('The 32-byte header.'),
  channels: array(Channel).count(r => r.header.channelCount).doc('The channel table: one 8-byte descriptor per channel.'),
  records: array(Record).count(r => r.header.recordCount).doc('The records, back to back.'),
  trailer: at(r => r.header.trailerAt, Trailer).doc('The trailer; header.trailerAt points at it.'),
}).doc({
  summary: 'An undocumented data-logger memory dump.',
  details: 'Magic "WXL7"; a 32-byte little-endian header with a CRC-16/CCITT-FALSE; an 8-byte descriptor per channel whose name/unit offsets point into the trailer; 10-byte records (four 16-bit big-endian samples, a status byte, a sum8 byte); and a trailer with the names, units, "WEND" and the record count.',
  see: ['various/user-B/report.md (layout, answers, friction log)'],
})

// --- decoded values ------------------------------------------------------------------------------------------------
const dump = decode(file, Dump)
const h = dump.header.run()
const channels = dump.channels.run()
const records = dump.records.run()
const trailer = dump.trailer.run()
const issues = dump.issues()

const round = (x, n = 1) => Math.round(x * 10 ** n) / 10 ** n
const iso = s => new Date(s).toISOString()
const t0 = new Date(h.start).getTime()
const timeOf = i => iso(t0 + i * h.interval * 1000)
const rawAt = i => data.subarray(0x40 + i * 10, 0x40 + (i + 1) * 10)
const word = (b, k) => (b[k] << 8) | b[k + 1]
const hex2 = x => '0x' + x.toString(16).padStart(2, '0')
const hex4 = x => '0x' + x.toString(16).padStart(4, '0')

// A reading is marked faulty by a sentinel/fault code in the sample, not by the record's status byte.
const isFaulty = r => r.temperature > 40 || r.humidity > 100 || r.pressure > 1100

const rows = records.map((r, i) => {
  const raw = rawAt(i)
  const sum = sum8().compute(raw.subarray(0, 8))
  return {
    index: i,
    time: timeOf(i),
    temperature: round(r.temperature),
    humidity: r.humidity,
    pressure: round(r.pressure),
    wind: round(r.wind, 3),
    status: hex2(r.status),
    fault: isFaulty(r) ? 'yes' : '',
    sum: hex2(raw[9]),
    sum8: hex2(sum),
    checksumOk: sum === raw[9] ? 'ok' : 'BAD',
  }
})

const faultRows = records.map((r, i) => ({ r, i })).filter(x => isFaulty(x.r)).map(({ r, i }) => {
  const raw = rawAt(i)
  return {
    index: i,
    time: timeOf(i),
    temperatureWord: hex4(word(raw, 0)),
    humidityWord: hex4(word(raw, 2)),
    pressureWord: hex4(word(raw, 4)),
    windWord: hex4(word(raw, 6)),
    readsAs: `temp ${round(r.temperature)} °C, humidity ${r.humidity} %, pressure ${round(r.pressure)} hPa, wind ${round(r.wind, 3)} m/s`,
    remark: 'high byte 0x02 (temperature) / 0x7f (pressure) and 0x00ff humidity: fault codes, not readings; sum8 still ok',
  }
})

const headerRows = [
  { offset: '0x00', size: 4, field: 'magic', type: 'char[4]', value: h.magic, meaning: 'file signature "WXL7"' },
  { offset: '0x04', size: 2, field: 'version', type: 'u16 le', value: h.version, meaning: 'format version (3)' },
  { offset: '0x06', size: 2, field: 'headerSize', type: 'u16 le', value: h.headerSize, meaning: 'header length, 32; the channel table follows' },
  { offset: '0x08', size: 4, field: 'station', type: 'u32 le', value: h.station, meaning: 'station / logger serial number' },
  { offset: '0x0c', size: 4, field: 'start', type: 'u32 le unix', value: iso(h.start), meaning: 'time of record 0 (UTC)' },
  { offset: '0x10', size: 2, field: 'interval', type: 'u16 le', value: `${h.interval} s`, meaning: 'time between records' },
  { offset: '0x12', size: 1, field: 'channelCount', type: 'u8', value: h.channelCount, meaning: 'number of 8-byte channel descriptors' },
  { offset: '0x13', size: 1, field: 'flags', type: 'u8', value: h.flags, meaning: 'flags; bit 0 set, meaning not documented' },
  { offset: '0x14', size: 4, field: 'recordCount', type: 'u32 le', value: h.recordCount, meaning: 'number of 10-byte records' },
  { offset: '0x18', size: 4, field: 'trailerAt', type: 'u32 le', value: `${h.trailerAt} (0x${h.trailerAt.toString(16)})`, meaning: 'offset of the trailer' },
  { offset: '0x1c', size: 2, field: 'reserved', type: 'u16 le', value: h.reserved, meaning: 'reserved, 0' },
  { offset: '0x1e', size: 2, field: 'checksum', type: 'u16 le', value: hex4(h.checksum), meaning: 'CRC-16/CCITT-FALSE over 0x00..0x1d' },
]

const scaleOf = { 1: 'raw × 0.1 °C', 2: 'raw × 1 %', 3: '1000 + raw × 0.1 hPa', 4: 'raw × 0.001 m/s' }
const channelRows = channels.map(c => ({
  id: c.id,
  name: c.name,
  unit: c.unit,
  scale: scaleOf[c.id] || '?',
  kind: c.kind,
  exponent: c.exponent,
  nameAt: `${c.nameAt} (0x${c.nameAt.toString(16)})`,
  unitAt: `${c.unitAt} (0x${c.unitAt.toString(16)})`,
}))

const headerStored = (data[0x1e] | (data[0x1f] << 8))
const headerComputed = crc16().compute(data.subarray(0, 30))
const bad = rows.filter(r => r.checksumOk === 'BAD')
const checks = [
  { what: 'header', algorithm: 'crc16/ccitt-false', over: 'bytes 0x00..0x1d (30 bytes)', stored: hex4(headerStored), computed: hex4(headerComputed), result: headerStored === headerComputed ? 'ok' : 'BAD' },
  { what: `${records.length} records`, algorithm: 'sum8', over: 'first 8 bytes of each record', stored: 'one byte at record offset 9', computed: 'recomputed per record', result: `${records.length - bad.length}/${records.length} ok; bad: ${bad.map(r => r.index).join(', ') || 'none'}` },
  { what: 'record 97', algorithm: 'sum8', over: 'its first 8 bytes', stored: bad[0] ? bad[0].sum : '', computed: bad[0] ? bad[0].sum8 : '', result: 'differs by 0x04: one bit wrong' },
]

const valid = records.map((r, i) => ({ r, i })).filter(x => !isFaulty(x.r) && rows[x.i].checksumOk === 'ok')
const hottest = valid.reduce((a, x) => x.r.temperature > a.r.temperature ? x : a)
const coldest = valid.reduce((a, x) => x.r.temperature < a.r.temperature ? x : a)
const extrema = [
  { which: 'highest air temperature', value: `${round(hottest.r.temperature)} °C`, record: hottest.i, time: timeOf(hottest.i) },
  { which: 'lowest air temperature', value: `${round(coldest.r.temperature)} °C`, record: coldest.i, time: timeOf(coldest.i) },
]

const trailerRows = [
  { field: 'names', value: trailer.names.join(' | ') },
  { field: 'units', value: trailer.units.join(' | ') },
  { field: 'end marker', value: trailer.end },
  { field: 'record count', value: trailer.recordCount },
]

const problemRows = issues.map(x => ({ path: x.path, kind: x.kind, at: `0x${x.start.toString(16)}`, said: hex2(x.said), computed: hex2(x.computed), message: x.message }))

export default ui.bench('An undocumented logger dump (user-B)', {
  header: ui.table({ title: 'Header: every field' }).of(headerRows),
  channels: ui.table({ title: 'Channels: name, unit, scale' }).of(channelRows),
  records: ui.table({ title: 'Records (physical units, UTC)' }).of(rows),
  faulty: ui.table({ title: 'Records marked faulty (raw words)' }).of(faultRows),
  problems: ui.table({ title: 'Problems found by the grammar checks' }).of(problemRows),
  checks: ui.table({ title: 'Checksums' }).of(checks),
  extrema: ui.table({ title: 'Air temperature extremes' }).of(extrema),
  trailer: ui.table({ title: 'Trailer' }).of(trailerRows),
  hex: dump.as(ui.hex({ title: 'logger-dump.bin', size: 4096 })),
  grammar: ui.docs({ title: 'The grammar, part by part' }).of(Dump),
})
