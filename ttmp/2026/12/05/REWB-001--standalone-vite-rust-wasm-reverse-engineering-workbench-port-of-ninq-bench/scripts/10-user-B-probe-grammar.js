// user-B probe 5: the grammar, end to end
import { ui } from 'ninq/ui'
import { src, struct, array, at, magic, u8, u16, u32, i8, cstr, sum8, crc16, decode } from 'ninq/fmt'

const file = src.file(ui.fixture('formats/logger-dump.bin'))

const Header = struct('WxlHeader', {
  magic: magic('WXL7').doc('File signature.'),
  version: u16.le.doc('Format version (3).'),
  headerSize: u16.le.doc('Header size, 32 bytes.'),
  station: u32.le.doc('Station / logger serial number.'),
  start: u32.le.unix().doc('Time of the first record, Unix seconds (UTC).'),
  interval: u16.le.units('s').doc('Seconds between records.'),
  channelCount: u8.doc('Number of channel descriptors.'),
  flags: u8.doc('Flags; 1 in this file.'),
  recordCount: u32.le.doc('Number of 10-byte records.'),
  trailerAt: u32.le.doc('Offset of the trailer.'),
  reserved: u16.le.doc('Reserved, 0.'),
  checksum: u16.le.check(crc16().over('magic', 'version', 'headerSize', 'station', 'start', 'interval', 'channelCount', 'flags', 'recordCount', 'trailerAt', 'reserved')).doc('CRC-16/CCITT-FALSE over the first 30 bytes, little-endian.'),
}).doc('The 32-byte header.')

const Channel = struct('WxlChannel', {
  id: u8.doc('1-based channel number.'),
  kind: u8.doc('Sensor type; equals id here.'),
  exponent: i8.doc('Scale exponent: -1 (0xff) or 0 (0x00); inferred.'),
  reserved: u8.doc('0.'),
  nameAt: u16.le.doc('Name offset from the trailer start.'),
  unitAt: u16.le.doc('Unit offset from the trailer start.'),
  name: at(r => r.$root.header.trailerAt + r.nameAt, cstr()).doc('Name, read from the trailer.'),
  unit: at(r => r.$root.header.trailerAt + r.unitAt, cstr()).doc('Unit, read from the trailer.'),
}).doc('An 8-byte channel descriptor.')

const Record = struct('WxlRecord', {
  temperature: u16.be.scale(0.1).units('°C').doc('Air temperature, raw tenths of °C.'),
  humidity: u16.be.scale(1).units('%').doc('Relative humidity, percent.'),
  pressure: u16.be.map(v => 1000 + v * 0.1, v => Math.round((v - 1000) * 10)).units('hPa').doc('QFE: tenths of a hPa above 1000 hPa.'),
  wind: u16.be.scale(0.001).units('m/s').doc('Wind speed, thousandths of a m/s.'),
  status: u8.doc('0 in every record here.'),
  checksum: u8.check(sum8().over('temperature', 'humidity', 'pressure', 'wind')).doc('sum8 of the first 8 bytes.'),
}).doc('A 10-byte record: four 16-bit big-endian samples, a zero byte, and a sum8 byte.')

const Trailer = struct('WxlTrailer', {
  names: array(cstr()).count(r => r.$root.header.channelCount).doc('Channel names, NUL-terminated.'),
  units: array(cstr()).count(r => r.$root.header.channelCount).doc('Units, NUL-terminated.'),
  end: magic('WEND').doc('End marker.'),
  recordCount: u32.le.doc('The record count again.'),
}).doc('Trailer: names, units, WEND, footer.')

const Dump = struct('WxlLoggerDump', {
  header: Header.doc('The header.'),
  channels: array(Channel).count(r => r.header.channelCount).doc('Channel table.'),
  records: array(Record).count(r => r.header.recordCount).doc('Records.'),
  trailer: at(r => r.header.trailerAt, Trailer).doc('Trailer.'),
}).doc({ summary: 'An undocumented data-logger dump.', details: 'Magic WXL7, a 32-byte header with a CRC-16/CCITT-FALSE, an 8-byte descriptor per channel, 10-byte records and a trailer naming the channels.', see: ['README'] })

export default ui.bench('user-B probe 5', {
  header: decode(file, Dump).header.as(ui.json({ title: 'header' })),
  channels: decode(file, Dump).channels.as(ui.table({ title: 'channels' })),
  recs: decode(file, Dump).records.as(ui.table({ title: 'records' })),
  trailer: decode(file, Dump).trailer.as(ui.json({ title: 'trailer' })),
  issues: ui.table({ title: 'issues' }).of(decode(file, Dump).issues()),
  hex: decode(file, Dump).as(ui.hex({ title: 'hex', size: 4096 })),
})
