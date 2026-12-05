"""General-purpose widgets of the bench: shapes of data, linked selections, saved views, edits as actions, pages of
big values, and the j- presets checked against independent readers (readelf, zlib and a PNG unfilter, a pcap parser).

Each widget takes one shape of data (js/shapes.js); the page and the server run the same file, so these tests call it
through the server's QuickJS context. The browser test at the end is skipped without Playwright and Chromium.
"""
import json
import math
import re
import shutil
import struct
import subprocess
import sys
import threading
import urllib.error
import urllib.request
import zlib
from collections import defaultdict
from pathlib import Path

import pytest

for module in ('quickjs', 'lief', 'capstone', 'z3', 'pycparser'):
    pytest.importorskip(module)
if not shutil.which('cc') and not shutil.which('gcc'):
    pytest.skip('the demos need a C compiler', allow_module_level=True)
if sys.platform == 'darwin':
    pytest.skip('the demos are built for Linux', allow_module_level=True)

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

from ninqlib import bench as B           # noqa: E402
from ninqlib import demos, host, server  # noqa: E402


def shapes(name, *args):
    return B.tools().shapes(name, *args)


def reduce(state, action, slices=None):
    return B.tools().store('reduce', state, action, slices or {}, {'ids': ['a', 'b']})


# --- shapes: what a value is, and which widgets take it ---------------------------------------------------------------
@pytest.mark.parametrize('value, kind', [
    ('short', 'badge'), ('a\nb', 'markdown'), ({'answer': 'yes', 'basis': 'proven'}, 'badge'),
    ({'nodes': [], 'edges': []}, 'graph'), ({'hex': '00'}, 'hex'), ([['a', 'b']], 'graph'),
    ([{'address': '0x1', 'text': 'nop'}], 'listing'), ([{'from': 'a', 'to': 'b'}], 'table'), ([{'name': 'x', 'n': 1}], 'table'),
    ({'k': 1}, 'json'), ([], 'table'),
    ([{'name': '.text', 'start': '0x1000', 'size': 16}], 'ranges'),
    ([{'from': 'client', 'to': 'server', 'at': 1, 'label': 'SYN'}], 'sequence'),
    ([1, 2, 3], 'plot'), ([{'x': 1, 'y': 2}], 'plot'),
    ([[i * j for i in range(10)] for j in range(10)], 'pixels'), ({'width': 4, 'hex': '00ff00ff'}, 'pixels'),
    ({'before': {'a': 1}, 'after': {'a': 2}}, 'structdiff'), ({'name': 'r', 'children': [{'name': 'a'}]}, 'tree'),
    ([{'time': '2026-01-01T00:00:00Z', 'level': 'info', 'message': 'hi'}], 'log'),
    ({'rows': ['a'], 'cols': ['b'], 'values': [[1]]}, 'matrix'),
])
def test_auto_picks_a_widget_by_shape(value, kind):
    assert B.auto_kind(value) == kind


def test_a_value_can_be_shown_with_any_widget_that_takes_its_shape():
    assert shapes('widgetsFor', [{'name': '.text', 'start': 0, 'size': 4}])[:3] == ['ranges', 'timeline', 'table']
    assert {'icicle', 'treemap', 'sunburst'} <= set(shapes('widgetsFor', {'name': 'r', 'children': []}))
    assert {'sankey', 'matrix', 'graph'} <= set(shapes('widgetsFor', [{'from': 'a', 'to': 'b', 'value': 3}]))


def test_selections_become_filters_for_other_tiles():
    rows = [{'name': f's{i}', 'start': hex(i * 16), 'size': 8, 'kind': 'ab'[i % 2]} for i in range(10)]
    # a range brushed on intervals keeps the rows that overlap it
    c = shapes('condOf', {'from': 20, 'to': 40, 'field': 'start', 'sizeField': 'size'})
    kept = [r['name'] for r in rows if shapes('test', r, c)]
    assert kept == ['s1', 's2']                                   # [16, 24) overlaps, [32, 40) starts inside; [48…) doesn't
    # a range on another field compares that field's value
    c = shapes('condOf', {'from': 20, 'to': 40, 'field': 'ms'}, 'start')
    assert [r['name'] for r in rows if shapes('test', r, c)] == ['s2']
    # a set, a match (a pivot cell), a point (by name)
    assert [r['name'] for r in rows if shapes('test', r, shapes('condOf', {'set': ['s3', 's5'], 'field': 'name'}))] == ['s3', 's5']
    assert len([r for r in rows if shapes('test', r, shapes('condOf', {'match': {'kind': 'a'}}))]) == 5
    assert [r['name'] for r in rows if shapes('test', r, shapes('condOf', {'name': 's7', 'size': 8}))] == ['s7']


def test_query_and_pivot_agree_with_python():
    rows = [{'i': i, 'size': (i * 7919) % 1000, 'kind': 'abc'[i % 3], 'dir': 'in' if i % 4 else 'out'} for i in range(3000)]
    got = shapes('serve', rows, {'where': [{'field': 'size', 'from': 100, 'to': 300}], 'sort': {'col': 'size', 'dir': -1}, 'from': 10, 'count': 5})
    want = sorted([r for r in rows if 100 <= r['size'] <= 300], key=lambda r: (-r['size'], r['i']))
    assert got['total'] == len(want) and got['items'] == want[10:15]
    p = shapes('pivot', rows, {'rows': ['kind'], 'cols': ['dir'], 'value': 'size', 'agg': 'sum'})
    sums = defaultdict(int)
    for r in rows: sums[r['kind'], r['dir']] += r['size']
    assert p['rowKeys'] == [['a'], ['b'], ['c']] and p['colKeys'] == [['in'], ['out']]
    assert p['cells'] == [[sums[k, d] for d in ('in', 'out')] for k in 'abc'] and p['total'] == sum(r['size'] for r in rows)
    avg = shapes('pivot', rows, {'rows': ['kind'], 'value': 'size', 'agg': 'avg'})
    assert avg['cells'][0][0] == pytest.approx(sum(r['size'] for r in rows if r['kind'] == 'a') / 1000)


# --- the store: views, look.views, edits -----------------------------------------------------------------------------
def test_views_keep_a_widgets_own_settings():
    s = reduce({}, {'type': 'views/set', 'id': 'pivot', 'rows': ['proto'], 'agg': 'sum'})
    s = reduce(s, {'type': 'views/set', 'id': 'pivot', 'agg': None, 'cols': ['dst']})
    assert s['views'] == {'pivot': {'rows': ['proto'], 'cols': ['dst']}}
    assert reduce(s, {'type': 'views/reset', 'id': 'pivot'})['views'] == {}
    s = reduce(s, {'type': 'look/view', 'id': 'a', 'kind': 'timeline'})
    assert s['look']['views'] == {'a': 'timeline'} and reduce(s, {'type': 'look/view', 'id': 'a', 'kind': None})['look']['views'] == {}


def test_edit_set_changes_a_slice_at_a_path_but_not_the_bench():
    s = {'settings': {'image': {'zoom': 6}}, 'tasks': [{'id': 1, 'status': 'todo'}]}
    s2 = reduce(s, {'type': 'edit/set', 'path': 'settings.image.zoom', 'value': 8})
    assert s2['settings']['image'] == {'zoom': 8} and s['settings']['image'] == {'zoom': 6}
    assert reduce(s, {'type': 'edit/set', 'path': 'tasks.0.status', 'value': 'done'})['tasks'] == [{'id': 1, 'status': 'done'}]
    assert reduce({}, {'type': 'edit/set', 'path': 'grid.2', 'value': 'x'})['grid'] == [None, None, 'x']
    for path in ('layout', 'selection.a', 'nav.fn', 'views.a'):
        with pytest.raises(Exception, match="can't change"):
            reduce(s, {'type': 'edit/set', 'path': path, 'value': 1})


# --- a running app -----------------------------------------------------------------------------------------------------
@pytest.fixture(scope='module')
def app(tmp_path_factory):
    state = tmp_path_factory.mktemp('widget-state')
    host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    demos.fixtures(state, None)
    config = {'state': str(state), 'allow': ['debug'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/bin', str(state)],
              'write': [str(state / 'out')], 'swaps': {}, 'toy': False, 'agent': 'mock', 'model': None, 'verbose': False}
    a = server.App(config)
    a._state = state
    return a


def bench(app, name, source):
    app.workspaces.write(name, source)
    return app.run(name, force=True)


def fixture(app, name):
    return next(p for p in (Path(app._state) / 'ui' / 'fixtures' / name, Path(app._state) / 'fixtures' / name) if p.exists())


def test_wrong_choices_and_links_are_caught_when_the_script_runs(app):
    out = bench(app, 'w-bad', "import { ui } from 'ninq/ui'\nexport default ui.bench('t', { p: ui.plot({ mark: 'pie' }).of([1, 2]) })\n")
    assert 'mark' in out['problem'] and 'histogram' in out['problem']
    out = bench(app, 'w-bad2', "import { ui } from 'ninq/ui'\nexport default ui.bench('t', { p: ui.table({ filter: 3 }).of([1, 2]) })\n")
    assert 'a link is the id of a tile' in out['problem']
    out = bench(app, 'w-bad3', "import { ui } from 'ninq/ui'\nui.slice('views', {})\nexport default ui.bench('t', {})\n")
    assert "'views' is a slice of the bench itself" in out['problem']


def test_brush_change_and_move_handlers_are_recorded(app):
    out = bench(app, 'w-events', """import { ui } from 'ninq/ui'
const tasks = ui.slice('tasks', { initial: [{ id: 1, status: 'todo' }], reducers: { move: (s, a) => s.map(t => t.id === a.id ? { ...t, status: a.to } : t) } })
export default ui.bench('t', {
  board: ui.board({ on: { move: e => tasks.move({ id: e.id, to: e.to }) } }).of(ui.bind('tasks')),
  plot: ui.plot({ on: { brush: e => ({ type: 'tasks/move', id: 1, to: e.from }) } }).of([1, 2, 3]),
  form: ui.inspector({ on: { change: 'tasks/move' } }).of({ a: 1 }),
})
""")
    assert out['problem'] is None
    t = out['tiles']
    assert t['board']['opts']['on']['move'] == [{'id': {'__ev': 'id'}, 'to': {'__ev': 'to'}, 'type': 'tasks/move'}]
    assert t['plot']['opts']['on']['brush'][0]['to'] == {'__ev': 'from'}
    assert t['form']['opts']['on']['change'] == [{'type': 'tasks/move', '__merge': {'__ev': ''}}]
    # what the page sends when a card is dropped: the template filled with the event
    filled = B.tools().store('fill', t['board']['opts']['on']['move'][0], {'id': 1, 'to': 'done'}, {})
    out = app.dispatch('w-events', [filled])
    assert app.state_now('w-events')['tasks'] == [{'id': 1, 'status': 'done'}]


def test_a_gallery_of_tiles_works_each_out(app):
    out = bench(app, 'w-gallery', """import { ui } from 'ninq/ui'
const b = bin('demo:proto')
export default ui.bench('t', { g: ui.gallery().of([b.fns().as(ui.table({ title: 'fns' })), ui.plot({ title: 'squares' }).of([1, 4, 9, 16]), ui.pixels({ title: 'px' }).of({ width: 2, hex: '00ff' })]) })
""")
    g = out['tiles']['g']
    assert g['error'] is None and [x['kind'] for x in g['value']] == ['table', 'plot', 'pixels']
    assert [x['title'] for x in g['value']] == ['fns', 'squares', 'px']
    assert any(r.get('name') == 'crc16' for r in g['value'][0]['value']) and g['value'][1]['value'] == [1, 4, 9, 16]


def test_the_free_editor_writes_into_the_script(app):
    bench(app, 'w-edit', "import { ui } from 'ninq/ui'\nui.slice('settings', { initial: { zoom: 6, name: 'x' } })\nexport default ui.bench('t', { s: ui.inspector().of(ui.bind('settings')) })\n")
    app.dispatch('w-edit', [{'type': 'edit/set', 'path': 'settings.zoom', 'value': 9}, {'type': 'views/set', 'id': 's', 'open': 2}])
    state = B.read_state(app.workspaces.read('w-edit'))[0]
    assert state['settings'] == {'zoom': 9, 'name': 'x'} and state['views'] == {'s': {'open': 2}}
    app.undo('w-edit')
    assert B.read_state(app.workspaces.read('w-edit'))[0].get('views') in (None, {})


# --- decoded values as hierarchies and layouts -------------------------------------------------------------------------
def elf_header(path):
    data = Path(path).read_bytes()
    assert data[:4] == b'\x7fELF' and data[4] == 2 and data[5] == 1          # 64-bit little-endian
    shoff, = struct.unpack_from('<Q', data, 0x28)
    shentsize, shnum = struct.unpack_from('<HH', data, 0x3a)
    phoff, = struct.unpack_from('<Q', data, 0x20)
    phentsize, phnum = struct.unpack_from('<HH', data, 0x36)
    return data, shoff, shentsize, shnum, phoff, phentsize, phnum


def test_a_decoded_file_as_a_treemap_and_as_ranges(app):
    out = bench(app, 'w-elf', """import { ui } from 'ninq/ui'
import { src, decode } from 'ninq/fmt'
import { elf } from 'ninq/fmt/formats'
const f = decode(src.file('/bin/ls'), elf)
export default ui.bench('t', { tm: f.as(ui.treemap()), rg: f.as(ui.ranges({ depth: 1 })) })
""")
    _, shoff, shentsize, shnum, phoff, phentsize, phnum = elf_header('/bin/ls')
    tm = out['tiles']['tm']['value']
    secs = next(c for c in tm['children'] if c['name'] == 'sections')
    assert (secs['start'], secs['end']) == (shoff, shoff + shnum * shentsize) and len(secs['children']) == shnum
    rg = {r['name']: r for r in out['tiles']['rg']['value']}
    assert rg['Elf.sections']['start'] == shoff and rg['Elf.sections']['end'] == shoff + shnum * shentsize
    assert rg['Elf.segments']['start'] == phoff and rg['Elf.segments']['size'] == phnum * phentsize
    assert shapes('auto', out['tiles']['rg']['value']) == 'ranges'


# --- the j- presets, against independent readers ------------------------------------------------------------------------
def test_layout_sections_are_readelfs(app):
    if not shutil.which('readelf'): pytest.skip('needs readelf')
    app.create('layout', preset='j-layout')
    out = app.run('layout', force=True)
    assert out['problem'] is None and not [t['error'] for t in out['tiles'].values() if t['error']]
    text = subprocess.run(['readelf', '-S', '-W', '/bin/ls'], capture_output=True, text=True, check=True).stdout
    want = set()
    for m in re.finditer(r'^\s*\[\s*(\d+)\]\s+(\S+)\s+(\S+)\s+([0-9a-f]+)\s+([0-9a-f]+)\s+([0-9a-f]+)', text, re.M):
        n, name, typ, addr, off, size = m.groups()
        if int(n) and typ != 'NOBITS' and int(size, 16): want.add((name, int(off, 16), int(size, 16)))
    got = {(r['name'], r['start'], r['size']) for r in out['tiles']['layout']['value']}
    assert got == want and len(got) > 20
    # the entropy plot, worked out in the script, against Python's
    data = Path('/bin/ls').read_bytes()
    ent = out['tiles']['entropy']['value']
    assert len(ent) == math.ceil(len(data) / 512)
    for row in ent[::7]:
        o = row['offset']
        part = data[o:o + 512]
        h = -sum(c / len(part) * math.log2(c / len(part)) for c in (part.count(bytes([b])) for b in set(part)))
        assert abs(row['entropy'] - h) < 0.0011
    # the bytes as pixels are the file's bytes
    text_row = next(r for r in out['tiles']['layout']['value'] if r['name'] == '.text')
    px = out['tiles']['bytes']['value']
    assert bytes.fromhex(px['hex']) == data[text_row['start']:text_row['start'] + min(text_row['size'], 64 * 256)]


def pcap_records(path):
    data = Path(path).read_bytes()
    end = '<' if data[:4] in (b'\xd4\xc3\xb2\xa1', b'\x4d\x3c\xb2\xa1') else '>'
    out, at = [], 24
    while at + 16 <= len(data):
        sec, usec, incl, orig = struct.unpack_from(end + 'IIII', data, at)
        out.append((sec + usec / 1e6, orig, data[at + 16:at + 16 + incl]))
        at += 16 + incl
    return out


def test_traffic_is_the_capture(app):
    app.create('traffic', preset='j-traffic')
    out = app.run('traffic', force=True)
    assert out['problem'] is None and not [t['error'] for t in out['tiles'].values() if t['error']]
    recs = pcap_records(fixture(app, 'formats/loopback.pcap'))
    rows = out['tiles']['packets']['value']
    assert [r['len'] for r in rows] == [r[1] for r in recs]
    assert [r['ms'] for r in rows] == [pytest.approx((r[0] - recs[0][0]) * 1000, abs=0.002) for r in recs]
    # the endpoints, read from the IPv4 and TCP/UDP headers here
    for r, (_, _, frame) in zip(rows, recs):
        ihl = (frame[14] & 15) * 4
        src, dst = '.'.join(map(str, frame[26:30])), '.'.join(map(str, frame[30:34]))
        if frame[23] in (6, 17):
            sport, dport = struct.unpack_from('>HH', frame, 14 + ihl)
            assert (r['src'], r['dst']) == (f'{src}:{sport}', f'{dst}:{dport}')
        else:
            assert (r['src'], r['dst']) == (src, dst)
    assert len(out['tiles']['sequence']['value']) == len(recs)
    flows = out['tiles']['bytes']['value']
    assert sum(f['value'] for f in flows if f['from'].endswith(' sends')) == sum(r[1] for r in recs)
    p = shapes('pivot', rows, {'rows': ['proto'], 'value': 'len', 'agg': 'sum'})
    assert p['total'] == sum(r[1] for r in recs)


def png_pixels(path):
    data = Path(path).read_bytes()
    at, idat, head = 8, b'', None
    while at < len(data):
        n, = struct.unpack_from('>I', data, at)
        typ, body = data[at + 4:at + 8], data[at + 8:at + 8 + n]
        if typ == b'IHDR': head = struct.unpack('>IIBBBBB', body)
        if typ == b'IDAT': idat += body
        at += 12 + n
    w, h, depth, color = head[:4]
    bpp = {0: 1, 2: 3, 4: 2, 6: 4}[color]
    raw, stride, out = zlib.decompress(idat), w * bpp, bytearray()
    for y in range(h):
        f, line = raw[y * (stride + 1)], raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)]
        row = bytearray(stride)
        for x in range(stride):
            a = row[x - bpp] if x >= bpp else 0
            b = out[(y - 1) * stride + x] if y else 0
            c = out[(y - 1) * stride + x - bpp] if y and x >= bpp else 0
            p = a + b - c
            pred = [0, a, b, (a + b) // 2, a if abs(p - a) <= abs(p - b) and abs(p - a) <= abs(p - c) else b if abs(p - b) <= abs(p - c) else c][f]
            row[x] = (line[x] + pred) & 255
        out += row
    return w, h, bytes(out)


def test_state_bench_image_and_diff_are_the_files(app):
    app.create('state', preset='j-state')
    out = app.run('state', force=True)
    assert out['problem'] is None and not [t['error'] for t in out['tiles'].values() if t['error']]
    w, h, pixels = png_pixels(fixture(app, 'formats/logo.png'))
    img = out['tiles']['image']['value']
    assert (img['width'], img['height']) == (w, h) and bytes.fromhex(img['hex']) == pixels
    diff = out['tiles']['changes']['value']
    before, after = diff['before'], diff['after']
    assert set(after) - set(before) == {'q setb'} and after['q setb']['contrast'] == 10
    assert {k: v for k, v in after.items() if k != 'q setb'} == before
    # the producer reads the job; the settings drive the icicle
    app.run_producer('state', 'events')
    items = out['tiles']['bytes']['value']['children'][0]['children']                       # the job's commands, in the icicle
    events = app.state_now('state')['events']
    assert [e['seq'] for e in events] == list(range(len(items))) and [e['bytes'] for e in events if e['bytes'] is not None]
    app.dispatch('state', [{'type': 'edit/set', 'path': 'settings.job.depth', 'value': 2}, {'type': 'edit/set', 'path': 'settings.job.file', 'value': 'neutral-header.escpr'}])
    out = app.run('state')
    assert out['tiles']['bytes']['title'] == 'neutral-header.escpr, sized by bytes' and out['tiles']['bytes']['opts']['depth'] == 2


# --- big values come in pages -----------------------------------------------------------------------------------------
BIG = """import { ui } from 'ninq/ui'
const rows = Array.from({ length: 6000 }, (_, i) => ({ i, size: (i * 7919) % 1000, kind: ['a', 'b', 'c'][i % 3] }))
const spans = Array.from({ length: 3000 }, (_, i) => ({ name: `s${i}`, start: i * 10, size: 5 + (i % 7) }))
const tree = { name: 'root', children: Array.from({ length: 700 }, (_, i) => ({ name: `n${i}`, children: Array.from({ length: 40 }, (_, j) => ({ name: `l${j}`, size: j })) })) }
export default ui.bench('big', { rows: ui.table().of(rows), log: ui.log().of(rows), spans: ui.ranges().of(spans), tree: ui.tree().of(tree), small: ui.table().of(rows.slice(0, 10)) })
"""


@pytest.fixture(scope='module')
def http(app):
    holder, ready = {}, threading.Event()
    t = threading.Thread(target=lambda: server.serve(dict(app.config), '127.0.0.1', 0, lambda httpd, a: (holder.update(httpd=httpd), ready.set())), daemon=True)
    t.start()
    ready.wait(10)
    yield f"http://127.0.0.1:{holder['httpd'].server_address[1]}"
    holder['httpd'].shutdown()


def api(base, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method, headers={'content-type': 'application/json'} if data else {})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read())


def test_big_values_go_to_the_page_in_pages(http):
    code, _ = api(http, 'POST', '/api/workspaces', {'name': 'big', 'source': BIG})
    assert code == 200
    code, out = api(http, 'GET', '/api/ws/big')
    assert code == 200
    t = out['tiles']
    assert t['rows']['page'] == {'total': 6000, 'sent': 500, 'from': 0} and len(t['rows']['value']) == 500
    assert t['log']['page']['from'] == 5500 and t['log']['value'][0]['i'] == 5500                       # a log starts at its end
    assert 'page' not in t['small'] and len(t['small']['value']) == 10
    ov = t['spans']['overview']
    assert ov['lo'] == 0 and ov['hi'] == 29990 + 5 + 2999 % 7 and ov['total'] == 3000 and sum(ov['counts']) >= 3000
    assert len(t['tree']['value']['children']) == 300 and t['tree']['value']['__more'] == 700 and t['tree']['value']['__at'] == 'children'
    rows = [{'i': i, 'size': (i * 7919) % 1000, 'kind': 'abc'[i % 3]} for i in range(6000)]
    # the rest, asked for: pages, sorted and filtered pages, windows, a tree's children, a pivot
    code, got = api(http, 'POST', '/api/ws/big/tiles/rows/query', {'from': 4000, 'count': 3})
    assert got == {'items': rows[4000:4003], 'total': 6000, 'from': 4000}
    code, got = api(http, 'POST', '/api/ws/big/tiles/rows/query', {'where': [{'match': {'kind': 'b'}}], 'sort': {'col': 'size', 'dir': 1}, 'from': 0, 'count': 4})
    want = sorted([r for r in rows if r['kind'] == 'b'], key=lambda r: (r['size'], r['i']))
    assert got['total'] == 2000 and got['items'] == want[:4]
    code, got = api(http, 'POST', '/api/ws/big/tiles/spans/query', {'window': {'from': 100, 'to': 140}})
    assert [x['name'] for x in got['items']] == ['s10', 's11', 's12', 's13']                         # s9 ends at 97, s14 starts at 140
    code, got = api(http, 'POST', '/api/ws/big/tiles/tree/query', {'path': 'children', 'from': 300, 'count': 2})
    assert [x['name'] for x in got['items']] == ['n300', 'n301'] and len(got['items'][0]['children']) == 40
    code, got = api(http, 'POST', '/api/ws/big/tiles/rows/query', {'pivot': {'rows': ['kind'], 'value': 'size', 'agg': 'max'}})
    assert got['cells'] == [[max(r['size'] for r in rows if r['kind'] == k)] for k in 'abc']
    code, got = api(http, 'POST', '/api/ws/big/tiles/rows/query', {'from': 0, 'count': 99999})
    assert code == 400 and 'count' in got['error']


# --- in a browser (skipped without Playwright and Chromium) ------------------------------------------------------------
def served_state(http, name, ok, wait=8.0):
    """The state the server holds, once ok(state) says the page's actions have arrived."""
    import time
    end = time.time() + wait
    while True:
        state = api(http, 'GET', f'/api/ws/{name}/state')[1]['state']
        if ok(state) or time.time() > end: return state
        time.sleep(0.2)


def test_browser_links_views_and_edits(http):
    sync_api = pytest.importorskip('playwright.sync_api')
    api(http, 'POST', '/api/workspaces', {'name': 'btraffic', 'preset': 'j-traffic'})
    api(http, 'POST', '/api/workspaces', {'name': 'bstate', 'preset': 'j-state'})
    errors = []
    with sync_api.sync_playwright() as p:
        try:
            browser = p.chromium.launch(args=['--no-sandbox'])
        except Exception as exc:
            pytest.skip(f'no browser: {exc}')
        page = browser.new_page(viewport={'width': 1600, 'height': 960})
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.goto(f'{http}/#btraffic', wait_until='domcontentloaded')
        page.wait_for_selector('.tile[data-tile="sizes"] svg.plot', timeout=30000)
        n0 = len(page.query_selector_all('.tile[data-tile="packets"] tbody tr'))
        box = page.locator('.tile[data-tile="sizes"] svg.plot').bounding_box()
        page.mouse.move(box['x'] + box['width'] * 0.12, box['y'] + box['height'] * 0.08)
        page.mouse.down()
        page.mouse.move(box['x'] + box['width'] * 0.3, box['y'] + box['height'] * 0.9, steps=8)
        page.mouse.up()
        page.wait_for_function(f"document.querySelectorAll('.tile[data-tile=\"packets\"] tbody tr').length < {n0}", timeout=5000)
        sel = served_state(http, 'btraffic', lambda s: 'sizes' in (s.get('selection') or {}))['selection']['sizes']
        rows = api(http, 'GET', '/api/ws/btraffic')[1]['tiles']['packets']['value']
        kept = [r for r in rows if sel['from'] <= r['ms'] <= sel['to'] and min(sel['y']) <= r['len'] <= max(sel['y'])]
        assert len(page.query_selector_all('.tile[data-tile="packets"] tbody tr')) == len(kept)
        # show the sequence as a table, then back
        page.click('.tab[data-tile="sequence"] .kind')
        page.click('#views-pop button[data-k="table"]')
        page.wait_for_selector('.tile[data-tile="sequence"] table.t', timeout=5000)
        assert served_state(http, 'btraffic', lambda s: (s.get('look') or {}).get('views'))['look']['views'] == {'sequence': 'table'}
        # the board and the inspector change the state
        page.goto(f'{http}/#bstate', wait_until='domcontentloaded')
        page.wait_for_selector('.tile[data-tile="board"] .card', timeout=30000)
        card = page.locator('.tile[data-tile="board"] .bcol[data-col="todo"] .card').first
        target = page.locator('.tile[data-tile="board"] .bcol[data-col="done"]').bounding_box()
        cb = card.bounding_box()
        page.mouse.move(cb['x'] + 20, cb['y'] + 10)
        page.mouse.down()
        page.mouse.move(target['x'] + 30, target['y'] + 40, steps=10)
        page.mouse.up()
        moved = lambda s: [t['status'] for t in s.get('tasks') or [] if t['id'] == 5] == ['done']
        assert moved(served_state(http, 'bstate', moved))
        inp = page.locator('.tile[data-tile="settings"] input[data-p="image.zoom"]')
        inp.fill('3')
        inp.press('Tab')
        assert served_state(http, 'bstate', lambda s: (s.get('settings') or {}).get('image', {}).get('zoom') == 3)['settings']['image']['zoom'] == 3
        page.wait_for_function("document.querySelector('.tile[data-tile=\"image\"] canvas')?.style.width === '144px'", timeout=10000)
        browser.close()
    assert not errors, errors
