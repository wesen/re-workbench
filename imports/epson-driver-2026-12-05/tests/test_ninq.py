"""ninq on the toy driver: scripts in, answers and actions out.

The toy (tests/fixtures/ninq/toy) is built with the system C++ compiler into
a per-session state folder; tests that need gdb skip without it.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

for module in ('quickjs', 'lief', 'capstone', 'z3', 'pycparser'):
    pytest.importorskip(module)
if not shutil.which('c++') or sys.platform == 'darwin':
    pytest.skip('the toy driver is built for Linux with c++', allow_module_level=True)

ROOT = Path(__file__).resolve().parents[1]
NINQ = ROOT / 'tools' / 'ninq.py'
EXAMPLES = ROOT / 'tools' / 'ninqlib' / 'examples'
needs_gdb = pytest.mark.skipif(not shutil.which('gdb'), reason='gdb is not installed')


@pytest.fixture(scope='session')
def state(tmp_path_factory):
    folder = tmp_path_factory.mktemp('ninq-state')
    done = subprocess.run([sys.executable, str(NINQ), 'toy', '--state', str(folder)], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    return folder


def ninq(state, *argv, cwd=None):
    done = subprocess.run([sys.executable, str(NINQ), *argv, '--state', str(state)], capture_output=True, text=True, cwd=cwd, timeout=300)
    return done.returncode, done.stdout, done.stderr


def reports(text):
    """Each report() prints one JSON value; read them back in order."""
    out, decoder, i = [], json.JSONDecoder(), 0
    while i < len(text):
        if text[i].isspace(): i += 1; continue
        value, i = decoder.raw_decode(text, i)
        out.append(value)
    return out


def run(state, tmp_path, source, *more, name='main.js'):
    script = tmp_path / name
    script.write_text(source)
    code, out, err = ninq(state, 'run', str(script), '--toy', *more)
    assert code == 0, err or out
    return reports(out), err


SKIP = "const tool = bin('epson:rastertoescpII'); const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()');\n"
READS = "skip.calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any))"


# --- the language -----------------------------------------------------------------------------------------------
def test_operators_in_recorded_lambdas(state, tmp_path):
    [rows], _ = run(state, tmp_path, SKIP + f"report({READS}.select(m => ({{k: m.key, apple: m.key.startsWith('com.') ? 1 : 0, late: m.address > 0x13c0 && m.key !== 'AutoCut', not: !m.key}})))")
    assert [r['k'] for r in rows][:2] == ['CopyMode', 'PageNumber']
    assert [r['apple'] for r in rows] == [0, 0, 0, 0, 1, 1]
    assert [r['late'] for r in rows] == [False, False, False, False, True, True]
    assert all(r['not'] is False for r in rows)


def test_template_literals(state, tmp_path):
    plain, recorded = run(state, tmp_path, "const n = 3\nreport([`a ${n} b`, `x${`y${n + 1}`}`, String.raw`q\\n${n}`])\n" + SKIP
                          + f"report({READS}.select(m => `${{m.key}}@${{m.address}}${{m.key === 'CopyMode' ? '!' : ''}}`).first())")[0]
    assert plain == ['a 3 b', 'xy4', 'q\\n3']
    assert recorded == 'CopyMode@0x1383!'


def test_report_prints_returns_and_keeps(state, tmp_path):
    source = SKIP + TYPES + f"""const n = report({READS}.count(), {{ name: 'reads', keep: true }})
report({{ n, doubled: n * 2, before: previous('reads') }})
report(skip.never(code.call('CFDictionaryGetValue'), {{ through: true }}))
emit.text('{tmp_path}/never.txt', 'not reported, so never written')"""
    (n, plain, verdict), err = run(state, tmp_path, source, '--apply', '--allow-write', str(tmp_path), name='keep.js')
    assert n == 6 and plain == {'n': 6, 'doubled': 12, 'before': None} and verdict['answer'] == 'no'
    assert not (tmp_path / 'never.txt').exists()
    assert 'Evidence:' in err and "report 1 (reads): static" in err and 'A1–A6' in err
    (_, again, _), _ = run(state, tmp_path, source, name='keep.js')
    assert again['before'] == 6


def test_plain_operators_stay_plain(state, tmp_path):
    [x], _ = run(state, tmp_path, "const a = [1, 2, 3]; report(a.filter(n => n > 1 && n !== 3).map(n => -n))")
    assert x == [-2]


@pytest.mark.parametrize('code, says', [
    (SKIP + 'skip.calees()', "Did you mean 'callees'"),
    (SKIP + "if (skip.size > 10) report(1)", "This 'if' decides now"),
    (SKIP + "tool.fns().select('name')", '.pick("name")'),
    ("const p = param.toggle('t', {value: true}); if (p) report(1)", 'Use its .value here'),
    (SKIP + "report(skip.il('pcode'))", 'pcode'),
])
def test_diagnostics(state, tmp_path, code, says):
    script = tmp_path / 'bad.js'
    script.write_text(code)
    status, out, err = ninq(state, 'run', str(script), '--toy')
    assert status != 0 and says in err, err


# --- the index and listings --------------------------------------------------------------------------------------
def test_whole_binary_questions(state, tmp_path):
    calls, refs, path = run(state, tmp_path, SKIP + """
report(tool.calls(code.call('CFDictionaryGetValue')).select(m => m.caller.name))
report(tool.refs(v.text('CopyMode')).select(r => r.fn))
report(tool.callgraph().from('main').to('CCFDictionary::GetValue*').paths({max: 1}))""")[0]
    assert 'CCFDictionary::GetValue(void const*, long long*)' in calls
    assert refs == ['CRasterToESCP::InitializeSkipPageSettings()']
    assert path[0][0] == 'main' and path[0][-1].startswith('CCFDictionary::GetValue')


def test_listings_and_arity(state, tmp_path):
    [hlil], _ = run(state, tmp_path, "report(bin('epson:rastertoescpII').fn('CCFDictionary::GetValue(void const*, long long*)').il('hlil').select(r => r.text))")
    assert '    CFDictionaryGetValue(load64((arg0 + 8)), arg1);' in hlil        # two arguments: known for imports
    [mlil], _ = run(state, tmp_path, SKIP + "report(skip.il('mlil').select(r => r.text))")
    assert any(t.startswith('CCFDictionary::GetValue(') and t.count(',') == 2 for t in mlil)    # three: from what the callee reads


# --- parameters and live re-runs ---------------------------------------------------------------------------------
def test_params_and_live(state, tmp_path):
    script = tmp_path / 'p.js'
    script.write_text("const ver = param.choice('version', ['13.50', '13.51'], {value: '13.51'})\n"
                      "report(bin(`epson:rastertoescpII@${ver.value}`).fn('CRasterToESCP::InitializeSkipPageSettings()').strings().first())")
    code, out, _ = ninq(state, 'params', str(script), '--toy')
    assert json.loads(out)[0]['choices'] == ['13.50', '13.51']
    done = subprocess.run([sys.executable, str(NINQ), 'live', str(script), '--toy', '--state', str(state)], input='{"version": "13.50"}\n{"version": "13.51"}\n',
                          capture_output=True, text=True, timeout=300)
    answers = [json.loads(l) for l in done.stdout.splitlines() if l.startswith('{')]
    firsts = [a['reports'][0] for a in answers]
    assert firsts[-2:] == ['PageNumber', 'CopyMode']


# --- annotations ------------------------------------------------------------------------------------------------
def test_annotations_dry_run_apply_undo(state, tmp_path):
    code = "const tool = bin('epson:rastertoescpII@13.50')\nreport(tool.fn('CRasterDataManager::GetPrintSetting()').rename('CRasterDataManager::Settings()', {by: 'test'}))"
    [proposed], err = run(state, tmp_path, code)
    assert proposed[0]['status'] == 'proposed' and 'Nothing was changed' in err
    script = tmp_path / 'a.js'
    script.write_text(code)
    status, out, err = ninq(state, 'run', str(script), '--toy', '--apply')
    assert status != 0 and 'write-db' in err                       # --apply alone is not enough
    [written], _ = run(state, tmp_path, code, '--apply', '--allow', 'write-db', name='a.js')
    assert written[0]['status'] == 'written'
    [name], _ = run(state, tmp_path, "report(bin('epson:rastertoescpII@13.50').at(0x1320).info().pick('name'))")
    assert name == 'CRasterDataManager::Settings()'
    _, text, _ = ninq(state, 'layer', 'epson:rastertoescpII@13.50', '--toy')
    assert 'CRasterDataManager::Settings()' in text and 'by=test' in text
    ninq(state, 'layer', 'epson:rastertoescpII@13.50', '--toy', '--undo')
    _, text, _ = ninq(state, 'layer', 'epson:rastertoescpII@13.50', '--toy')
    assert 'Settings()' not in text


def test_edit_policy(state, tmp_path):
    [results], _ = run(state, tmp_path, """
const tool = bin('epson:EPConvertManager')
report(edit(tool, {actor: {id: 'agent', kind: 'agent'}, policy: {apply: c => c.confidence >= 0.8, review: c => c.confidence >= 0.5}}, b => [
  b.fn('SendMessageToConvertManager').comment('dispatches by message id', {confidence: 0.9}),
  b.fn('ConvertManagerSetPrintingData').rename('SetShared', {confidence: 0.6}),
  b.fn('CERCMCopyMode::OnOperation(void*)').tag('maybe', {confidence: 0.1}),
]).map(r => r.status))""", '--allow', 'write-db')
    assert results == ['written', 'waiting for review', 'refused']


# --- types and where values come from -----------------------------------------------------------------------------
TYPES = """tool.types.declare(`struct CCFDictionary { void *vtable; CFDictionaryRef ref; };
  struct CRasterDataManager { struct CCFDictionary *setting; void *framework; };
  struct CRasterToESCP { char pad[0x28]; struct CRasterDataManager *data; int skip; };`)
"""


def test_types(state, tmp_path):
    layout, refs, field = run(state, tmp_path, SKIP + TYPES + """
report(tool.types.get('CRasterToESCP'))
report(tool.calls(code.call('CFDictionaryGetValue', v.field(v.arg(0), 'CCFDictionary.ref'), v.any)).count())
report(tool.fieldRefs('CRasterToESCP', 'skip').select(r => r.kind))""")[0]
    assert [f['offset'] for f in layout['fields']] == [0, 40, 48] and refs == 1 and field == ['write']


# --- actions -----------------------------------------------------------------------------------------------------
def test_gates(state, tmp_path):
    [actions], err = run(state, tmp_path, SKIP + f"""
const first = {READS}.first().key
const verdict = skip.never(code.call('CFDictionarySetValue'), {{through: true}})
report([
  emit.text('{tmp_path}/a.txt', 'a').requires(first === 'CopyMode'),
  emit.text('{tmp_path}/b.txt', 'b').requires(first === 'PageNumber'),
  emit.json('{tmp_path}/c.json', verdict).requires(verdict, {{atLeast: 'proved'}}),
])""")
    assert [a['status'] for a in actions] == ['would write', 'blocked', 'blocked']
    assert 'basis is static' in actions[2]['why']


def test_patch_verify_install_rollback(state, tmp_path):
    target = tmp_path / 'installed' / 'rastertoescpII'
    target.parent.mkdir()
    shutil.copy2(next(Path(state).glob('toy/*/13.51/rastertoescpII')), target)
    source = f"""const tool = bin('{target}')
const fix = patch(tool).at(tool.fn('CRasterToESCP::InitializeSkipPageSettings()')).ret(0)
  .verify(p => p.fn('CRasterToESCP::InitializeSkipPageSettings()').never(code.call('CFDictionaryGetValue'), {{through: true}}))
  .write('{tmp_path}/patched')
report(install(fix, {{to: '{target}'}}))"""
    before = target.read_bytes()
    [result], _ = run(state, tmp_path, source, '--allow-read', str(tmp_path), '--apply', '--allow-write', str(tmp_path), '--allow', 'install')
    assert result['status'] == 'installed' and target.read_bytes() != before
    code, out, err = ninq(state, 'rollback', '--last')
    assert code == 0 and target.read_bytes() == before


def test_emit_layout(state, tmp_path):
    shutil.copytree(EXAMPLES / 'lib', tmp_path / 'lib')
    [x], _ = run(state, tmp_path, f"""const {{ deriveSetb }} = require('./lib/epson')
const d = deriveSetb(bin('epson:ESCPLib'))
report({{ conflicts: d.conflicts.length, bytes: d.codec.encode({{ ABWPGamma: 220, ABWPContrast: 10 }}).hex(),
  py: emit.python('{tmp_path}/setb.py', d.codec, {{ name: 'setb' }}) }})""", '--apply', '--allow-write', str(tmp_path))
    assert x['conflicts'] == 1
    assert x['bytes'] == '1b7124000000736574620000000000000000000000dc000000000000000a00000000000000000000000000000000'
    assert x['py']['status'] == 'written' and 'setb' in (tmp_path / 'setb.py').read_text()


# --- evidence ------------------------------------------------------------------------------------------------------
@needs_gdb
def test_crash_report_and_origin(state, tmp_path):
    settings = tmp_path / 'settings.txt'
    settings.write_text('PageNumber=2\n')
    report_path = tmp_path / 'crash.ips'
    code, out, err = ninq(state, 'crash', '--toy', '--out', str(report_path), '--stdin', str(settings), '--',
                          'epson:rastertoescpII', 'epson:EPConvertManager', '--no-settings')
    assert code == 0, err
    frames, key, can = run(state, tmp_path, SKIP + TYPES + f"""
const crash = evidence.ips('{report_path}').bind(tool)
report(crash.thread('crashed').frames().select(f => f.fn))
report(crash.frame(2).match(code.call('CCFDictionary::GetValue', v.any, $.key, v.any)).key)
report(crash.frame(1).arg(0).canBe(0))""", '--allow-read', str(tmp_path))[0]
    assert frames[:3] == ['CFDictionaryGetValue', 'CCFDictionary::GetValue(void const*, long long*)', 'CRasterToESCP::InitializeSkipPageSettings()']
    assert key == 'CopyMode'
    assert can['answer'] == 'yes' and 'SendGetFilterParameterMessage' in can['how']


@needs_gdb
def test_debugger(state, tmp_path):
    settings = tmp_path / 'settings.txt'
    settings.write_text('PageNumber=2\n')
    [seen], _ = run(state, tmp_path, SKIP + f"""
report(debug(tool, {{args: ['epson:EPConvertManager'], stdin: '{settings}'}}, d => {{
  d.breakAt({READS})
  const out = []
  for (;;) {{ const s = d.continue(); if (s.reason !== 'breakpoint') return {{out, end: s.reason}}; out.push(s.value('key').text) }}
}}))""", '--allow', 'debug', '--allow-read', str(tmp_path))
    assert seen['out'][:2] == ['CopyMode', 'PageNumber'] and seen['end'] == 'exited'


def test_compare_versions(state, tmp_path):
    [rows], _ = run(state, tmp_path, "report(bin('epson:rastertoescpII@13.50').compare(bin('epson:rastertoescpII@13.51')).where(r => r.status !== 'same').select(r => r.fn))")
    assert rows == ['CRasterToESCP::InitializeSkipPageSettings()']


def test_project_links_and_paths(state, tmp_path):
    links, paths = run(state, tmp_path, """const d = project('epson:driver')
report(d.links().select(l => l.name))
report(d.callgraph().from('CRasterToESCP::PrintOut()').to('CERCMGetFilterParameter::OnOperation*').paths({max: 1}))""")[0]
    assert links == ['SendMessageToConvertManager']
    assert paths[0][-2:] == ['libEPConvertManager.so:SendMessageToConvertManager [link]', 'libEPConvertManager.so:CERCMGetFilterParameter::OnOperation(void*) [virtual]']


def test_fragments(state, tmp_path):
    shutil.copytree(EXAMPLES / 'lib', tmp_path / 'lib')
    reads, line, clash = run(state, tmp_path, """const { epson } = require('./lib/epson')
const tool = bin('epson:rastertoescpII').use(epson)
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
report(skip.reads())
report(skip.il('hlil').where(r => r.text.includes('<-')).first().text)
report(attempt(() => tool.use(fragment('mine').extend('Function', { reads: f => f.strings() }))))""")[0]
    assert reads[0] == 'CopyMode'
    assert '["CopyMode"]' in line and '<-' in line
    assert "both define Function.reads()" in clash['error']


def test_watch_keeps_answers(state, tmp_path):
    script = tmp_path / 'w.js'
    script.write_text("const tool = bin('epson:rastertoescpII')\nconst now = report({ sha: tool.sha256() }, { name: 'a', keep: true })\nreport(previous('a'))")
    first = ninq(state, 'watch', str(script), '--toy', '--once', '--swap', 'rastertoescpII=epson:rastertoescpII@13.50')[1]
    second = ninq(state, 'watch', str(script), '--toy', '--once')[1]
    a, b = reports(first), reports(second)
    assert b[1]['sha'] == a[0]['sha'] != b[0]['sha']


def test_mcp_server(state):
    lines = [
        {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 't', 'version': '0'}}},
        {'jsonrpc': '2.0', 'method': 'notifications/initialized'},
        {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/list'},
        {'jsonrpc': '2.0', 'id': 3, 'method': 'tools/call', 'params': {'name': 'ninq_run', 'arguments': {'script': SKIP + 'report(skip.strings().first())'}}},
        {'jsonrpc': '2.0', 'id': 4, 'method': 'tools/call', 'params': {'name': 'ninq_run', 'arguments': {'script': 'report(1)', 'allow': ['install']}}},
    ]
    done = subprocess.run([sys.executable, str(NINQ), 'serve', '--toy', '--state', str(state)], input=''.join(json.dumps(l) + '\n' for l in lines),
                          capture_output=True, text=True, timeout=300)
    replies = {r['id']: r for r in map(json.loads, done.stdout.splitlines())}
    assert replies[1]['result']['serverInfo']['name'] == 'ninq'
    assert {t['name'] for t in replies[2]['result']['tools']} == {'ninq_run', 'ninq_params', 'ninq_layer'}
    assert json.loads(replies[3]['result']['content'][0]['text']) == 'CopyMode'
    assert replies[4]['result']['isError'] and 'install' in replies[4]['result']['content'][0]['text']


@needs_gdb
def test_examples_outputs_are_current():
    """Every example runs, and prints what its Output blocks say (examples/capture.py writes them)."""
    done = subprocess.run([sys.executable, str(EXAMPLES / 'capture.py'), '--check'], capture_output=True, text=True, timeout=900)
    assert done.returncode == 0, done.stdout[-2000:] + done.stderr[-2000:]
