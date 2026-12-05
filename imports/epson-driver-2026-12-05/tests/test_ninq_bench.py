"""The bench (`ninq ui`): state written back into scripts, layout docking, the HTTP API, every preset, eval and the agent.

These run against the demos (small Linux programs built with the system C compiler); the few that need the toy driver
or gdb skip without them. The agent uses the offline mock provider, so no network or API key is involved.
"""
import json
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request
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
from ninqlib import demos, host, server, toy  # noqa: E402

PRESETS = ROOT / 'tools' / 'ninqlib' / 'presets'
needs_gdb = pytest.mark.skipif(not shutil.which('gdb'), reason='gdb is not installed')


# --- state written back into the script --------------------------------------------------------------------------
SCRIPT = """// t
import { ui } from 'ninq/ui'
const b = bin('demo:proto')
const a = b.fn('crc16').il('hlil').as(ui.listing())
const c = b.fns().as(ui.table())
export default ui.bench('T', { a, c })
"""


def test_read_state_empty():
    state, info = B.read_state(SCRIPT)
    assert state == {}
    assert info['found'] and {t['key'] for t in info['tiles']['items']} == {'a', 'c'}


def test_write_state_appends_then_replaces():
    once = B.write_state(SCRIPT, {'selection': {'c': {'name': 'crc16'}}})
    state, _ = B.read_state(once)
    assert state['selection']['c']['name'] == 'crc16'
    twice = B.write_state(once, {'selection': {'c': {'name': 'main'}}, 'params': {'x': 1}})
    assert twice.count('.state(') == 1          # replaced, not appended again
    state, _ = B.read_state(twice)
    assert state['selection']['c']['name'] == 'main' and state['params'] == {'x': 1}


def test_write_state_roundtrips_a_layout():
    layout = {'split': 'row', 'sizes': [40, 60], 'children': [{'tabs': ['a'], 'active': 'a'}, {'tabs': ['c'], 'active': 'c'}]}
    out = B.write_state(SCRIPT, {'layout': layout})
    assert B.read_state(out)[0]['layout'] == layout


def test_add_and_remove_tile():
    added = B.add_tile(SCRIPT, 'd', "b.fn('dispatch').cfg().as(ui.graph())")
    _, info = B.read_state(added)
    assert {t['key'] for t in info['tiles']['items']} == {'a', 'c', 'd'}
    assert "const d = b.fn('dispatch').cfg().as(ui.graph())" in added
    back = B.remove_tile(added, 'd')
    assert {t['key'] for t in B.read_state(back)[1]['tiles']['items']} == {'a', 'c'}


def test_check_rejects_bad_script():
    assert B.tools().check('const x = (')          # a parse error comes back as a message
    assert not B.tools().check(SCRIPT)                # '' means it parses


# --- layout maths ------------------------------------------------------------------------------------------------
def test_default_layout_shapes():
    assert B.leaves(B.default_layout(['a'])) == ['a']
    two = B.default_layout(['a', 'b'])
    assert two['split'] == 'row' and B.leaves(two) == ['a', 'b']
    many = B.default_layout(['a', 'b', 'c', 'd', 'e'])
    assert sorted(B.leaves(many)) == ['a', 'b', 'c', 'd', 'e']


def test_normalize_drops_missing_and_adds_new():
    lay = {'split': 'row', 'sizes': [50, 50], 'children': [{'tabs': ['a', 'gone'], 'active': 'gone'}, {'tabs': ['b'], 'active': 'b'}]}
    out = B.normalize(lay, ['a', 'b', 'fresh'], closed=[])
    assert sorted(B.leaves(out)) == ['a', 'b', 'fresh']       # 'gone' dropped, 'fresh' placed


def test_normalize_respects_closed():
    lay = {'tabs': ['a', 'b'], 'active': 'a'}
    out = B.normalize(lay, ['a', 'b'], closed=['b'])
    assert B.leaves(out) == ['a']


def test_normalize_folds_single_child_and_nested_rows():
    lay = {'split': 'row', 'sizes': [100], 'children': [{'tabs': ['a'], 'active': 'a'}]}
    assert B.normalize(lay, ['a']) == {'tabs': ['a'], 'active': 'a'}


def test_dock_beside_a_target_splits():
    lay = {'tabs': ['a'], 'active': 'a'}
    out = B.dock(lay, 'b', 'right', 'a', ['a', 'b'])
    assert out['split'] == 'row' and B.leaves(out) == ['a', 'b']


def test_dock_into_tabs():
    lay = {'split': 'row', 'sizes': [50, 50], 'children': [{'tabs': ['a'], 'active': 'a'}, {'tabs': ['b'], 'active': 'b'}]}
    out = B.dock(lay, 'a', 'tab', 'b', ['a', 'b'])
    assert 'split' not in out and set(out['tabs']) == {'a', 'b'} and out['active'] == 'a'


def test_dock_top_moves_a_tile_out_of_its_group():
    lay = {'tabs': ['a', 'b'], 'active': 'a'}
    out = B.dock(lay, 'b', 'top', 'a', ['a', 'b'])
    assert out['split'] == 'col' and B.leaves(out) == ['b', 'a']


# --- a running app -----------------------------------------------------------------------------------------------
@pytest.fixture(scope='module')
def app(tmp_path_factory):
    state = tmp_path_factory.mktemp('bench-state')
    host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    swaps = {}
    try:
        tp = toy.build(state)['13.51']
        swaps = toy.swaps(state)
    except Exception:
        tp = None
    demos.fixtures(state, tp)
    config = {'state': str(state), 'allow': ['debug'], 'read': ['/usr/bin', '/usr/lib', '/lib', str(state)],
              'write': [str(state / 'out')], 'swaps': swaps, 'toy': tp is not None, 'agent': 'mock', 'model': None, 'verbose': False}
    a = server.App(config)
    a._has_toy = tp is not None
    (a.workspaces.root / 'lib').mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / 'tools' / 'ninqlib' / 'examples' / 'lib' / 'epson.js', a.workspaces.root / 'lib' / 'epson.js')
    return a


def test_run_a_simple_bench(app):
    app.workspaces.write('simple', SCRIPT)
    out = app.run('simple', force=True)
    assert out['title'] == 'T' and out['problem'] is None
    assert out['tiles']['a']['kind'] == 'listing' and out['tiles']['a']['error'] is None
    assert out['tiles']['c']['kind'] == 'table'
    assert out['tiles']['a']['evidence']['basis'] == 'static'


def test_mutate_select_writes_into_script(app):
    app.workspaces.write('sel', SCRIPT)
    app.run('sel', force=True)
    app.mutate('sel', {'op': 'select', 'id': 'c', 'value': {'name': 'dispatch'}}, actor='person')
    assert B.read_state(app.workspaces.read('sel'))[0]['selection']['c'] == {'name': 'dispatch'}


def test_mutate_dock_and_close_write_layout(app):
    app.workspaces.write('lay', SCRIPT)
    app.run('lay', force=True)
    app.mutate('lay', {'op': 'close', 'id': 'c'}, actor='person')
    assert 'c' in B.read_state(app.workspaces.read('lay'))[0]['closed']
    app.mutate('lay', {'op': 'openTile', 'id': 'c'}, actor='person')
    assert 'c' not in (B.read_state(app.workspaces.read('lay'))[0].get('closed') or [])


# --- presets -----------------------------------------------------------------------------------------------------
def preset_ids():
    return sorted(p.stem for p in PRESETS.glob('*.js'))


def test_there_are_presets_in_each_group():
    groups = {p[0] for p in preset_ids()}
    assert groups >= set('abcdefgh')


@pytest.mark.parametrize('pid', preset_ids())
def test_every_preset_runs(app, pid):
    needs_toy = pid in ('e-crash', 'f-versions', 'f-project')
    needs_debug = pid == 'e-debugger'
    if needs_toy and not app._has_toy:
        pytest.skip('needs the toy driver')
    if needs_debug and not shutil.which('gdb'):
        pytest.skip('needs gdb')
    app.create(pid.split('-', 1)[1], preset=pid)
    out = app.run(pid.split('-', 1)[1], force=True)
    assert out['problem'] is None, f'{pid}: {out["problem"]}'
    bad = {tid: t['error'] for tid, t in out['tiles'].items() if t['error']}
    assert not bad, f'{pid} tiles errored: {bad}'
    assert out['tiles'], f'{pid} made no tiles'


# --- eval --------------------------------------------------------------------------------------------------------
def test_eval_returns_last_expression(app):
    app.workspaces.write('ev', SCRIPT)
    out = app.runner('ev').eval(app.workspaces.read('ev'), "b.fn('crc16').info()")
    assert out.get('error') is None
    assert out['value']['name'] == 'crc16'


def test_eval_can_add_a_tile(app):
    app.workspaces.write('ev2', SCRIPT)
    app.run('ev2', force=True)
    out = app.runner('ev2').eval(app.workspaces.read('ev2'),
                                 "workspace.addTile('d', \"b.fn('dispatch').il('hlil').as(ui.listing())\", { dock: 'right' })")
    assert out.get('error') is None
    assert ('script', 'ev2') in out['changed']
    assert 'd' in {t['key'] for t in B.read_state(app.workspaces.read('ev2'))[1]['tiles']['items']}
    assert app.run('ev2', force=True)['tiles']['d']['kind'] == 'listing'


def test_eval_variables_are_in_scope(app):
    app.workspaces.write('ev3', SCRIPT)
    out = app.runner('ev3').eval(app.workspaces.read('ev3'), "b.fns().count()")   # 'b', the binary, is declared in the script
    assert out.get('error') is None and isinstance(out['value'], int)


# --- the agent (mock provider) -----------------------------------------------------------------------------------
def test_mock_agent_runs_code_and_reports(app):
    app.workspaces.write('ag', SCRIPT)
    app.run('ag', force=True)
    app.agent.send("```js\nb.fns().count()\n```", 'ag', mode='ask')
    app.agent.thread.join(timeout=30)
    kinds = [e['kind'] for e in app.agent.log]
    assert 'eval' in kinds and 'result' in kinds
    result = next(e for e in app.agent.log if e['kind'] == 'result')
    assert isinstance(result['result']['value'], int)


def test_js_mode_runs_as_the_person(app):
    app.workspaces.write('ag2', SCRIPT)
    app.agent.workspace = 'ag2'
    app.agent.send("b.fn('crc16').info().name", 'ag2', mode='js')
    result = [e for e in app.agent.log if e['kind'] == 'result'][-1]
    assert result['result']['value'] == 'crc16' and result['by'] == 'person'


# --- the HTTP server ---------------------------------------------------------------------------------------------
@pytest.fixture(scope='module')
def http(app):
    holder = {}
    ready = threading.Event()

    def on_ready(httpd, a):
        holder['httpd'] = httpd
        ready.set()

    config = dict(app.config)
    t = threading.Thread(target=lambda: server.serve(config, '127.0.0.1', 0, on_ready), daemon=True)
    t.start()
    ready.wait(10)
    port = holder['httpd'].server_address[1]
    yield f'http://127.0.0.1:{port}'
    holder['httpd'].shutdown()


def api(base, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method,
                                 headers={'content-type': 'application/json'} if data else {})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read())


def test_http_serves_the_page(http):
    with urllib.request.urlopen(http + '/', timeout=10) as resp:
        body = resp.read().decode()
    assert 'id="dock"' in body and 'app.js' in body


def test_http_info_lists_presets_and_agent(http):
    status, info = api(http, 'GET', '/api/info')
    assert status == 200
    assert any(p['id'] == 'a-tour' for p in info['presets'])
    assert info['agent']['provider'] == 'mock' and info['agent']['ready'] is True


def test_http_create_run_and_mutate(http):
    status, made = api(http, 'POST', '/api/workspaces', {'name': 'viahttp', 'preset': 'b-cfg'})
    assert status == 200 and made['name'] == 'viahttp'
    status, out = api(http, 'GET', '/api/ws/viahttp')
    assert status == 200 and out['tiles']
    status, out = api(http, 'POST', '/api/ws/viahttp/state', {'op': 'select', 'id': 'graph', 'value': {'id': '0x0'}})
    assert status == 200
    status, out = api(http, 'GET', '/api/ws/viahttp')
    assert out['state']['selection']['graph'] == {'id': '0x0'}


def test_http_eval(http):
    api(http, 'POST', '/api/workspaces', {'name': 'evalhttp', 'source': SCRIPT})
    status, out = api(http, 'POST', '/api/ws/evalhttp/eval', {'code': "bin('demo:proto').fns().count()"})
    assert status == 200 and isinstance(out['value'], int)


def test_http_events_report_a_change(http):
    api(http, 'POST', '/api/workspaces', {'name': 'evts', 'source': SCRIPT})
    _, before = api(http, 'GET', '/api/info')
    api(http, 'POST', '/api/ws/evts/state', {'op': 'select', 'id': 'c', 'value': {'name': 'main'}})
    status, out = api(http, 'GET', f'/api/events?since={before["seq"]}')
    assert status == 200
    assert any(e['type'] == 'state' and e['name'] == 'evts' and e['changed'] == ['selection.c'] for e in out['events'])


# --- the store (js/store.js, the same file the page runs) ------------------------------------------------------------
def store(name, *args):
    return B.tools().store(name, *args)


NAV0 = {'fn': None, 'address': None, 'back': [], 'forward': []}


def test_nav_moves_and_jumps():
    s = {'nav': dict(NAV0)}
    s = store('reduce', s, {'type': 'nav/goto', 'fn': 'a', 'address': '0x10'})
    assert s['nav']['back'] == []                                   # the first place is not a jump from anywhere
    s = store('reduce', s, {'type': 'nav/goto', 'address': '0x14'})
    assert s['nav']['fn'] == 'a' and s['nav']['back'] == []         # inside a function: a cursor move
    s = store('reduce', s, {'type': 'nav/goto', 'fn': 'b'})
    assert s['nav'] == {'fn': 'b', 'address': None, 'back': [{'fn': 'a', 'address': '0x14'}], 'forward': []}
    s = store('reduce', s, {'type': 'nav/back'})
    assert (s['nav']['fn'], s['nav']['address'], s['nav']['forward']) == ('a', '0x14', [{'fn': 'b', 'address': None}])
    s = store('reduce', s, {'type': 'nav/forward'})
    assert s['nav']['fn'] == 'b' and s['nav']['forward'] == []


def test_slice_reducers_run_from_their_source():
    slices = {'marks': {'initial': [], 'reducers': {'add': '(s, a) => [...s, a.address]', 'clear': 'function() { return [] }'}}}
    s = store('reduce', {}, {'type': 'marks/add', 'address': '0x1'}, slices)
    s = store('reduce', s, {'type': 'marks/add', 'address': '0x2'}, slices)
    assert s['marks'] == ['0x1', '0x2']
    assert store('reduce', s, {'type': 'marks/clear'}, slices)['marks'] == []
    with pytest.raises(Exception, match="no reducer 'nope'"):
        store('reduce', s, {'type': 'marks/nope'}, slices)


def test_diff_and_touches():
    a = {'nav': {'fn': 'a', 'address': '0x1', 'back': []}, 'selection': {'t': {'name': 'x'}}}
    b = {'nav': {'fn': 'a', 'address': '0x2', 'back': []}, 'selection': {'t': {'name': 'x'}}, 'marks': ['0x2']}
    changed = store('diff', a, b)
    assert sorted(changed) == ['marks', 'nav.address']
    assert store('touches', changed, ['nav.fn']) == []                       # the script read only the function
    assert store('touches', changed, ['nav']) == ['nav.address']             # …or the whole cursor
    assert store('touches', changed, ['marks.0']) == ['marks']               # arrays change as a whole


def test_templates_are_filled_with_the_event_and_the_state():
    tpl = {'type': 'nav/goto', 'fn': {'__state': 'nav.fn'}, 'address': {'__ev': 'address'}}
    assert store('fill', tpl, {'address': '0x9'}, {'nav': {'fn': 'f'}}) == {'type': 'nav/goto', 'fn': 'f', 'address': '0x9'}
    merged = store('fill', {'type': 'x/y', '__merge': {'__ev': ''}}, {'name': 'n', 'size': 3}, {})
    assert merged == {'name': 'n', 'size': 3, 'type': 'x/y'}


def test_persistable_keeps_initials_and_memory_slices_out():
    slices = {'marks': {'initial': [], 'reducers': {}}, 'hover': {'initial': None, 'reducers': {}, 'persist': False}}
    out = store('persistable', {'nav': dict(NAV0), 'marks': [], 'hover': '0x1', 'params': {'a': 1}}, slices)
    assert out == {'kept': {'params': {'a': 1}}, 'memory': {'hover': '0x1'}}


def test_docking_does_not_invent_a_closed_list():
    lay = {'split': 'row', 'sizes': [50, 50], 'children': [{'tabs': ['a'], 'active': 'a'}, {'tabs': ['b'], 'active': 'b'}]}
    s = store('reduce', {'layout': lay}, {'type': 'layout/dock', 'id': 'a', 'where': 'tab', 'target': 'b'}, {}, {'ids': ['a', 'b']})
    assert 'closed' not in s and s['layout'] == {'tabs': ['b', 'a'], 'active': 'a'}


# --- the script side: reads, bindings, slices, handlers, effects ----------------------------------------------------
STORE_SCRIPT = """// store
import { ui } from 'ninq/ui'
const proto = bin('demo:proto')
const marks = ui.slice('marks', { initial: [], reducers: { toggle: (l, a) => l.includes(a.address) ? l.filter(x => x !== a.address) : [...l, a.address] } })
const hover = ui.slice('hover', { initial: null, reducers: { set: (s, a) => a.address }, persist: false })
ui.keys({ b: s => marks.toggle({ address: s.nav.address }) })
ui.effect('nav/goto', a => a.fn || !a.address ? a : { ...a, fn: proto.at(a.address).name })
ui.effect('hover/set', a => a.address === '0xdead' ? null : a)
const size = param.slider('size', { value: 16, min: 8, max: 64 })
export default ui.bench('Store', s => {
  const fn = proto.fn(s.nav.fn || 'rx_byte')
  return {
    code: fn.il('hlil').as(ui.listing({ sync: true, on: { dblclick: e => marks.toggle({ address: e.address }) } })),
    asm: fn.il('asm').as(ui.listing({ marks: ui.bind('marks') })),
    head: proto.bytes(fn.info().pick('address'), size.value).as(ui.hex()),
    list: ui.table().of(ui.bind('marks')),
  }
})
"""


@pytest.fixture()
def store_ws(app):
    name = f'store{time.time_ns() % 10**9}'
    app.workspaces.write(name, STORE_SCRIPT)
    return name


def test_a_run_reports_reads_binds_slices_keys_effects(app, store_ws):
    out = app.run(store_ws, force=True)
    assert out['problem'] is None, out['problem']
    assert not {k: t['error'] for k, t in out['tiles'].items() if t['error']}
    assert out['reads'] == ['nav.fn', 'params.size']
    assert set(out['binds']) == {'marks', 'nav'}
    assert set(out['slices']) == {'marks', 'hover'} and out['slices']['hover']['persist'] is False
    assert out['keys']['b'] == [{'address': {'__state': 'nav.address'}, 'type': 'marks/toggle'}]
    assert out['effects'] == ['nav/goto', 'hover/set']
    code = out['tiles']['code']
    assert code['opts']['on']['dblclick'] == [{'address': {'__ev': 'address'}, 'type': 'marks/toggle'}]
    assert code['context']['function'] == 'rx_byte' and 'frame_done' in code['context']['calls']
    assert out['tiles']['list']['bound'] == 'marks' and out['tiles']['list']['value'] is None
    assert out['state']['marks'] == [] and out['state']['nav']['fn'] is None


def test_a_cursor_move_does_not_run_the_script_but_a_jump_does(app, store_ws):
    app.run(store_ws, force=True)
    first = app.dispatch(store_ws, {'type': 'nav/goto', 'fn': 'rx_byte', 'address': '0x13b4'})
    assert first['rerun'] and first['reason'] == ['nav.fn']                  # from nothing to rx_byte
    inside = app.dispatch(store_ws, {'type': 'nav/goto', 'address': '0x13b7', 'fn': 'rx_byte'})
    assert inside['changed'] == ['nav.address'] and not inside['rerun'] and 'bench' not in inside
    jump = app.dispatch(store_ws, {'type': 'nav/goto', 'fn': 'crc16'})
    assert jump['rerun'] and jump['bench']['tiles']['code']['context']['function'] == 'crc16'
    param = app.dispatch(store_ws, {'type': 'params/set', 'name': 'size', 'value': 32})
    assert param['rerun'] and param['reason'] == ['params.size']


def test_slices_are_written_into_the_script_unless_kept_in_memory(app, store_ws):
    app.run(store_ws, force=True)
    out = app.dispatch(store_ws, [{'type': 'marks/toggle', 'address': '0x1'}, {'type': 'hover/set', 'address': '0x2'}])
    assert set(out['changed']) == {'marks', 'hover'} and not out['rerun']
    saved, _ = B.read_state(app.workspaces.read(store_ws))
    assert saved['marks'] == ['0x1'] and 'hover' not in saved            # persist: false stays in memory
    assert app.state_now(store_ws)['hover'] == '0x2'


def test_effects_run_on_the_server_before_the_reducers(app, store_ws):
    app.run(store_ws, force=True)
    out = app.dispatch(store_ws, {'type': 'nav/goto', 'address': '0x13b4'})    # no fn: the effect finds it
    assert out['state']['nav']['fn'] == 'rx_byte'
    dropped = app.dispatch(store_ws, {'type': 'hover/set', 'address': '0xdead'})
    assert dropped['changed'] == []                                           # the effect returned nothing


def test_undo_and_redo_restore_the_state_and_the_log_says_who(app, store_ws):
    app.run(store_ws, force=True)
    app.dispatch(store_ws, {'type': 'marks/toggle', 'address': '0x1'})
    app.dispatch(store_ws, {'type': 'marks/toggle', 'address': '0x2'})
    assert app.undo(store_ws)['state']['marks'] == ['0x1']
    assert app.undo(store_ws, redo=True)['state']['marks'] == ['0x1', '0x2']
    hist = app.history(store_ws).list()
    assert [h['kind'] for h in hist[:4]] == ['redo', 'undo', 'do', 'do'] and all(h['by'] == 'person' for h in hist[:4])
    reopened = server.History(app.history(store_ws).path)                     # the log survives a restart
    assert reopened.counts() == app.history(store_ws).counts()


def test_impure_reducers_are_refused_with_a_reason(app):
    app.workspaces.write('impure', """import { ui } from 'ninq/ui'
const limit = 5
ui.slice('x', { initial: [], reducers: { add: (s, a) => [...s, a].slice(-limit) } })
export default ui.bench('x', { n: ui.note('x') })
""")
    out = app.run('impure', force=True)
    assert "uses 'limit'" in out['problem'] and 'no variables of the script' in out['problem']


def test_add_tile_goes_into_a_function_bench(app, store_ws):
    app.mutate(store_ws, {'op': 'addTile', 'id': 'cfg', 'expr': 'fn.cfg().as(ui.graph())'})
    src = app.workspaces.read(store_ws)
    assert 'list: ui.table().of(ui.bind(\'marks\')), cfg: fn.cfg().as(ui.graph())' in src.replace('\n', '').replace('    ', '')
    out = app.run(store_ws, force=True)
    assert out['tiles']['cfg']['kind'] == 'graph' and out['tiles']['cfg']['error'] is None


def test_the_agent_dispatches_through_eval(app, store_ws):
    app.run(store_ws, force=True)
    out = app.runner(store_ws).eval(app.workspaces.read(store_ws), "dispatch(ui.nav.goto({ fn: 'crc16' })); workspace.state().nav.fn")
    assert out.get('error') is None and out['value'] == 'crc16'
    assert app.history(store_ws).list()[0]['by'] == 'agent'
    out = app.runner(store_ws).eval(app.workspaces.read(store_ws), 'workspace.undo(); workspace.state().nav.fn')
    assert out['value'] is None


def test_http_dispatch_undo_history_and_the_store_file(http):
    api(http, 'POST', '/api/workspaces', {'name': 'httpstore', 'source': STORE_SCRIPT})
    api(http, 'GET', '/api/ws/httpstore')
    status, out = api(http, 'POST', '/api/ws/httpstore/dispatch', {'actions': [{'type': 'marks/toggle', 'address': '0x5'}], 'client': 'c1'})
    assert status == 200 and out['changed'] == ['marks'] and out['rerun'] is False and out['history'] == {'undo': 1, 'redo': 0}
    status, out = api(http, 'POST', '/api/ws/httpstore/undo', {'client': 'c1'})
    assert status == 200 and out['state']['marks'] == []
    status, out = api(http, 'GET', '/api/ws/httpstore/history')
    assert [h['kind'] for h in out['history']][:2] == ['undo', 'do']
    status, out = api(http, 'POST', '/api/ws/httpstore/dispatch', {'actions': [{'type': 'nope/x'}]})
    assert status == 400 and "No slice 'nope'" in out['error']
    with urllib.request.urlopen(http + '/static/store.js', timeout=10) as resp:
        assert b'global.NinqStore' in resp.read()


# --- in a browser (skipped without Playwright and Chromium) ------------------------------------------------------------
def test_browser_cursor_keys_calls_and_dock(http):
    sync_api = pytest.importorskip('playwright.sync_api')
    api(http, 'POST', '/api/workspaces', {'name': 'browsernav', 'preset': 'b-navigate'})
    replies, errors = [], []
    with sync_api.sync_playwright() as p:
        try:
            browser = p.chromium.launch(args=['--no-sandbox'])
        except Exception as exc:
            pytest.skip(f'no browser: {exc}')
        page = browser.new_page(viewport={'width': 1600, 'height': 960})
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('response', lambda r: replies.append(r) if '/dispatch' in r.url else None)

        def reply():
            page.wait_for_timeout(700)
            return replies[-1].json()

        page.goto(f'{http}/#browsernav', wait_until='domcontentloaded')
        page.wait_for_selector('.tile[data-tile="asm"] .ln', timeout=30000)
        page.query_selector_all('.tile[data-tile="asm"] .ln')[3].click()
        assert reply()['rerun'] is False                                          # the cursor starts in rx_byte
        line = page.query_selector_all('.tile[data-tile="asm"] .ln')[8]
        at = line.query_selector('.ad').inner_text().strip()
        line.click()
        page.wait_for_function(f"document.querySelector('.tile[data-tile=\"asm\"] .ln.cur .ad')?.textContent.trim() === '{at}'", timeout=3000)
        out = reply()
        assert out['rerun'] is False and 'bench' not in out                     # inside rx_byte: drawn by the page
        assert page.query_selector('.tile[data-tile="code"] .ln.cur') and page.query_selector('.tile[data-tile="bytes"] .b.cur')
        page.keyboard.press('b')                                                  # a key of the script's own slice
        page.wait_for_selector('.tile[data-tile="marks"] tbody tr', timeout=3000)
        call = page.query_selector('.tile[data-tile="code"] .call')
        call.click()
        name = call.get_attribute('data-call')
        page.wait_for_function(f"document.querySelector('.tab[data-tile=\"code\"]').textContent.includes('{name}')", timeout=15000)
        page.keyboard.press('Alt+ArrowLeft')
        page.wait_for_function("document.querySelector('.tab[data-tile=\"code\"]').textContent.includes('rx_byte')", timeout=15000)
        src, dst = page.query_selector('.tab[data-tile="cursor"]').bounding_box(), page.query_selector('.group[data-active="asm"]').bounding_box()
        page.mouse.move(src['x'] + 20, src['y'] + 10); page.mouse.down()
        page.mouse.move(src['x'] + 60, src['y'] + 90, steps=6)
        page.mouse.move(dst['x'] + dst['width'] / 2, dst['y'] + dst['height'] * 0.9, steps=12)
        page.mouse.up()
        assert reply()['rerun'] is False
        browser.close()
    state, _ = B.read_state(api(http, 'GET', '/api/ws/browsernav')[1]['script'])
    assert state['marks'] and state['nav']['fn'] == 'rx_byte' and 'cursor' in B.leaves(state['layout'])
    assert not errors, errors


def test_named_cursors_move_on_their_own(app):
    app.create('sides', preset='b-side-by-side')
    out = app.run('sides', force=True)
    # the script reads nothing of the state: each side's tiles are builders that read their own cursor
    assert out['reads'] == [] and set(out['binds']) == {'left', 'right'}
    assert out['tiles']['left_code']['reads'] == ['left.fn'] and out['tiles']['right_hex']['reads'] == ['right.fn']
    assert out['state']['left']['fn'] == 'ParseTlvRecord' and out['state']['right']['fn'] == 'ParseExtRecord'
    move = app.dispatch('sides', {'type': 'left/goto', 'fn': 'ParseTlvRecord', 'address': '0x1200'})
    assert move['changed'] == ['left.address'] and not move['rerun']
    jump = app.dispatch('sides', {'type': 'right/goto', 'fn': 'CopyAttr'})
    assert jump['rerun'] == 'tiles' and sorted(jump['rebuilt']) == ['right_asm', 'right_code', 'right_hex']
    assert jump['tiles']['right_code']['title'] == 'CopyAttr()' and 'left_code' not in jump['tiles']
    assert app.runner('sides').tiles['left_code']['title'] == 'ParseTlvRecord()' and jump['state']['left']['address'] == '0x1200'
    back = app.dispatch('sides', {'type': 'right/back'})
    assert back['state']['right']['fn'] == 'ParseExtRecord'


def test_look_colors_are_state_and_checked(app):
    s = store('reduce', {}, {'type': 'look/set', 'palette': 'okabe', 'names': True})
    s = store('reduce', s, {'type': 'look/color', 'id': 'code', 'color': 'amber'})
    assert s['look'] == {'palette': 'okabe', 'names': True, 'colors': {'code': 'amber'}}
    s = store('reduce', s, {'type': 'look/set', 'palette': None})
    assert 'palette' not in s['look']
    app.create('colors', preset='b-side-by-side')
    out = app.run('colors', force=True)
    assert out['look'] == {'by': 'cursor', 'names': True}
    assert out['slices']['left']['color'] == 'blue' and out['slices']['right']['color'] == 'amber'
    r = app.dispatch('colors', {'type': 'look/color', 'id': 'left_code', 'color': 'pink'})
    assert not r['rerun'] and B.read_state(app.workspaces.read('colors'))[0]['look'] == {'colors': {'left_code': 'pink'}}
    app.workspaces.write('badcolor', "import { ui } from 'ninq/ui'\nexport default ui.bench('x', { n: ui.note('x', { color: 'chartreuse' }) })\n")
    assert 'is not a color' in app.run('badcolor', force=True)['problem']


# --- tiles built alone, selectors, tiles reading tiles ----------------------------------------------------------------
def wait_for(cond, timeout=30.0):
    end = time.time() + timeout
    while time.time() < end:
        if cond(): return True
        time.sleep(0.1)
    return False


def test_body_is_the_same_with_or_without_a_state_call():
    with_state = B.write_state(SCRIPT, {'selection': {'c': {'name': 'main'}}})
    assert B.body(with_state) == B.body(SCRIPT) == SCRIPT


def test_reads_are_compacted():
    reads = ['nav.fn', 'tiles.fns.0', 'tiles.fns.1', 'tiles.fns.length'] + [f'marks.{i}' for i in range(12)]
    assert B.compact(reads) == {'nav.fn', 'tiles.fns', 'marks'}


def test_builders_are_built_again_alone(app):
    app.create('sheet', preset='b-spreadsheet')
    out = app.run('sheet', force=True)
    assert not out['problem'] and out['reads'] == []
    t = out['tiles']
    assert t['summary']['reads'] == ['derived.big', 'derived.share', 'min', 'tiles.fns'] and t['code']['reads'] == ['nav.fn']
    assert t['summary']['value']['threshold'] == 64 and t['big']['bound'] == 'derived.big'
    assert [x['name'] for x in out['selectors']] == ['big', 'share'] and 'f.size >= s.min' in out['selectors'][0]['src']
    more = app.dispatch('sheet', {'type': 'min/more'})
    assert more['rerun'] == 'tiles' and more['rebuilt'] == ['summary'] and more['tiles']['summary']['value']['threshold'] == 128
    jump = app.dispatch('sheet', {'type': 'nav/goto', 'fn': 'main'})
    assert jump['rerun'] == 'tiles' and sorted(jump['rebuilt']) == ['calls', 'code'] and jump['tiles']['code']['title'] == 'main()'
    assert out['store']['tiles']['summary']['built'].startswith('builder') and out['store']['selectors'] == {'big': {'runs': 'page + server'}, 'share': {'runs': 'page + server'}}


def test_selectors_run_from_their_source():
    sel = [{'name': 'big', 'src': 's => s.tiles.fns.filter(f => f.size >= s.min).map(f => f.name)'},
           {'name': 'n', 'src': 's => s.derived.big.length'}]
    view = store('derive', {'min': 50}, sel, {'fns': [{'name': 'a', 'size': 10}, {'name': 'b', 'size': 60}]})
    assert view['derived'] == {'big': ['b'], 'n': 1}


def test_tiles_that_read_each_other_are_a_cycle(app):
    app.workspaces.write('cycle', "import { ui } from 'ninq/ui'\nexport default ui.bench('c', { a: s => ({ x: s.tiles.b }), b: s => ({ y: s.tiles.a }), ok: s => 1 })\n")
    out = app.run('cycle', force=True)
    assert 'read each other' in (out['tiles']['a']['error'] or '') + (out['tiles']['b']['error'] or '')
    assert out['tiles']['ok']['value'] == 1


def test_a_budget_leaves_tiles_for_the_worker(app):
    app.create('later', preset='b-navigate')
    app.budget = 0.0
    try:
        out = app.run('later', force=True)
        assert out['pending'] and all(out['tiles'][i]['status'] == 'loading' for i in out['pending'])
        r = app.runner('later')
        assert wait_for(lambda: all(t['status'] == 'done' for t in r.tiles.values()))
        seen = [e for e in app.since(0)['events'] if e['type'] == 'tiles' and e['name'] == 'later']
        assert seen and seen[-1]['gen'] == r.gen
    finally:
        app.budget = None


def test_newer_work_cancels_older_work(app):
    app.create('cancel', preset='b-navigate')
    app.run('cancel', force=True)
    r = app.runner('cancel')
    gen = r.gen
    r.bump()                                          # a newer request: work under the old generation stops at once
    with r.lock:
        left = r.work(['code', 'asm'], None, gen)
    assert left == ['code', 'asm'] and r.tiles['code']['status'] == 'stale'


def test_files_that_change_invalidate_their_tiles_everywhere(app):
    app.create('inv1', preset='b-navigate'); app.create('inv2', preset='b-spreadsheet')
    app.run('inv1', force=True); app.run('inv2', force=True)
    path = next(p for t in app.runner('inv1').tiles.values() for p in t.get('paths') or [])
    hit = app.after_apply(None, {path}, by='test')
    assert {'code', 'asm', 'flow', 'bytes'} <= set(hit['inv1']) and 'fns' in hit['inv2'] and 'big' not in hit['inv2']
    assert 'file:proto' in app.runner('inv2').tiles['fns']['tags'] and 'functions' in app.runner('inv2').tiles['fns']['tags']
    assert wait_for(lambda: all(t['status'] == 'done' for n in ('inv1', 'inv2') for t in app.runner(n).tiles.values()))


def test_prefetch_warms_without_changing_the_bench(app):
    app.create('pre', preset='b-navigate')
    app.run('pre', force=True)
    out = app.prefetch('pre', [{'type': 'nav/goto', 'fn': 'crc16'}])
    assert out['prefetch'] and 'nav.fn' in out['changed']
    time.sleep(1.0)
    assert app.state_now('pre')['nav']['fn'] == 'rx_byte' and app.runner('pre').tiles['code']['title'] == 'rx_byte()'
    assert not app.prefetch('pre', [{'type': 'nav/goto', 'fn': 'rx_byte'}])['prefetch']


# --- feeds, buttons, provenance --------------------------------------------------------------------------------------
FEED_SCRIPT = """// feed
import { ui } from 'ninq/ui'
const log = ui.feed('log', { max: 4 })
ui.producer(log, (emit, s) => { for (let i = 0; i < 6; i++) emit({ i, fn: s.nav.fn }) })
ui.cursor('nav', { fn: 'main' })
export default ui.bench('Feed', {
  btns: ui.buttons([{ feed: log }, { label: 'crc', do: ui.nav.goto({ fn: 'crc16' }) }, { label: 'here', do: s => ({ type: 'nav/goto', fn: s.nav.fn }) }]),
  log: ui.table().of(ui.bind('log')),
})
"""


def test_a_producer_emits_into_its_feed(app):
    app.workspaces.write('feed', FEED_SCRIPT)
    out = app.run('feed', force=True)
    assert not out['problem'] and out['producers'] == ['log'] and out['slices']['log']['feed']
    btns = out['tiles']['btns']['opts']['buttons']
    assert btns[0] == {'feed': 'log', 'label': 'log'} and btns[1]['actions'] == [{'type': 'nav/goto', 'fn': 'crc16'}]
    assert btns[2]['actions'] == [{'type': 'nav/goto', 'fn': {'__state': 'nav.fn'}}]
    app.dispatch('feed', {'type': 'feeds/start', 'name': 'log'})
    assert wait_for(lambda: (app.state_now('feed').get('running') or {}).get('log') == 'done')
    st = app.state_now('feed')
    assert [x['i'] for x in st['log']] == [2, 3, 4, 5] and st['log'][0]['fn'] == 'main'   # max: 4
    assert 'log' not in B.read_state(app.workspaces.read('feed'))[0]                  # kept in memory
    lines = app.history('feed').lines
    assert any(x['kind'] == 'event' and x['by'] == 'producer' for x in lines)
    # undo undoes the person's step only: the stream stays
    app.dispatch('feed', {'type': 'nav/goto', 'fn': 'crc16'})
    undone = app.undo('feed')
    assert undone['state']['nav']['fn'] == 'main' and len(undone['state']['log']) == 4


def test_buttons_check_their_feeds(app):
    app.workspaces.write('badbtn', "import { ui } from 'ninq/ui'\nexport default ui.bench('b', { b: ui.buttons([{ feed: 'nope' }]) })\n")
    assert "no feed 'nope'" in app.run('badbtn', force=True)['problem']


def test_blame_why_and_restore(app):
    app.create('prov', preset='b-navigate')
    app.run('prov', force=True)
    app.dispatch('prov', {'type': 'nav/goto', 'fn': 'crc16'}, by='agent', why='the checksum')
    first = len(app.history('prov').lines) - 1
    app.dispatch('prov', {'type': 'marks/toggle', 'fn': 'crc16', 'address': '0x1240'})
    app.dispatch('prov', {'type': 'nav/goto', 'fn': 'main'})
    blame = app.blame('prov', ['nav.fn', 'marks'])
    assert blame['nav.fn']['by'] == 'person' and blame['marks']['types'] == ['marks/toggle']
    back = app.restore('prov', first)
    assert back['state']['nav']['fn'] == 'crc16' and not back['state'].get('marks')
    assert app.history('prov').list(1)[0]['actions'] == [{'type': 'history/restore', 'n': first}]
    whys = [x.get('why') for x in app.history('prov').list(10)]
    assert 'the checksum' in whys
    assert app.undo('prov')['state']['nav']['fn'] == 'main'          # restoring is a step: it can be undone


def test_the_agent_says_why_through_eval(app):
    app.create('why', preset='b-navigate')
    out = app.runner('why').eval(app.workspaces.read('why'), "dispatch(ui.nav.goto({ fn: 'crc16' }), { why: 'look here' }); return workspace.blame('nav.fn')")
    assert out['value']['nav.fn']['why'] == 'look here' and out['value']['nav.fn']['by'] == 'agent'


# --- proposals and the project's shared state ---------------------------------------------------------------------------
def test_the_agent_proposes_on_a_copy(app):
    app.create('prop', preset='b-navigate')
    app.run('prop', force=True)
    b = app.propose('prop')
    assert b == 'prop.proposal' and 'prop.proposal' not in [w['name'] for w in app.workspaces.list()]
    app.dispatch(b, {'type': 'nav/goto', 'fn': 'crc16'}, by='agent', why='try this')
    p = app.proposal_of('prop')
    assert p['branch'] == b and any(c.startswith('nav') for c in p['changed']) and p['steps'] == 1 and not p['script'] and not p['behind']
    assert app.state_now('prop')['nav']['fn'] == 'rx_byte'
    assert app.proposal_of(b) == {'of': 'prop'}
    app.settle('prop', True)
    assert app.state_now('prop')['nav']['fn'] == 'crc16' and app.proposal_of('prop') is None
    assert app.history('prop').lines[-1]['op'] == 'accept' and not app.workspaces.exists(b)
    app.propose('prop')
    app.settle('prop', False)
    assert not app.workspaces.exists(b) and app.state_now('prop')['nav']['fn'] == 'crc16'


def test_the_mock_agent_proposes(app):
    app.create('mprop', preset='b-navigate')
    app.run('mprop', force=True)
    app.agent.send("eval: dispatch(ui.nav.goto({ fn: 'crc16' }))", 'mprop', mode='propose')
    assert wait_for(lambda: app.agent.status == 'idle')
    assert app.state_now('mprop.proposal')['nav']['fn'] == 'crc16' and app.state_now('mprop')['nav']['fn'] == 'rx_byte'
    app.settle('mprop', False)


def test_a_shared_cursor_moves_every_bench_that_declares_it(app):
    app.create('sh1', preset='b-shared-cursor'); app.create('sh2', preset='b-shared-cursor')
    app.run('sh1', force=True); app.run('sh2', force=True)
    app.dispatch('sh2', {'type': 'view/set', 'value': 'asm'})
    app.dispatch('sh1', {'type': 'proto/goto', 'fn': 'crc16'})
    assert app.project['proto']['fn'] == 'crc16' and 'proto' not in B.read_state(app.workspaces.read('sh1'))[0]
    assert app.state_now('sh2')['proto']['fn'] == 'crc16' and app.state_now('sh2')['view'] == 'asm'
    assert wait_for(lambda: app.runner('sh2').tiles['code']['title'] == 'crc16: asm' and app.runner('sh2').tiles['code']['status'] == 'done')
    assert app.runner('sh1').tiles['code']['title'] == 'crc16: hlil'


def test_http_prefetch_refresh_blame_restore_proposal(http):
    status, _ = api(http, 'POST', '/api/workspaces', {'name': 'hp', 'preset': 'b-navigate'})
    assert status == 200
    status, out = api(http, 'GET', '/api/ws/hp')
    assert status == 200 and out['rev'] == 0 and out['proposal'] is None
    status, out = api(http, 'POST', '/api/ws/hp/prefetch', {'actions': [{'type': 'nav/goto', 'fn': 'crc16'}]})
    assert status == 200 and out['prefetch']
    status, out = api(http, 'POST', '/api/ws/hp/dispatch', {'actions': [{'type': 'nav/goto', 'fn': 'crc16'}], 'why': 'over http'})
    assert out['rev'] == 1 and out['rerun'] == 'tiles'
    status, out = api(http, 'POST', '/api/ws/hp/refresh', {'ids': ['code']})
    assert status == 200 and out['refreshing'] == ['code']
    status, out = api(http, 'GET', '/api/ws/hp/blame?paths=nav.fn')
    assert out['nav.fn']['why'] == 'over http'
    status, out = api(http, 'GET', '/api/ws/hp/history')
    n = out['history'][0]['n']
    api(http, 'POST', '/api/ws/hp/dispatch', {'actions': [{'type': 'nav/goto', 'fn': 'main'}]})
    status, out = api(http, 'POST', '/api/ws/hp/restore', {'n': n})
    assert out['state']['nav']['fn'] == 'crc16'
    status, out = api(http, 'POST', '/api/ws/hp/proposal/accept')
    assert status == 400 and 'no proposal' in out['error']
    status, out = api(http, 'GET', '/api/project')
    assert status == 200 and 'state' in out


def test_a_tab_click_while_tiles_work_does_not_strand_them(app):
    """A dispatch makes newer work, so pending work stops; tiles still being worked out must be worked out again,
    or they stay 'loading' forever (an early click on a tab or a row did that)."""
    app.workspaces.write('strand', """// t
import { ui } from 'ninq/ui'
const b = bin('demo:proto')
export default ui.bench('T', { a: b.fns().as(ui.table()), c: b.fn('crc16').il('hlil').as(ui.listing()) })
""")
    r = app.runner('strand')
    out = app.run('strand', force=True)
    with app.job_cv:                                       # as if the budget had run out: c is still being worked out
        app.jobs[:] = [j for j in app.jobs if j['name'] != 'strand']
    r.tiles['c'] = {**r.tiles['c'], 'status': 'loading', 'hash': 'pending'}
    r.last = {**r.last, 'tiles': r.tiles, 'pending': ['c']}
    app.dispatch('strand', [{'type': 'layout/activate', 'id': 'a'}])
    deadline = time.time() + 20
    while time.time() < deadline and r.tiles['c'].get('status') != 'done':
        time.sleep(0.1)
    assert r.tiles['c']['status'] == 'done' and r.tiles['c']['hash'] != 'pending'
