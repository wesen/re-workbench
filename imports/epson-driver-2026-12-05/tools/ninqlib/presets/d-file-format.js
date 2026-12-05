// A file format, from both sides
// demo:dwx reads drawings: a 16-byte header, a table of (offset, size) entries, 24-byte records. The structs are
// declared from the reader's code, then used to decode sample files; the hex view colors each field. The check
// table says which files the reader would reject, and why, by replaying its checks in JavaScript.
import { ui } from 'ninq/ui'

const reader = bin('demo:dwx')
reader.types.declare(`
  struct DwxHeader { char magic[4]; unsigned short version; unsigned short count; unsigned int header_size; unsigned int table; };
  struct DwxEntry { unsigned int offset; unsigned int size; };
  struct DwxRecord { unsigned short kind; unsigned short flags; unsigned int id; char name[16]; };
`)
const FILES = ['pump-housing.dwx', 'bracket.dwx', 'gear-v2.dwx', 'panel-v2.dwx', 'legacy-flags.dwx', 'broken.dwx']
const file = param.choice('file', FILES, { value: 'gear-v2.dwx' })
const KINDS = ['point', 'line', 'arc', 'text', 'group']

function parse(name) {
  const bytes = files.bytes(ui.fixture('dwx/' + name))
  const header = decode('DwxHeader', bytes).run()
  const h = Object.fromEntries(header.map(f => [f.name, f.value]))
  const fields = header.map(f => ({ ...f, name: 'header.' + f.name }))
  const records = []
  const table = h.count ? decode('DwxEntry', bytes, { at: h.table, count: h.count }).run() : []
  for (const e of table) {
    const entry = Object.fromEntries(e.fields.map(f => [f.name, f.value]))
    fields.push(...e.fields.map(f => ({ ...f, name: `entry[${e.index}].${f.name}` })))
    const rec = decode('DwxRecord', bytes, { at: entry.offset }).run()
    fields.push(...rec.map(f => ({ ...f, name: `record[${e.index}].${f.name}` })))
    const r = Object.fromEntries(rec.map(f => [f.name, f.value]))
    records.push({ index: e.index, kind: KINDS[r.kind] || '?', flags: '0x' + r.flags.toString(16).padStart(4, '0'), id: '0x' + r.id.toString(16), name: r.name })
  }
  // the reader's checks: ReadHeader (magic, version <= 2), ReadRecord (version < 2 rejects flag 0x8000)
  const checks = {
    file: name, magic: h.magic === 'DWX1', version: h.version <= 2,
    flags: !(h.version < 2 && records.some(r => parseInt(r.flags, 16) & 0x8000)),
  }
  return { bytes, h, fields, records, checks }
}

const all = FILES.map(parse)
const one = all[FILES.indexOf(file.value)]

export default ui.bench('A drawing format: demo:dwx', {
  controls: ui.controls({ title: 'File' }),
  hex: one.bytes.as(ui.hex({ title: file.value, fields: one.fields })),
  records: ui.table({ title: 'Records' }).of(one.records),
  header: ui.json({ title: 'Header' }).of(one.h),
  checks: ui.heat({ title: 'Would the reader accept it?', label: 'file', columns: ['magic', 'version', 'flags'] }).of(all.map(x => x.checks)),
  layout: reader.types.get('DwxRecord').as(ui.struct({ title: 'struct DwxRecord' })),
  code: reader.fn('ReadRecord').il('hlil').as(ui.listing({ title: 'ReadRecord()' })),
  header_code: reader.fn('ReadHeader').il('hlil').as(ui.listing({ title: 'ReadHeader()' })),
}).state({
  layout: {
    split: 'row', sizes: [56, 44],
    children: [
      { split: 'col', sizes: [12, 58, 30], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['hex'], active: 'hex' }, { tabs: ['records', 'header'], active: 'records' }] },
      { split: 'col', sizes: [30, 70], children: [{ tabs: ['checks'], active: 'checks' }, { tabs: ['code', 'header_code', 'layout'], active: 'code' }] },
    ],
  },
})
