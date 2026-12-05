// Sam Whitfield, file format interop: drawings from a program that's gone.
// Read every file, write the format down, write
// files back, and hand the description to another tool.
import { ui } from 'ninq/ui'
import {
  src,
  decode,
  roundtrip,
  toKaitai,
  u16,
  u32,
  struct,
  array,
  at,
  magic,
  str,
  enumOf,
} from 'ninq/fmt'

// the format, with the rule the reader enforces across parts: a version-1
// file has no version-2 flags (r.$root is the file)
const Record = struct('DwxRecord', {
  kind: enumOf(u16, { point: 0, line: 1, arc: 2, text: 3, group: 4 }),
  flags: u16
    .hex()
    .valid(
      (v, r) => !(r.$root.version < 2 && v & 0x8000),
      'a version-1 file has no version-2 flags (ReadRecord() rejects it)'
    ),
  id: u32.hex(),
  name: str(16).untilNul(),
}).endian('le')
const Dwx = struct('Dwx', {
  magic: magic('DWX1'),
  version: u16.valid(v => v <= 2, 'the reader knows versions 1 and 2'),
  count: u16,
  headerSize: u32,
  table: u32.hex(),
  entries: at(
    r => r.table,
    array(
      struct('DwxEntry', {
        offset: u32.hex(),
        size: u32,
        record: at(r => r.offset, Record),
      }).endian('le')
    ).count(r => r.count)
  ),
}).endian('le')
const files = src.glob(ui.fixture('dwx/*.dwx'))

export default ui.bench('A format for another tool', {
  corpus: files
    .select(f => {
      const h = decode(f, Dwx),
        v = h.run()
      return {
        file: f.name,
        version: v.version,
        records: v.count,
        roundtrip: roundtrip(Dwx, f).same ? 'same bytes' : 'differs',
        issues: h
          .issues()
          .map(i => i.message)
          .join('; '),
      }
    })
    .as(
      ui.table({
        title: 'Every drawing',
        doc: 'Decoded, checked, and written back.',
      })
    ),
  kinds: ui
    .matrix({
      title: 'Record kinds per file',
      rows: 'file',
      cols: 'kind',
      value: 'n',
    })
    .of(
      files
        .select(f =>
          decode(f, Dwx)
            .run()
            .entries.map(e => ({ file: f.name, kind: e.record.kind, n: 1 }))
        )
        .run()
        .flat()
    ),
  bytes: decode(files.first(), Dwx).as(
    ui.treemap({ title: `${files.first().name}, sized by bytes` })
  ),
  layout: decode(files.first(), Dwx).as(
    ui.ranges({ title: `${files.first().name}, by offset` })
  ),
  written: ui
    .badge({ title: 'Every drawing writes back byte for byte?' })
    .of(
      check('Every drawing writes back byte for byte?', () => {
        const bad = files.run().filter(f => !roundtrip(Dwx, f).same)
        return {
          ok: !bad.length,
          why: bad.length
            ? bad.map(f => f.name).join(', ')
            : `all ${files.count()}`,
        }
      })
    ),
  kaitai: ui
    .code({ title: 'dwx.ksy (Kaitai Struct)' })
    .of(toKaitai(Dwx).yaml),
})
