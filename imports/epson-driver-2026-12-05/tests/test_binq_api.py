"""binq from the outside: scripts, error messages, limits and permissions."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip('quickjs'), pytest.importorskip('lief'), pytest.importorskip('capstone'), pytest.importorskip('z3')
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import binq  # noqa: E402
from binqlib.host import Host  # noqa: E402

ESCP = Path('/Library/Printers/EPSON/InkjetPrinter2/Libraries/ESCPLib.framework/Versions/A/ESCPLib')
needs_epson = pytest.mark.skipif(not ESCP.exists(), reason='Epson driver not installed')
BIN = "const lib = bin('epson:ESCPLib').arch('arm64');\n"
GUIDE = next(ROOT.glob('ttmp/2026/12/01/EPSON-001*/reference/03-binq-guide*.md'))


def go(code, folder=None, **options):
    script = None
    if folder is not None:
        script = folder / 'main.js'
        script.write_text(code)
    host = Host(script, out=lambda s: None, **options)
    problem = host.execute(code, 'main.js')
    return host.reports, problem


def one(code, **options):
    reports, problem = go(code, **options)
    assert problem is None, problem
    return reports[0]


# --- error messages -------------------------------------------------------------------------
@needs_epson
@pytest.mark.parametrize('code, says', [
    ("lib.fn('CESCPRABWPSetting::SetGamma').stings()", "Function has no 'stings'. Did you mean 'strings'?"),
    ("lib.fn('SetGama').strings().run()", "No function matches 'SetGama'"),
    ("lib.fn('SetGamma').strings().run()", "'SetGamma' matches 2 functions"),
    ("bin('epson:ESCPLib').fn('f').info().run()", 'Choose a processor first'),
    ("bin('epson:ESCPLib').arch('mips').fn('f').info().run()", "has no 'mips' version"),
    ("lib.cls('CESCPRABWPSetting').fns('Set*').select(f => f.info().size + 1).run()", "can't be recorded"),
    ("lib.cls('CESCPRABWPSetting').fns('Set*').where(f => f.info().size === 1).run()", "The lambda always gives false"),
    ("lib.cls('CESCPRABWPSetting').fns('Set*').select(f => { f.info() }).run()", 'The lambda returned nothing'),
    ("lib.cls('CESCPRABWPSetting').fns('Set*').one().run()", 'Expected 1 row, found 8'),
    ("lib.cls('CESCPRABWPSeting').fns('Set*').run()", 'Closest classes: CESCPRABWPSetting'),
    ("for (const f of lib.fns('Set*')) {}", "isn't a JavaScript list yet"),
    ("`${lib.fn('SetGamma')}`", "isn't a plain value yet"),
    ("lib.fn('x').name = 3", "can't be changed"),
    ("bin('epson:ESCPLab').arch('arm64').info().run()", "Did you mean ESCPLib?"),
    ("lib.fn('CESCPRABWPSetting::SetGamma').strings().expect(['Gamma']).run()", 'Not as expected: [0] is "ABWPGamma"'),
    ("lib.fn('CESCPRABWPSetting::SetGamma').summarize(f => f.ret(), {inputs: {x: v.arg(7)}}).over({x: [1]}).run()", "The input 'x' is never read"),
    ("lib.fn('CESCPRABWPSetting::SetGamma').summarize(f => 3)", 'needs an effect'),
    ("lib.fn('CESCPRABWPSetting::SetGamma').find(v.any)", 'not an event pattern'),
])
def test_misuse_on_programs(code, says):
    reports, problem = go(BIN + code)
    assert problem and says in problem, problem


@pytest.mark.parametrize('code, says', [
    ("code.cal('x')", "code has no 'cal'. Did you mean 'call'?"),
    ("code.call('f', v.contians(1))", "Did you mean 'contains'?"),
    ("code.call('f', code.call('g'))", 'An event pattern was used where a value is needed'),
    ("$.x.iz(3)", "A pattern has no 'iz'"),
    ("struct({a: t.u33})", "t has no 'u33'"),
    ("struct({a: 4})", "Field 'a' needs a type"),
    ("codec.command('q', 'setb', {c: codec.i32be({min: -25, max: 25})}).encode({c: 80})", 'c = 80 is outside -25..25'),
    ("codec.command('q', 'setb', {c: codec.u8()}).encode({d: 1})", "This layout has no 'd'"),
    ("codec.layout({a: codec.u8()}).decode([1, 2])", 'Expected 1 bytes, found 2'),
    ("param.slider('x', {min: 0, max: 10, step: 2, value: 3})", 'x = 3 is not a step of 2'),
    ("param.choice('x', [1, 2], {value: 5})", "x = 5 isn't one of 1, 2"),
    ("fragment('f').extend('Function', {strings: f => 1})", 'would replace Function.strings()'),
    ("fragment('f').extend('Functoin', {})", "Did you mean 'Function'?"),
    ("sym.fn({rgb: 24}, c => c.rbg.add(1))", "Did you mean 'rgb'?"),
    ("await new Promise(() => {})", 'waits for something that never happens'),
    ("const x = ;", 'unexpected token'),
])
def test_misuse_without_programs(code, says):
    reports, problem = go(code)
    assert problem and says in problem, problem


def test_error_gives_the_script_line():
    _, problem = go("const a = 1\n\ncode.cal('x')\n")
    assert problem.endswith('at main.js:3'), problem
    # QuickJS does not know the line of a bare lookup: no line is better than a wrong one
    _, problem = go("const a = 1\n\nconst f = bin('x')\nf.name = 1\n\n")
    assert 'main.js' not in problem, problem


# --- the sandbox -------------------------------------------------------------------------------
@pytest.mark.parametrize('name', ['__host', '__live', 'std', 'os', 'process', 'fetch', 'XMLHttpRequest', 'scriptArgs', 'print'])
def test_no_abilities_by_default(name):
    assert one(f"report(typeof globalThis['{name}'])") == 'undefined'


@pytest.mark.parametrize('path', ['/etc/hosts', '/Library/Printers/../../etc/hosts', 'tests/../../../../../etc/hosts', '~/.ssh/id_rsa'])
def test_files_outside_allowed_folders(path):
    _, problem = go(f"report(doc.text('{path}').value())")
    assert problem and 'is not allowed' in problem


def test_links_do_not_escape(tmp_path):
    (tmp_path / 'in').mkdir()
    (tmp_path / 'secret.txt').write_text('secret')
    os.symlink(tmp_path / 'secret.txt', tmp_path / 'in/link.txt')
    _, problem = go(f"report(doc.text('{tmp_path}/in/link.txt').value())", read=[tmp_path / 'in'])
    assert 'is not allowed' in problem


def test_reading_can_be_allowed(tmp_path):
    (tmp_path / 'a.json').write_text('{"x": [1, 2]}')
    assert one(f"report(doc.json('{tmp_path}/a.json').at('x', 1).value())", read=[tmp_path]) == 2


def test_require_stays_in_the_script_folder(tmp_path):
    (tmp_path / 'lib').mkdir()
    (tmp_path / 'lib/a.js').write_text("exports.n = require('./b.js').n + 1")
    (tmp_path / 'lib/b.js').write_text('exports.n = 41')
    assert go("report(require('./lib/a.js').n)", tmp_path)[0] == [42]
    (tmp_path.parent / 'outside.js').write_text('exports.n = 1')
    assert "outside the script's folder" in go("require('../outside.js')", tmp_path)[1]


@pytest.mark.parametrize('code, ability', [
    ("report(oracle.color('grayscale').ask([1]))", 'oracle'),
    ("session('ipp://127.0.0.1:1/ipp/print', p => report(p.status()))", 'printer-status'),
    ("session('ipp://127.0.0.1:1/ipp/print', p => p.print('tests/fixtures/binq/neutral-header.escpr', {confirm: () => true}))", 'print'),
])
def test_outside_actions_need_permission(code, ability, monkeypatch):
    monkeypatch.chdir(ROOT)
    _, problem = go(code)
    assert f"'{ability}' is not allowed" in problem


def test_printing_needs_a_yes_from_the_script(monkeypatch):
    monkeypatch.chdir(ROOT)
    code = "session('ipp://127.0.0.1:1/ipp/print', p => p.print('tests/fixtures/binq/neutral-header.escpr', {confirm: j => j.bytes > 1e9}))"
    _, problem = go(code, allow=['print'])
    assert 'not confirmed' in problem


def test_writing_needs_permission(tmp_path, monkeypatch):
    monkeypatch.chdir(ROOT)
    code = f"stream.read('tests/fixtures/binq/neutral-header.escpr').write('{tmp_path}/out.escpr')"
    assert 'is not allowed' in go(code)[1]
    assert go(code, write=[tmp_path])[1] is None and (tmp_path / 'out.escpr').stat().st_size == 269


def cli(tmp_path, code, *more):
    script = tmp_path / 's.js'
    script.write_text(code)
    return subprocess.run([sys.executable, str(ROOT / 'tools/binq.py'), *more[:1], str(script), *more[1:]], capture_output=True, text=True)


def test_endless_loops_are_stopped(tmp_path):
    done = cli(tmp_path, 'while (true) {}', 'run', '--timeout', '2')
    assert done.returncode == 124 and 'Stopped after 2 seconds' in done.stderr


def test_memory_is_limited(tmp_path):
    done = cli(tmp_path, "const a = []; while (true) a.push('x'.repeat(1e6) + a.length)", 'run')
    assert done.returncode == 1 and 'out of memory' in done.stderr


def test_params_command_lists_without_running(tmp_path):
    done = cli(tmp_path, "const n = param.slider('n', {min: 0, max: 9, value: 4}); report(n)", 'params')
    assert json.loads(done.stdout) == [{'name': 'n', 'kind': 'slider', 'min': 0, 'max': 9, 'value': 4}]
    assert json.loads(cli(tmp_path, "report(param.slider('n', {min: 0, max: 9, value: 4}))", 'run', '--param', 'n=7').stdout) == 7


def test_save_and_compare(tmp_path):
    old = tmp_path / 'old.json'
    assert cli(tmp_path, 'report({a: 1})', 'run', '--save', str(old)).returncode == 0
    assert cli(tmp_path, 'report({a: 1})', 'run', '--against', str(old)).returncode == 0
    done = cli(tmp_path, 'report({a: 2})', 'run', '--against', str(old))
    assert done.returncode == 3 and '[0].a is 2, expected 1' in done.stderr


# --- rows, values, codecs --------------------------------------------------------------------------
@pytest.fixture
def table(tmp_path):
    path = tmp_path / 't.json'
    path.write_text(json.dumps([{'k': 'b', 'n': 2}, {'k': 'a', 'n': 1}, {'k': 'a', 'n': 3}]))
    return tmp_path, f"const r = doc.json('{path}').rows()\n"


@pytest.mark.parametrize('code, want', [
    ("r.where(x => x.n.ge(2)).pick('n')", [2, 3]),
    ("r.where(x => x.n.ge(2).and(x.k.eq('a'))).pick('n')", [3]),
    ("r.sort('n').pick('n')", [1, 2, 3]),
    ("r.sort(x => x.n.mul(-1)).pick('n')", [3, 2, 1]),
    ("r.pick('k').unique()", ['b', 'a']),
    ("r.where(x => x.k.eq('b')).one().n", 2),
    ("r.keyBy('n', x => x.k)", {'2': 'b', '1': 'a', '3': 'a'}),
    ("r.join(r.where(x => x.n.eq(1)).select(x => ({k: x.k, m: x.n.add(10)})), {on: 'k'})", [{'k': 'a', 'n': 1, 'm': 11}, {'k': 'a', 'n': 3, 'm': 11}]),
    ("r.count()", 3),
    ("r.any(x => x.n.eq(3))", True),
    ("r.map(live(x => x.n * x.n))", [4, 1, 9]),
    ("r.flatMap(x => r.where(y => y.n.lt(x.n)).select(y => ({big: x.n, small: y.n}))).count()", 3),
    ("r.map(x => x.n.eq(2).if('two', 'other'))", ['two', 'other', 'other']),
])
def test_rows(table, code, want):
    folder, start = table
    assert one(start + f'report({code})', read=[folder]) == want


def test_shared_lambda_shapes_do_not_mix(table):
    """Two lambdas of the same shape but over different outer rows stay separate."""
    folder, start = table
    assert one(start + "report(r.map(x => r.map(y => x.n.mul(10).add(y.n))))", read=[folder]) == [[22, 21, 23], [12, 11, 13], [32, 31, 33]]


def test_big_numbers_survive():
    assert one("report(sym.fn({x: 64}, c => c.x.add(1)).over({x: [18446744073709551614n]}).one().output.toText())") == '18446744073709551615'


@pytest.mark.parametrize('other, want', [
    ("c => c.x.mul(5)", {'answer': 'yes', 'basis': 'proved', 'how': 'all 65536 inputs'}),
    ("c => c.x.shl(2).add(c.x).add(1)", 'no'),
])
def test_formula_equality(other, want):
    got = one(f"report(sym.fn({{x: 16}}, c => c.x.shl(2).add(c.x)).equals(sym.fn({{x: 16}}, {other})))")
    assert got == want or got['answer'] == want


def test_formula_equality_by_solver():
    got = one("report(sym.fn({x: 40}, c => c.x.mul(3)).equals(sym.fn({x: 40}, c => c.x.shl(1).add(c.x))))")
    assert got == {'answer': 'yes', 'basis': 'proved', 'how': 'Z3 solver'}


def test_claims_are_as_weak_as_their_weakest_step(table):
    folder, start = table
    c = one(start + "report(claim('c').step('a', r.count(), {expect: 3}).observed('b', 'a print'))", read=[folder])
    assert (c['answer'], c['strength']) == ('yes', 'observed')
    c = one(start + "report(claim('c').step('a', r.count(), {expect: 4}))", read=[folder])
    assert c['answer'] == 'no' and 'is 3, expected 4' in c['steps'][0]['why']
    c = one(start + "report(claim('c').step('a', r.one()))", read=[folder])
    assert c['answer'] == 'unknown'


def test_print_job_editing(monkeypatch):
    monkeypatch.chdir(ROOT)
    start = "const job = stream.read('tests/fixtures/binq/neutral-header.escpr')\nconst c = codec.command('q', 'setb', {a: codec.u8()})\n"
    names = one(start + "report(job.before('j-setj', c.encode({a: 5})).preserve('raster').commands().pick('name'))")
    assert names[:4] == ['q-setq', 'q-seti', 'q-setb', 'j-setj']
    assert 'picture bytes changed' in go(start + "report(job.replace('d-bsnd', c.encode({a: 5})).preserve('raster').sha256())")[1]


# --- plans ---------------------------------------------------------------------------------------------
@needs_epson
def test_fingerprints():
    same = "lib.fn('CESCPRABWPSetting::SetGamma').strings().fingerprint()"
    a, b, c = one(BIN + f"report([{same}, {same}, lib.fn('CESCPRABWPSetting::SetContrast').strings().fingerprint()])")
    assert a == b != c


def test_a_changed_file_changes_the_fingerprint(tmp_path):
    path, other = tmp_path / 'a.json', tmp_path / 'b.json'
    path.write_text('[1]')
    other.write_text('[9]')
    ask = lambda: one(f"report(doc.json('{path}').rows().fingerprint())", read=[tmp_path])
    first = ask()
    assert ask() == first
    other.write_text('[8]')                 # another file does not matter
    assert ask() == first
    path.write_text('[2]')
    assert ask() != first
    path.write_text('[1]')
    assert ask() == first


@needs_epson
def test_a_changed_program_changes_the_fingerprint(tmp_path):
    copy = tmp_path / 'ESCPLib'
    data = ESCP.read_bytes()
    ask = lambda **more: one(BIN + "report(lib.fn('CESCPRABWPSetting::SetGamma').strings().fingerprint())", **more)
    copy.write_bytes(data)
    assert ask(swaps={'ESCPLib': copy}) == ask()
    copy.write_bytes(data.replace(b'AutoCut\0', b'AutoCuz\0') if b'AutoCut\0' in data else data + b'\0')
    assert ask(swaps={'ESCPLib': copy}) != ask()


def test_a_fingerprint_reads_files_only_with_permission(tmp_path):
    (tmp_path / 'a.json').write_text('[1]')
    assert 'is not allowed' in go(f"report(doc.json('{tmp_path}/a.json').rows().fingerprint())")[1]
    assert 'does not exist' in go(f"report(doc.json('{tmp_path}/b.json').rows().fingerprint())", read=[tmp_path])[1]


@needs_epson
def test_fragments_can_swap_parts():
    code = BIN + """
    const f = fragment('f', {key: 'ABWPGamma'}).extend('Function', parts => ({asks: fn => fn.strings().includes(parts.key)}))
    const fn = lib.fn('CESCPRABWPSetting::SetContrast')
    report([fn.use(f).asks(), fn.use(f.with({key: 'ABWPContrast'})).asks()])"""
    assert one(code) == [False, True]


@needs_epson
def test_summary_differences_come_with_an_example():
    code = """
    const tone = bin('epson:EPConvertManager').arch('arm64').fn('ConvertFilterABWPGammaParameterValue')
      .summarize(f => f.out(1), {inputs: {menu: v.field(v.arg(1), 0)}})
    report(tone.equals(sym.fn({menu: 64}, c => c.menu.mul(-20).add(240))))"""
    got = one(code)
    assert got['answer'] == 'no' and got['example']['first'] == 'throws'


# --- the guide --------------------------------------------------------------------------------------------
EXAMPLES = {m['name']: m for m in binq.BLOCK.finditer(GUIDE.read_text())}


@needs_epson
@pytest.mark.parametrize('name', [n for n, m in EXAMPLES.items() if m['kind'] == 'captured' and 'allow=' not in m['tags']])
def test_guide_example(name, monkeypatch):
    monkeypatch.chdir(ROOT)
    reports, problem = go(EXAMPLES[name]['code'])
    assert problem is None
    assert binq.shorten(reports[0]) == json.loads(EXAMPLES[name]['json'])
