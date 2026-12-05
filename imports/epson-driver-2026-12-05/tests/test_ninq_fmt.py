"""ninq/fmt: grammars of bytes, checked against real files and the tools that know them.

Each format is decoded by its ninq/fmt grammar and compared with an independent reader: readelf for ELF, Python's
zlib, gzip and zipfile, objcopy's binary output for Intel HEX and S-records, tools/escprctl.py for the Epson jobs this
project captured, and the demo C programs (proto, dwxread) for their own formats. The capture in
tests/fixtures/ninq/captures was recorded from loopback traffic (see capture.py there).
"""
from __future__ import annotations

import gzip
import hashlib
import json
import shutil
import struct
import subprocess
import sys
import time
import zipfile
import zlib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

from ninqlib import bench as B, demos, host, server  # noqa: E402


@pytest.fixture(scope='module')
def state(tmp_path_factory):
    st = tmp_path_factory.mktemp('fmt-state')
    host.DEMOS.update({k: str(v) for k, v in demos.build(st).items()})
    demos.fixtures(st, None)
    return st


def fixture(state, name):
    return state / 'ui' / 'fixtures' / 'formats' / name


def run(state, source):
    """Run a script; it returns its result with out(value). Returns (value, problem)."""
    h = host.NinqHost(read=['/usr', '/bin', '/lib', str(state), str(ROOT)], state=str(state / '.ninq'))
    h.out = lambda *a: None
    problem = h.execute("const out = v => log('__OUT__' + JSON.stringify(v))\n" + source)
    outs = [json.loads(l[7:]) for l in map(str, h.logs) if l.startswith('__OUT__')]
    return (outs[-1] if outs else None), problem


def value(state, source):
    v, problem = run(state, source)
    assert problem is None, problem
    return v


# --- the grammar words ------------------------------------------------------------------------------------------------
def test_crc_catalogue_matches_the_check_values(state):
    want = {'crc8': 0xf4, 'crc8/maxim': 0xa1, 'crc16/ccitt-false': 0x29b1, 'crc16/xmodem': 0x31c3, 'crc16/kermit': 0x2189, 'crc16/x25': 0x906e,
            'crc16/modbus': 0x4b37, 'crc16/arc': 0xbb3d, 'crc16/usb': 0xb4c8, 'crc32': 0xcbf43926, 'crc32/bzip2': 0xfc891918, 'crc32c': 0xe3069283}
    got = value(state, "import { crc } from 'ninq/fmt'\nconst d = Array.from('123456789', c => c.charCodeAt(0))\n"
                       f"out(Object.fromEntries({json.dumps(list(want))}.map(k => [k, crc(k).compute(d)])))")
    assert got == want


def test_structs_arrays_choices_and_spans(state):
    got = value(state, r"""
import { u8, u16, struct, array, choice, str, bytes, decode, src } from 'ninq/fmt'
const Tlv = struct('Tlv', { tag: u8, len: u16.be, value: choice(r => r.tag, { 1: str('utf8').named('name'), 2: u16.be.named('port'), default: bytes() }).size(r => r.len) })
const d = decode(src.bytes([1, 0, 4, 0x6e, 0x6f, 0x64, 0x65, 2, 0, 2, 0x1f, 0x90, 9, 0, 1, 0xaa]), array(Tlv).untilEnd())
out({ v: d.run().map(x => x.value instanceof Uint8Array ? Array.from(x.value) : x.value), span: d[1].value.span(), issues: d.issues() })""")
    assert got['v'] == [{'name': 'node'}, {'port': 8080}, [0xaa]]
    assert got['span']['start'] == 10 and got['span']['end'] == 12 and got['issues'] == []


def test_a_short_stream_is_an_issue_and_the_rest_still_decodes(state):
    got = value(state, r"""
import { u8, u16, struct, array, bytes, decode, src } from 'ninq/fmt'
const R = struct('R', { len: u8, body: bytes(r => r.len) })
const d = decode(src.bytes([2, 9, 9, 3, 1, 2, 3, 5, 1]), array(R).untilEnd())
out({ n: d.run().length, ok: d.run().slice(0, 2).map(r => r.len), issues: d.issues().map(i => [i.path, i.kind]) })""")
    assert got['ok'] == [2, 3] and got['issues'] == [['[2].body', 'short']]


def test_mistakes_get_errors_that_say_how_to_fix_them(state):
    got = value(state, r"""
import { u8, u16, u32, struct, array, str, choice, decode, src } from 'ninq/fmt'
const tries = [
  () => struct('E', { nameLen: u8, name: str(r => r.namelen) }).decode(src.bytes([1, 65])).run(),
  () => struct('P', { entries: array(u8).count(r => r.header), header: u8 }).decode(src.bytes([1, 2])).run(),
  () => u32.le.be,
  () => u16.unix(),
  () => struct('X', { 1: u8 }),
  () => decode(src.bytes([1, 2]), struct('H', { version: u8, count: u8 })).verison,
  () => struct('W', { n: u32 }).decode(src.bytes([1, 2, 3, 4])).run(),
]
out(tries.map(f => { try { f(); return 'no error' } catch (e) { return e.message } }))""")
    assert 'nameLen' in got[0] and 'Read so far: nameLen' in got[0]
    assert 'header is read after entries' in got[1]
    assert 'already has a byte order' in got[2]
    assert "fragment 'time' adds unix()" in got[3]
    assert 'out of order' in got[4]
    assert 'Did you mean version' in got[5]
    assert 'has no byte order' in got[6] and "endian('le')" in got[6]


def test_fmt_lambdas_are_left_as_written(state):
    got = value(state, r"""
import { u8, bytes, struct } from 'ninq/fmt'
const S = struct('S', { len: u8, body: bytes(r => r.len - 4 > 0 ? r.len - 4 : 0) })
out(S.ir().fields[1].type.n)""")
    assert got['fn'] == 'r => r.len - 4 > 0 ? r.len - 4 : 0' and got['reads'] == ['len']


def test_encode_derives_lengths_and_checksums_and_round_trips(state):
    got = value(state, r"""
import { u8, u16, struct, bytes, magic, enumOf, crc16 } from 'ninq/fmt'
const Frame = struct('Frame', { sync: magic([0xaa, 0x55]), len: u8.derive(r => r.body.length), cmd: enumOf(u8, { ping: 1, read: 2 }),
  body: bytes(r => r.len), crc: u16.be.check(crc16('modbus').over('len', 'cmd', 'body')) })
const b = Frame.encode({ cmd: 'read', body: [0x00, 0x10] })
out({ hex: b.hex(), rt: Frame.roundtrip(b), bad: Frame.decode(Array.from(b).map((x, i) => i === 4 ? 0x11 : x)).issues().map(i => i.kind),
      variants: Frame.mutate({ cmd: 'read', body: [1] }).map(m => m.what) })""")
    assert got['hex'] == 'aa 55 02 02 00 10 90 a1'          # CRC-16/MODBUS of 02 02 00 10 is 0x90a1
    assert got['rt'] == {'same': True, 'size': 8} and got['bad'] == ['check']
    assert 'wrong check' in got['variants'] and any(v.startswith('len = ') for v in got['variants'])


def test_docs_are_doc_shaped_and_cross_referenced(state):
    got = value(state, r"""
import { u8, u16, struct, array, str, at, decode, src, toMarkdown } from 'ninq/fmt'
const Rec = struct('Rec', { kind: u8.doc('What it is.'), name: str(4).doc(v => `called ${v}`) }).doc({ summary: 'A record.', see: ['File'] })
const File = struct('File', { count: u8.doc('How many.'), recs: array(Rec).count(r => r.count) }).doc('A file.')
const d = decode(src.bytes([1, 7, 65, 66, 67, 68]), File)
out({ docs: File.docs(), tree: d.tree(), md: toMarkdown(File) })""")
    types = {t['name']: t for t in got['docs']['types']}
    assert types['File']['summary'] == 'A file.' and types['Rec']['usedBy'] == ['File.recs']
    count = next(f for f in types['File']['fields'] if f['name'] == 'count')
    assert count['readBy'] == ['File.recs'] and count['offset'] == 0
    leaf = got['tree']['children'][1]['children'][0]['children'][1]
    assert leaf['doc'] == 'called ABCD'                        # a doc worked out from the value, for tooltips
    assert '## Rec' in got['md'] and '[Rec[count from count]](#rec)' in got['md']


# --- real files, compared with independent readers ----------------------------------------------------------------------
def readelf(args, path):
    if not shutil.which('readelf'): pytest.skip('readelf is not installed')
    return subprocess.run(['readelf', *args, '-W', str(path)], capture_output=True, text=True, check=True).stdout


@pytest.mark.parametrize('path', ['/bin/ls', 'demo:proto'])
def test_elf_matches_readelf(state, path):
    real = host.DEMOS['demo:proto'] if path.startswith('demo:') else path
    if not Path(real).exists(): pytest.skip(f'{real} is missing')
    got = value(state, f"""
import {{ decode, src }} from 'ninq/fmt'
import {{ elf }} from 'ninq/fmt/formats'
const e = decode(src.file({json.dumps(path)}), elf)
out({{ issues: e.issues(), entry: e.header.entry.run(), sections: e.sections.select(s => [s.name, s.type, s.offset, s.size]).run(),
       dynsyms: e.dynsyms.select(s => s.name).run(), symbols: e.symbols.run() ? e.symbols.count() : 0 }})""")
    assert got['issues'] == []
    header = readelf(['-h'], real)
    assert int(header.split('Entry point address:')[1].split()[0], 16) == got['entry']
    names = [line.split(']', 1)[1].split()[0] for line in readelf(['-S'], real).splitlines() if line.strip().startswith('[') and ']' in line and 'Nr]' not in line]
    assert [s[0] for s in got['sections'][1:]] == names[1:] if names[0] in ('NULL', '') else names
    dyn = {}
    for line in readelf(['--dyn-syms'], real).splitlines():
        parts = line.split()
        if parts and parts[0].rstrip(':').isdigit(): dyn[int(parts[0].rstrip(':'))] = parts[7].split('@')[0] if len(parts) >= 8 else ''
    assert [x.split('@')[0] for x in got['dynsyms']] == [dyn[i] for i in range(len(dyn))]


def test_png_chunks_crcs_and_pixels(state):
    path = fixture(state, 'logo.png')
    got = value(state, f"""
import {{ decode, src }} from 'ninq/fmt'
import {{ png }} from 'ninq/fmt/formats'
const p = decode(src.file({json.dumps(str(path))}), png)
out({{ chunks: p.chunks.select(c => [c.type, c.length, c.crc]).run(), ihdr: p.chunks[0].data.run(), image: p.image.run(), issues: p.issues() }})""")
    data = path.read_bytes()
    chunks, i = [], 8
    while i < len(data):
        n, t = struct.unpack('>I4s', data[i:i + 8])
        crc = struct.unpack('>I', data[i + 8 + n:i + 12 + n])[0]
        assert crc == zlib.crc32(data[i + 4:i + 8 + n])
        chunks.append([t.decode(), n, crc])
        i += 12 + n
        if t == b'IEND': break
    assert got['chunks'] == chunks and got['issues'] == []
    w, h = struct.unpack('>II', data[16:24])
    assert (got['ihdr']['width'], got['ihdr']['height']) == (w, h)
    assert got['image']['inflated'] == got['image']['expected']
    # one bit flipped in the first chunk's data: its CRC check fails, and only that one
    bad = bytearray(data); bad[20] ^= 1
    issues = value(state, f"import {{ decode, src }} from 'ninq/fmt'\nimport {{ png }} from 'ninq/fmt/formats'\nout(decode(src.bytes({list(bad)}), png).issues().map(i => [i.path, i.kind]))")
    assert issues == [['Png.chunks[0].crc', 'check']]


def test_gzip_inflates_and_checks_like_python(state):
    path = fixture(state, 'changelog.gz')
    got = value(state, f"""
import {{ decode, src, toHex }} from 'ninq/fmt'
import {{ gzip }} from 'ninq/fmt/formats'
const g = decode(src.file({json.dumps(str(path))}), gzip)
out({{ size: g.body.run().length, head: toHex(g.body.run().subarray(0, 64)), crc: g.crc.run(), issues: g.issues(), used: g.span().size }})""")
    data = gzip.decompress(path.read_bytes())
    assert got['size'] == len(data) and got['head'] == data[:64].hex() and got['crc'] == zlib.crc32(data)
    assert got['issues'] == [] and got['used'] == path.stat().st_size


@pytest.mark.parametrize('name', ['archive.zip', '/usr/share/java/unoloader-24.2.7.jar'])
def test_zip_entries_match_zipfile(state, name):
    path = Path(name) if name.startswith('/') else fixture(state, name)
    if not path.exists(): pytest.skip(f'{path} is missing')
    got = value(state, f"""
import {{ decode, src }} from 'ninq/fmt'
import {{ zip }} from 'ninq/fmt/formats'
const z = decode(src.file({json.dumps(str(path))}), zip)
out({{ entries: z.entries.select(e => [e.name, e.method, e.csize, e.usize, e.crc, e.data.length]).run(), issues: z.issues() }})""")
    with zipfile.ZipFile(path) as zf:
        want = [[i.filename, {0: 'stored', 8: 'deflate'}[i.compress_type], i.compress_size, i.file_size, i.CRC, len(zf.read(i))] for i in zf.infolist()]
    assert got['entries'] == want and got['issues'] == []


def test_intel_hex_and_srec_match_objcopy(state):
    hexfile, srecfile, binfile = fixture(state, 'proto.hex'), fixture(state, 'proto.srec'), fixture(state, 'proto.bin')
    if not hexfile.exists(): pytest.skip('objcopy is not installed')
    got = value(state, f"""
import {{ src, toHex }} from 'ninq/fmt'
const i = src.ihex({json.dumps(str(hexfile))}), s = src.srec({json.dumps(str(srecfile))})
out({{ map: i.map(), smap: s.map(), issues: i.issues().length + s.issues().length, flat: toHex(i.flat({{ fill: 0 }}).data()), sflat: toHex(s.flat({{ fill: 0 }}).data()) }})""")
    assert got['issues'] == 0 and got['map'] == got['smap']
    assert got['flat'] == binfile.read_bytes().hex() == got['sflat']
    # a record with a bad checksum is an issue
    lines = hexfile.read_text().splitlines()
    lines[2] = lines[2][:-2] + ('00' if lines[2][-2:] != '00' else '01')
    bad = fixture(state, 'bad.hex'); bad.write_text('\n'.join(lines) + '\n')
    issues = value(state, f"import {{ src }} from 'ninq/fmt'\nout(src.ihex({json.dumps(str(bad))}).issues().map(i => [i.path, i.kind]))")
    assert issues == [['[2].checksum', 'valid']]


def test_escpr_jobs_match_escprctl(state):
    sys.path.insert(0, str(ROOT / 'tools'))
    import escprctl
    for name in ('neutral-header.escpr', 'contrast-test.escpr'):
        path = fixture(state, name)
        got = value(state, f"""
import {{ decode, src }} from 'ninq/fmt'
import {{ escpr }} from 'ninq/fmt/formats'
const j = decode(src.file({json.dumps(str(path))}), escpr)
const find = (cls, n) => j.items.where(x => x.cls === cls && x.name === n).select(x => x.params).run()
out({{ issues: j.issues(), size: j.span().size, types: j.items.select(x => x.$type).run(), q: find('q', 'setq'), p: find('p', 'setq'), b: find('q', 'setb'), job: find('j', 'setj') }})""")
        data = path.read_bytes()
        assert got['issues'] == [] and got['size'] == len(data)         # every byte is explained
        q = escprctl.quality_record(data)
        assert got['q'] == [{'media': q.media_type_id, 'quality': q.print_quality, 'colorMono': q.color_mono, 'brightness': q.brightness,
                             'contrast': q.contrast, 'saturation': q.saturation, 'colorPlane': q.color_plane, 'paletteSize': q.palette_size}]
        pq = escprctl.page_quality_records(data)
        assert [(x['lut'], x['gammaCorrect'], x['contrast']) for x in got['p']] == [(r.lut, r.gamma_correct, r.contrast) for r in pq]
        ab = escprctl.abwp_records(data)
        assert [(x['gamma'], x['contrast'], x['highlightPointShift']) for x in got['b']] == [(r.gamma, r.contrast, r.highlight_point_shift) for r in ab]
        assert got['job'][0]['paperWidth'] / 360 == 8.5 and got['job'][0]['paperLength'] / 360 == 11       # US Letter
        assert got['types'][-1] == 'EscprCmd' and 'RemoteCmd' in got['types']


def test_capture_layers_match_a_plain_parse(state):
    path = fixture(state, 'loopback.pcap')
    got = value(state, f"""
import {{ struct, magic, u16, u8, i16, enumOf, choice, decode, src }} from 'ninq/fmt'
import {{ capture, eth, http, tables }} from 'ninq/fmt/net'
const Telemetry = struct('Telemetry', {{ magic: magic('TM'), seq: u16, kind: enumOf(u8, {{ temp: 1, volts: 2 }}),
  value: choice(r => r.kind, {{ temp: i16.scale(0.01), volts: u16.scale(0.001) }}) }}).endian('be')
tables.udpPort.add(47000, Telemetry)
const cap = capture(src.file({json.dumps(str(path))}))
const pkts = cap.packets()
const s = cap.conversations(c => c.proto === 'tcp').first()
const resp = decode(s.sent('server'), http)
out({{ rows: pkts.select(p => [p.layers.join('/'), (p.Ipv4 || {{}}).src, (p.Udp || p.Tcp || {{}}).dport, p.issues]).run(),
       telemetry: pkts.where(p => p.has(Telemetry)).select(p => [p.Telemetry.seq, p.Telemetry.kind, p.Telemetry.value]).run(),
       request: decode(s.sent('client'), http).start.run(), status: resp.start.run(), headers: resp.headers.run(), body: resp.body.run().length }})""")
    data = path.read_bytes()
    plain, i = [], 24
    while i < len(data):
        _, _, n, _ = struct.unpack('<IIII', data[i:i + 16]); pkt = data[i + 16:i + 16 + n]; i += 16 + n
        ihl = (pkt[14] & 15) * 4
        proto, src_ip = pkt[23], '.'.join(map(str, pkt[26:30]))
        dport = struct.unpack('>H', pkt[14 + ihl + 2:14 + ihl + 4])[0] if proto in (6, 17) else None
        plain.append((proto, src_ip, dport))
    assert [(('Tcp' in r[0]) and 6 or ('Udp' in r[0]) and 17 or 1, r[1], r[2]) for r in got['rows']] == plain
    assert all(r[3] == 0 for r in got['rows'])                    # every IPv4 header checksum is right
    assert got['telemetry'] == [[0, 'temp', 21.5], [1, 'volts', 3.299], [2, 'temp', 21.64], [3, 'volts', 3.297], [4, 'temp', 21.78], [5, 'volts', 3.295]]
    assert got['request'] == 'GET /copyright HTTP/1.1' and got['status'] == 'HTTP/1.0 200 OK'
    length = int(next(h.split(':')[1] for h in got['headers'] if h.lower().startswith('content-length')))
    assert got['body'] == length                                  # the reassembled body is as long as the server said


def demo_run(args, stdin=None):
    return subprocess.run(args, input=stdin, capture_output=True)


def test_proto_frames_agree_with_the_program(state):
    stream = (state / 'ui' / 'fixtures' / 'proto-frames.bin').read_bytes()
    damaged = b'\x55\x55' + stream[:5] + b'\x12' + stream[5:12] + bytes(b ^ 0x40 if i == 3 else b for i, b in enumerate(stream[12:]))
    for data in (stream, damaged):
        got = value(state, f"""
import {{ src, frames }} from 'ninq/fmt'
import {{ protoFrame }} from 'ninq/fmt/formats'
out(frames(src.bytes({list(data)}), protoFrame).where(f => f.ok).select(f => f.cmd).run())""")
        done = demo_run([host.DEMOS['demo:proto']], data)
        printed = done.stdout.decode().split()
        said = {'ping': 'pong', 'setSpeed': 'speed', 'start': 'start', 'stop': 'stop', 'status': 'status'}
        # the program prints one line per good frame it dispatches: the same frames, in the same order
        lines = [l.split()[0] for l in done.stdout.decode().splitlines()]
        assert lines == [said[c] for c in got]
        assert (done.returncode == 1) == (data is damaged)        # it exits 1 when it saw a bad frame


def test_fields_named_like_handle_methods_still_show_and_the_method_is_dollar_named(state):
    got = value(state, """
import { ui } from 'ninq/ui'
import { src, struct, u8, u16, decode, param } from 'ninq/fmt'
const T = struct('T', { node: u16, result: u8, path: u8, get: u8 }).endian('be')
const h = decode(src.bytes([1, 3, 7, 8, 9]), T)
let wrong = null
try { param.int('x') } catch (e) { wrong = e.message }
out({ node: h.node.run(), tree: h.as(ui.tree()).value.children.map(c => c.name), hex: h.as(ui.hex()).value.fields.length,
      docs: h.as(ui.docs()).value.sample.values.length, span: h.$span().end, path: h.$path(), wrong })""")
    assert got['node'] == 0x0103 and got['tree'] == ['node', 'result', 'path', 'get'] and got['hex'] == 4 and got['span'] == 5
    assert got['docs'] == 4 and got['path'] == 'T' and got['wrong'].startswith('There is no param.int. Did you mean param.number?')


def test_one_way_to_say_each_thing_and_errors_that_point_to_it(state):
    got = value(state, """
import { ui } from 'ninq/ui'
import { src, struct, u8, u16, decode, encode, explore } from 'ninq/fmt'
const T = struct('T', { a: u8, b: u16.be })
const h = decode(src.bytes([1, 0, 2]), T)
const tryit = f => { try { f(); return null } catch (e) { return e.message } }
out({
  run: h.run(), count: explore(src.bytes([1, 2, 3, 4, 5, 6])).strings({ min: 1 }).count(),
  get: tryit(() => h.get()), filter: tryit(() => explore(src.bytes([65, 66, 67])).strings().filter(x => x)),
  named: tryit(() => u8.as('x')), source: tryit(() => src.bytes([1]).bytes()),
  encoded: Array.from(encode(T, { a: 1, b: 2 })), hex: T.encode({ a: 1, b: 2 }).hex(),
  badge: tryit(() => ui.badge().of({ answer: 'yes', basis: 'tested' })),
  verdict: check.same(T.encode({ a: 1, b: 2 }), [1, 0, 3], { grammar: T }),
  n: param.number('n', { value: 3 }).value, at: param.hex('at', { value: 0x40 }).value,
  modern: [[1, 2, 3].at(-1), 'ab'.at(0), [1, 2, 3].findLast(x => x < 3), Object.hasOwn({ a: 1 }, 'a')],
  nested: check('Nested?', () => check.same([1, 2], Uint8Array.of(1, 2))).answer,
})""")
    assert got['run'] == {'a': 1, 'b': 2} and got['count'] == 0
    assert 'Did you mean run()' in got['get'] and 'Use .where()' in got['filter']
    assert ".named('x')" in got['named'] and '.data()' in got['source']
    assert got['encoded'] == [1, 0, 2] and got['hex'] == '01 00 02'
    assert "'tested' comes from a check" in got['badge']
    v = got['verdict']
    assert v['answer'] == 'no' and v['basis'] == 'tested' and 'first different at 0x2 (T.b)' in v['why']
    assert got['n'] == 3 and got['at'] == 0x40
    assert got['modern'] == [3, 'a', 2, True] and got['nested'] == 'yes'


def test_drawings_round_trip_through_positioned_parts_and_a_rule_across_parts(state):
    got = value(state, f"""const DIR = {json.dumps(str(state / 'ui' / 'fixtures' / 'dwx'))}""" + """
import { src, decode, roundtrip, u16, u32, struct, array, at, magic, str } from 'ninq/fmt'
import { dwx } from 'ninq/fmt/formats'
const Record = struct('R', { kind: u16, flags: u16.valid((v, r) => !(r.$root.version < 2 && (v & 0x8000)), 'a version-1 file has no version-2 flags'), id: u32, name: str(16).untilNul() }).endian('le')
const Strict = struct('Dwx', { magic: magic('DWX1'), version: u16, count: u16, headerSize: u32, table: u32,
  entries: at(r => r.table, array(struct('E', { offset: u32, size: u32, record: at(r => r.offset, Record) }).endian('le')).count(r => r.count)) }).endian('le')
out(src.glob(DIR + '/*.dwx').select(f => ({ file: f.name, rt: roundtrip(dwx, f).same, issues: decode(f, Strict).issues().map(i => i.message) })).run())""")
    by = {r['file']: r for r in got}
    assert len(by) == 6 and all(r['rt'] for r in got)               # every drawing, written back byte for byte
    assert by['legacy-flags.dwx']['issues'] == ['32768: a version-1 file has no version-2 flags']
    assert by['pump-housing.dwx']['issues'] == []


def test_framings_are_a_splitter_and_a_codec(state):
    got = value(state, """
import { src, bytes } from 'ninq/fmt'
import { frames, framing } from 'ninq/fmt/tools'
const body = [0x01, 0xc0, 0x00, 0x7e, 0x7d, 0xdb, 0x02]
out(['slip', 'cobs', 'hdlc'].map(k => {
  const f = framing[k]()
  const wire = [...f.wrap(body), ...f.wrap([9])]
  return { k, wire: wire.length, back: frames(wire, { framing: f }).select(r => Array.from(r.value)).run() }
}))""")
    for r in got:
        assert r['back'] == [[0x01, 0xc0, 0x00, 0x7e, 0x7d, 0xdb, 0x02], [9]], r


def test_conversations_have_their_bytes_segments_and_messages(state):
    path = fixture(state, 'loopback.pcap')
    got = value(state, f"""
import {{ src, str }} from 'ninq/fmt'
import {{ capture }} from 'ninq/fmt/net'
const cap = capture(src.file({json.dumps(str(path))}))
const convs = cap.conversations().run()
const tcp = convs.find(c => c.proto === 'tcp'), udp = convs.find(c => c.proto === 'udp' && c.server.endsWith(':47000'))
out({{ protos: convs.map(c => c.proto).sort(), keys: Object.keys(tcp), sent: tcp.sent('client').length, client: tcp.clientBytes,
       segs: tcp.segments().length, udp: udp.messages().select(m => [m.side, m.size]).run(), streams: (() => {{ try {{ cap.streams() }} catch (e) {{ return e.message }} }})() }})""")
    assert 'tcp' in got['protos'] and 'udp' in got['protos']
    assert got['keys'] == ['proto', 'client', 'server', 'packets', 'start', 'seconds', 'clientBytes', 'serverBytes']
    assert got['sent'] == got['client'] and got['segs'] >= 2
    assert got['udp'] == [['client', 7]] * 6                          # six telemetry datagrams, one message each
    assert 'Use conversations()' in got['streams']


def dsp_module():
    import importlib.util
    spec = importlib.util.spec_from_file_location('dsp', ROOT / 'tests' / 'fixtures' / 'ninq' / 'captures' / 'dsp.py')
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m


def test_stx_framing_cuts_escapes_and_reports_what_is_between(state):
    got = value(state, """
import { src, bytes } from 'ninq/fmt'
import { frames, framing } from 'ninq/fmt/tools'
const lx = framing.stx({ escape: 0x1b, xor: 0x80, special: [2, 3, 6, 0x15, 0x1b] })
const rows = frames(src.bytes([0x55, 2, 0x41, 0x1b, 0x83, 3, 6, 2, 0x42, 2, 0x43, 3, 2, 0x44]), bytes(), { framing: lx }).run()
out({ rows: rows.map(r => ({ ok: r.ok, at: r.at, value: r.value ? Array.from(r.value) : null, issue: r.issue || null })), wrapped: Array.from(lx.wrap([0x41, 3, 0x1b])) })""")
    assert got['rows'] == [
        {'ok': False, 'at': 0, 'value': None, 'issue': '1 byte between frames'},
        {'ok': True, 'at': 1, 'value': [0x41, 0x03], 'issue': None},             # 1b 83 is an escaped 03
        {'ok': False, 'at': 6, 'value': None, 'issue': '1 byte between frames'},
        {'ok': False, 'at': 7, 'value': None, 'issue': 'a start, then another start before the end'},
        {'ok': True, 'at': 9, 'value': [0x43], 'issue': None},
        {'ok': False, 'at': 12, 'value': None, 'issue': 'a start with no end'},
    ]
    assert got['wrapped'] == [2, 0x41, 0x1b, 0x83, 0x1b, 0x9b, 3]


def test_the_dsp_capture_decodes_and_our_rename_is_accepted_by_the_device(app, state):
    """i-dsp works the protocol out of a capture; the device's own parser (dsp.py) agrees with every frame, and takes
    the bytes the bench builds for a new name."""
    dsp = dsp_module()
    app.create('dsp', preset='i-dsp')
    out = app.run('dsp', force=True)
    t = out['tiles']
    assert t['same']['value']['answer'] == 'yes' and t['same']['value']['basis'] == 'tested'
    assert t['checksum']['value'][0]['algo'] == 'xor8' and t['checksum']['value'][0]['samples'] == 26
    rows = t['decoded']['value']
    assert all(r['ok'] for r in rows)                                  # every frame, and every ACK between them
    assert {r['what'] for r in rows if r['side'] == 'app' and 'name of preset' in r['what'] and '=' in r['what']} == \
        {'name of preset 3 = "Wedding"', 'name of preset 5 = "Sunday AM"'}
    assert [r['ms'] for r in rows] == sorted(r['ms'] for r in rows)    # in time order, both ways
    align = {r['at']: r for r in t['align']['value']}                  # the getString messages, lined up
    assert align[0]['guess'] == 'constant' and align[7]['guess'] == 'constant' and align[8]['values'].startswith('0x1, 0x2, 0x3') and align[-1]['guess'] == 'checksum'
    # the same frames, by the simulator's own parser, from the same capture
    data = fixture(state, 'dsp-session.pcap').read_bytes()
    sent = b''
    i = 24
    while i < len(data):
        n = struct.unpack('<I', data[i + 8:i + 12])[0]; pkt = data[i + 16:i + 16 + n]; i += 16 + n
        ihl = (pkt[14] & 15) * 4
        if pkt[23] != 6: continue
        dport = struct.unpack('>H', pkt[14 + ihl + 2:14 + ihl + 4])[0]
        off = 14 + ihl + (pkt[14 + ihl + 12] >> 4) * 4
        if dport == dsp.PORT: sent += pkt[off:14 + struct.unpack('>H', pkt[16:18])[0]]
    bodies, _ = dsp.unframe(sent)
    assert len(bodies) == sum(1 for r in rows if r['side'] == 'app') and all(ok for _, ok in bodies)
    # the bytes the bench builds, sent to the device
    d = app.dispatch('dsp', {'type': 'params/set', 'name': 'name', 'value': 'Évensong 3'})
    wire = bytes.fromhex(next(r['bytes'] for r in d['tiles']['rename']['value'] if r['what'] == 'on the wire').replace(' ', ''))
    device = dsp.Device()
    assert device.feed(wire)[:1] == bytes([dsp.ACK]) and device.names[7] == 'Évensong 3'
    assert device.feed(wire[:13] + bytes([wire[13] ^ 1]) + wire[14:]) == bytes([dsp.NAK])     # one bit off in the text: refused


def test_dwx_records_agree_with_the_program(state):
    for f in sorted((state / 'ui' / 'fixtures' / 'dwx').glob('*.dwx')):
        got = value(state, f"""
import {{ decode, src }} from 'ninq/fmt'
import {{ dwx }} from 'ninq/fmt/formats'
const d = decode(src.file({json.dumps(str(f))}), dwx)
out({{ issues: d.issues().map(i => i.kind), records: d.issues().length ? [] : d.entries.select(e => [e.record.kind, e.record.id, e.record.name, e.record.flags, e.record.v2only]).run(), version: d.run().version }})""")
        done = demo_run([host.DEMOS['demo:dwx'], str(f)])
        out = done.stdout.decode().splitlines()
        result = int(out[-1].rsplit(':', 1)[1])
        if result < 0:
            assert got['issues'], f'{f.name}: dwxread rejects it ({result}); the grammar found no issue'
            continue
        import re
        printed = [re.match(r'^(\S+)\s+([0-9a-f]{8}) (.*) flags=([0-9a-f]{4})$', l).groups() for l in out[:-1]]     # printf("%-6s %08x %.16s flags=%04x")
        expected = [r for r in got['records'] if not (got['version'] < 2 and r[4])]          # version 1 rejects 0x8000
        assert [(p[0], int(p[1], 16), p[2], int(p[3], 16)) for p in printed] == [(r[0], r[1], r[2], r[3]) for r in expected]
        assert result == len(expected)


# --- exports ------------------------------------------------------------------------------------------------------------
def test_kaitai_export_is_yaml_with_the_same_layout(state):
    import yaml
    got = value(state, "import { toKaitai } from 'ninq/fmt'\nimport { png, dwx } from 'ninq/fmt/formats'\nout([toKaitai(png).yaml, toKaitai(dwx).yaml, toKaitai(png).notes])")
    p = yaml.safe_load(got[0])
    assert p['meta']['id'] == 'png' and p['seq'][0]['contents'] == [137, 80, 78, 71, 13, 10, 26, 10]
    chunk = p['types']['png_chunk']
    assert chunk['meta']['endian'] == 'be' and [s['id'] for s in chunk['seq']] == ['length', 'type', 'data', 'crc']
    assert chunk['seq'][2]['size'] == 'length' and chunk['seq'][2]['type']['switch-on'] == 'type'
    assert p['seq'][1]['repeat-until'] == '_.type == "IEND"'
    d = yaml.safe_load(got[1])
    assert d['instances']['entries']['pos'] == 'table' and d['instances']['entries']['repeat-expr'] == 'count'


def test_c_export_compiles(state, tmp_path):
    cc = shutil.which('cc') or shutil.which('gcc')
    if not cc: pytest.skip('no C compiler')
    got = value(state, """
import { u8, u16, u32, struct, magic, str, array, enumOf, toC } from 'ninq/fmt'
const Rec = struct('Rec', { kind: enumOf(u16, { a: 1 }), id: u32, name: str(16) }).endian('le')
out(toC(struct('Hdr', { magic: magic('DWX1'), version: u16.le, count: u16.le, recs: array(Rec).count(2) })))""")
    c = tmp_path / 'h.c'
    c.write_text('#include <stdint.h>\n' + got + '\n_Static_assert(sizeof(struct Hdr) == 8 + 2 * 22, "packed size");\n_Static_assert(sizeof(struct Rec) == 22, "record");\n')
    done = subprocess.run([cc, '-fsyntax-only', str(c)], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


def test_scan_finds_the_files_a_blob_was_made_of(state):
    got = value(state, f"import {{ src, scan }} from 'ninq/fmt'\nout(scan(src.file({json.dumps(str(fixture(state, 'blob.bin')))})).select(p => [p.at, p.kind, p.size, p.ok]).run())")
    kinds = {(k, s) for _, k, s, ok in got if ok}
    assert ('escpr job', fixture(state, 'neutral-header.escpr').stat().st_size) in kinds
    assert ('png', fixture(state, 'logo.png').stat().st_size) in kinds
    assert ('gzip', fixture(state, 'changelog.gz').stat().st_size) in kinds
    assert any(k == 'elf' for _, k, _, _ in got) and any(k == 'zip end' for _, k, _, _ in got)


def test_explore_strides_counts_and_checksums(state):
    dwx = state / 'ui' / 'fixtures' / 'dwx' / 'pump-housing.dwx'
    term = fixture(state, 'terminfo-xterm')
    got = value(state, f"""
import {{ src, explore }} from 'ninq/fmt'
out({{ strides: explore(src.file({json.dumps(str(dwx))})).strides().run(), counts: explore(src.file({json.dumps(str(term))})).counts({{ header: 12 }}).run(),
       sum: explore.checksum(src.file({json.dumps(str(state / 'ui' / 'fixtures' / 'proto-frames.bin'))}, {{ size: 5 }}), {{ at: 3, size: 2 }}).run() }})""")
    assert got['strides'][0]['stride'] == 24                       # the drawing records are 24 bytes
    names = term.read_bytes()
    assert any(c['at'] == 2 and c['value'] == struct.unpack('<H', names[2:4])[0] for c in got['counts'])
    assert {'algo': 'crc16/ccitt-false', 'from': 2, 'to': 3, 'at': 3, 'size': 2, 'endian': 'be', 'samples': 1} in got['sum']


# --- in the bench ---------------------------------------------------------------------------------------------------------
@pytest.fixture(scope='module')
def app(state):
    config = {'state': str(state), 'allow': ['debug'], 'read': ['/usr', '/bin', '/lib', str(state)], 'write': [str(state / 'out')],
              'swaps': {}, 'toy': False, 'agent': 'mock', 'model': None, 'verbose': False, 'watch': False}
    return server.App(config)


PRESETS = ['i-describe', 'i-escpr', 'i-capture', 'i-dsp', 'i-files', 'i-firmware', 'i-frames', 'i-unknown', 'i-scan']


@pytest.mark.parametrize('preset', PRESETS)
def test_fmt_presets_run_without_errors(app, preset):
    app.create(preset, preset=preset)
    out = app.run(preset, force=True)
    assert not out['problem'], out['problem']
    assert {k: t.get('error') for k, t in out['tiles'].items() if t.get('error')} == {}


PERSONAS = ROOT / 'tools' / 'ninqlib' / 'examples' / 'personas'


@pytest.mark.parametrize('name', ['ravi', 'lena', 'tomas', 'aiko', 'sam'])
def test_persona_benches_run_and_their_badges_were_tested(app, name):
    """The scripts in the personas doc, as benches (maya.js needs the toy driver; agent7.js is eval code)."""
    app.workspaces.write(f'p-{name}', (PERSONAS / f'{name}.js').read_text())
    out = app.run(f'p-{name}', force=True)
    assert not out['problem'], out['problem']
    assert {k: t.get('error') for k, t in out['tiles'].items() if t.get('error')} == {}
    badges = [t['value'] for t in out['tiles'].values() if t['kind'] == 'badge']
    assert badges and all(b['basis'] == 'tested' and b['answer'] in ('yes', 'no') for b in badges)


def test_the_agent_describes_the_rename_from_lined_up_messages(app):
    app.create('agent7', preset='i-dsp')
    app.run('agent7', force=True)
    out = app.runner('agent7').eval(app.workspaces.read('agent7'), (PERSONAS / 'agent7.js').read_text(), app.overlay('agent7'))
    v = out['value']
    guesses = {r['at']: r['guess'] for r in v['lined']}
    assert guesses[9] == 'length' and guesses[10] == 'text' and guesses[-1] == 'checksum' and guesses[8] == 'varies'
    assert v['coverage'] == {'size': 18, 'described': 17, 'gaps': [{'from': 8, 'to': 9, 'size': 1}]}   # the preset number is left to the person
    defs = app.state_now('agent7')['lx48']['defs']
    assert [d['name'] for d in defs][-3:] == ['len', 'text', 'sum']


def test_a_parameter_rebuilds_only_the_tiles_that_read_it(app):
    app.create('desc', preset='i-describe')
    out = app.run('desc', force=True)
    assert 'params.file' not in out['reads'] and out['tiles']['hex']['reads'] == ['params.file']
    d = app.dispatch('desc', {'type': 'params/set', 'name': 'file', 'value': 'broken.dwx'})
    assert d['rerun'] == 'tiles' and set(d['rebuilt']) == {'hex', 'tree', 'records', 'issues'}
    assert d['tiles']['issues']['kind'] == 'table'                 # broken.dwx: version 3, an issue
    assert d['tiles']['hex']['value']['fields'][1]['issue']


def test_a_session_is_described_step_by_step_through_actions(app):
    app.create('unk', preset='i-unknown')
    app.run('unk', force=True)
    r = app.runner('unk')
    out = r.eval(app.workspaces.read('unk'), """
const { session, src, u16 } = __ninq_module('ninq/fmt')
const s = session('terminfo', src.file(ui.fixture('formats/terminfo-xterm')))
s.at(0).define('u16.le', 'magic', { why: 'the same in every compiled terminfo file' })
s.at(2).define(u16.le, 'namesSize')
s.at(12).define('str(61).untilNul()', 'names')
return { code: s.code(), coverage: s.coverage(), preview: s.try(t => t.at(4).define('u16.le', 'bools')) }""", app.overlay('unk'))
    v = out['value']
    assert "magic: u16.le, namesSize: u16.le, names: str(61).untilNul()" in v['code']
    assert v['coverage']['described'] == 2 + 2 + 61 and v['preview']['values'] == [38]
    st = app.state_now('unk')['terminfo']
    assert [d['name'] for d in st['defs']] == ['magic', 'namesSize', 'names']
    hist = app.history('unk').list(5)
    assert any(h.get('why') == 'the same in every compiled terminfo file' for h in hist)
    run = app.run('unk', force=True)
    tree = run['tiles']['grammar']['value']
    assert [c['name'] for c in tree['children']][:5] == ['magic', 'namesSize', 'gap_4', 'names', 'rest']
    names = next(c for c in tree['children'] if c['name'] == 'names')
    assert names['value'].startswith('xterm|')
    # the person selects bytes in the hex tile and defines them: the same action
    app.dispatch('unk', {'type': 'terminfo/define', 'at': 4, 'as': 'u16.le', 'name': 'bools', 'target': 'root'})
    assert [d['name'] for d in app.state_now('unk')['terminfo']['defs']] == ['magic', 'namesSize', 'bools', 'names']
    app.undo('unk')
    assert [d['name'] for d in app.state_now('unk')['terminfo']['defs']] == ['magic', 'namesSize', 'names']


def test_bench_docs_cross_reference_the_bench(app):
    app.workspaces.write('docd', """
import { ui } from 'ninq/ui'
const marks = ui.slice('marks', { initial: [], reducers: { add: (m, a) => [...m, a.at], clear: () => [] },
  keys: { b: 'add' }, doc: 'Bookmarked offsets.', docs: { add: 'Bookmark an offset.' } })
ui.cursor('nav', { fn: 'main', doc: 'Where the listings are.' })
ui.select('count', s => s.marks.length, { doc: 'How many bookmarks.' })
export default ui.bench('Docs', {
  list: ui.table({ title: 'Marks', doc: 'The bookmarks.' }).of(ui.bind('marks')),
  n: s => ({ n: s.derived.count }),
}, { doc: 'A bench with docs.' })
""")
    out = app.run('docd', force=True)
    assert out['docs']['slice']['marks'] == {'summary': 'Bookmarked offsets.'} and out['store']['slices']['marks']['doc'] == {'summary': 'Bookmarked offsets.'}
    assert out['tiles']['list']['opts']['doc'] == {'summary': 'The bookmarks.'}
    d = app.bench_docs('docd')
    types = {t['name']: t for t in d['types']}
    assert types['Tiles']['summary'] == 'A bench with docs.'
    assert types['marks']['summary'] == 'Bookmarked offsets.' and 'Tiles.list' in types['marks']['usedBy']
    add = next(f for f in types['marks']['fields'] if f['name'] == 'marks/add')
    assert add['summary'] == 'Bookmark an offset.' and add['keysTo'] == ['b']
    assert types['derived.count']['summary'] == 'How many bookmarks.' and types['derived.count']['usedBy'] == ['Tiles.n']
    assert types['nav']['summary'] == 'Where the listings are.'
