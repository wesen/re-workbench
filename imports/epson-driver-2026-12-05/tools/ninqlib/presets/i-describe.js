// Describing a format: drawing files
// A format described with ninq/fmt, from scratch, with a doc on every part: the same grammar decodes the file (each
// field has a span, a value and its doc: hover a byte), draws its structure, writes its documentation and its
// dependency graph. dwx.c reads the same files: the listing shows the function that checks what the grammar checks.
// Choose broken.dwx or legacy-flags.dwx to see issues: they are reported, not thrown.
import { ui } from 'ninq/ui'
import { u16, u32, struct, array, at, magic, str, enumOf, computed, decode, src, param } from 'ninq/fmt'

const file = param.choice('file', ['pump-housing.dwx', 'gear-v2.dwx', 'panel-v2.dwx', 'bracket.dwx', 'legacy-flags.dwx', 'broken.dwx'],
  { doc: 'Which drawing to read (fixtures/dwx).' })

const Record = struct('DwxRecord', {
  kind: enumOf(u16, { point: 0, line: 1, arc: 2, text: 3, group: 4 }).doc({ summary: 'What the record draws.', values: { group: 'a group of other records' } }),
  flags: u16.hex().doc('0x8000 marks a version-2 feature: ReadRecord() rejects it in version 1 files.'),
  v2only: computed(r => (r.flags & 0x8000) !== 0).doc('Is the 0x8000 flag set?'),
  id: u32.hex().doc('A unique id; the demo numbers them from 0x1000.'),
  name: str(16).untilNul().doc((v, r) => `"${v}" (${16 - v.length} bytes of padding)`),
}).endian('le').doc({ summary: 'A drawing record: 24 bytes.', see: ['DwxEntry'] })

const Entry = struct('DwxEntry', {
  offset: u32.hex().doc('Where the record is, from the start of the file.'),
  size: u32.doc('How big the record is; ReadRecordTable() rejects offset + size past the end.').valid((v, r) => v >= 24),
  record: at(r => r.offset, Record).doc('The record this entry points at.'),
}).endian('le').doc('An entry of the record table: where a record is, and how big.')

const Dwx = struct('Dwx', {
  magic: magic('DWX1').doc('The file type; ReadHeader() returns -2 without it.'),
  version: u16.valid(v => v <= 2).doc({ summary: 'The format version: 1 or 2.', details: 'ReadHeader() returns -3 for anything above 2.' }),
  count: u16.doc('How many entries the table has.'),
  headerSize: u32.doc('The size of the header: 0x20 in every file the demo writes.'),
  table: u32.hex().doc('Where the record table starts.'),
  entries: at(r => r.table, array(Entry).count(r => r.count)).doc('The record table: read at the offset the header gives.'),
}).endian('le').doc({ summary: 'A drawing file: a 16-byte header, a table of (offset, size) entries, then 24-byte records.', spec: 'tests/fixtures/ninq/demos/dwx.c', see: ['DwxEntry', 'DwxRecord'] })

const drawing = () => decode(src.file(ui.fixture(`dwx/${file.value}`)), Dwx)
const dwx = bin('demo:dwx')

export default ui.bench('Describing a format: drawings', {
  controls: ui.controls(),
  hex: s => drawing().as(ui.hex({ title: `${file.value}: bytes`, follow: 'tree', doc: 'Each field colored; hover a byte for its field, value and doc.' })),
  tree: s => drawing().as(ui.tree({ title: `${file.value}: structure`, doc: 'Click a field to see its bytes.' })),
  records: s => drawing().entries.select(e => ({ kind: e.record.kind, id: e.record.id, name: e.record.name, flags: e.record.flags, v2only: e.record.v2only }))
    .as(ui.table({ title: 'Records' })),
  issues: s => drawing().issues().length ? ui.table({ title: 'Issues' }).of(drawing().issues().map(i => ({ at: i.path, what: i.kind, message: i.message }))) : ui.note('No issues: every check passed.', { title: 'Issues' }),
  docs: ui.docs({ title: 'Documentation' }).of(Dwx),
  deps: ui.graph({ title: 'What reads what' }).of(Dwx),
  code: dwx.fn('ReadRecord').il('hlil').as(ui.listing({ title: 'dwx.c: ReadRecord()', doc: 'The C function that reads one record: compare its checks with the grammar.' })),
}).state({
  layout: {
    split: 'row', sizes: [44, 28, 28],
    children: [
      { split: 'col', sizes: [11, 51, 40], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['hex'], active: 'hex' }, { tabs: ['records', 'issues'], active: 'records' }] },
      { tabs: ['tree', 'deps'], active: 'tree' },
      { tabs: ['docs', 'code'], active: 'docs' },
    ],
  },
})
