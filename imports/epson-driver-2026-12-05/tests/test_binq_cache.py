"""Answers kept between runs: when they are used, and when they must not be."""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip('lief'), pytest.importorskip('quickjs'), pytest.importorskip('capstone')
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from binqlib import cache as cache_module  # noqa: E402
from binqlib.cache import Cache, check, from_settings, source_hash  # noqa: E402
from binqlib.host import Host  # noqa: E402

SOURCE = 'int twice(int x) { return x * %d; }\nint main(void) { return twice(3); }\n'


def build(path, number):
    path.with_suffix('.c').write_text(SOURCE % number)
    subprocess.run(['cc', '-O1', '-fno-inline', '-o', str(path), str(path.with_suffix('.c'))], check=True)


@pytest.fixture
def program(tmp_path):
    if not shutil.which('cc') or sys.platform != 'darwin': pytest.skip('needs a Mac C compiler')
    build(tmp_path / 'prog', 3)
    return tmp_path / 'prog'


def question(program, name='twice'):
    return f"report(bin('{program}').fn('{name}').summarize(f => f.ret({{bytes: 4}}), {{inputs: {{x: v.arg(0)}}}}).over({{x: [1, 5]}}))"


def go(code, folder, **more):
    host = Host(out=lambda s: None, read=[folder], cache=Cache(folder / 'cache'), **more)
    return host, host.execute(code)


def ask(code, folder, **more):
    """(reports, how many of them were saved answers)"""
    host, problem = go(code, folder, **more)
    assert problem is None, problem
    return host.reports, host.saved


def outputs(reports): return [r['output'] for r in reports[0]]


def entries(folder): return Cache(folder / 'cache').entries()


def test_the_second_run_uses_the_first(program, tmp_path):
    code = question(program) + f"\nreport(bin('{program}').fn('twice').info().why())"
    first, n = ask(code, tmp_path)
    assert n == 0 and outputs(first) == [3, 15]
    second, n = ask(code, tmp_path)
    assert n == 2 and second == first
    assert json.dumps(second) == json.dumps(first)                # also the order and the kinds of numbers


def test_the_engine_really_is_not_asked(program, tmp_path, monkeypatch):
    from binqlib.engine import Engine
    ask(question(program), tmp_path)
    monkeypatch.setattr(Engine, 'run', lambda *a: pytest.fail('worked out again'))
    assert outputs(ask(question(program), tmp_path)[0]) == [3, 15]


def test_evidence_survives(program, tmp_path):
    (a, _), (b, _) = go(question(program), tmp_path), go(question(program), tmp_path)
    assert b.saved == 1
    for name in ('files', 'assumptions', 'warnings', 'unchecked', 'basis'):
        assert getattr(a.evidence[0], name) == getattr(b.evidence[0], name)


def test_the_notes_about_unchecked_calls_survive(tmp_path, program):
    (tmp_path / 'other.c').write_text('void fill(const int *p) {}')
    (tmp_path / 'main.cpp').write_text('void fill(const int *p); extern "C" int f() { int x = 7; fill(&x); return x; } int main() { return f(); }')
    subprocess.run(['c++', '-x', 'c++', '-dynamiclib', '-o', str(tmp_path / 'lib.dylib'), str(tmp_path / 'other.c')], check=True)
    subprocess.run(['c++', '-O1', '-o', str(tmp_path / 'main'), str(tmp_path / 'main.cpp'), str(tmp_path / 'lib.dylib')], check=True)
    code = f"report(bin('{tmp_path}/main').fn('f').summarize(f => f.ret({{bytes: 4}})).output())"
    (a, _), (b, _) = go(code, tmp_path), go(code, tmp_path)
    assert (a.saved, b.saved) == (0, 1) and a.reports == b.reports == [7]
    assert a.notes == b.notes and 'fill' in a.notes[0]


# --- stale: anything the answer depends on has changed ----------------------------------------------------------------------
def test_a_changed_program(program, tmp_path):
    ask(question(program), tmp_path)
    info = program.stat()
    build(program, 7)
    os.utime(program, ns=(info.st_atime_ns, info.st_mtime_ns))     # the contents count, not the time
    reports, n = ask(question(program), tmp_path)
    assert n == 0 and outputs(reports) == [7, 35]


def test_a_changed_settings_file(tmp_path):
    code = f"report(doc.json('{tmp_path}/a.json').value('x'))"
    (tmp_path / 'a.json').write_text('{"x": 1}')
    assert ask(code, tmp_path) == ([1], 0)
    assert ask(code, tmp_path) == ([1], 1)
    (tmp_path / 'a.json').write_text('{"x": 2}')
    assert ask(code, tmp_path) == ([2], 0)


def test_a_different_question(program, tmp_path):
    ask(question(program), tmp_path)
    assert ask(question(program).replace('[1, 5]', '[1, 6]'), tmp_path)[1] == 0


def test_the_same_contents_elsewhere(program, tmp_path):
    """Evidence names the file, so another path is another answer."""
    ask(f"report(bin('{program}').fn('twice').info().why())", tmp_path)
    other = tmp_path / 'copy'
    shutil.copy(program, other)
    reports, n = ask(f"report(bin('{other}').fn('twice').info().why())", tmp_path)
    assert n == 0 and 'copy' in json.dumps(reports)


def test_strictness(program, tmp_path):
    ask(question(program), tmp_path)
    assert ask(question(program), tmp_path, strict=True)[1] == 0
    assert ask(question(program), tmp_path, strict=True)[1] == 1
    assert ask(question(program), tmp_path)[1] == 1
    assert ask(question(program)[:-1] + '.strict())', tmp_path)[1] == 0


@pytest.mark.parametrize('what,new', [('SOURCE', 'other source'), ('VERSIONS', {'capstone': 'other'}), ('FORMAT', 99)])
def test_a_changed_engine(program, tmp_path, monkeypatch, what, new):
    ask(question(program), tmp_path)
    monkeypatch.setattr(cache_module, what, new)
    assert ask(question(program), tmp_path)[1] == 0


def test_the_source_hash_covers_every_source_file(tmp_path):
    tools = tmp_path / 'tools'
    shutil.copytree(ROOT / 'tools', tools, ignore=shutil.ignore_patterns('__pycache__'))
    before = source_hash(tools)
    assert before == source_hash()
    for p in [*tools.glob('binqlib/*.py'), tools / 'binqlib/js/prelude.js', tools / 'binq.py', tools / 'epl_colorctl.py']:
        text = p.read_text()
        p.write_text(text + '\n')
        assert source_hash(tools) != before, p
        p.write_text(text)
    assert source_hash(tools) == before


# --- corrupt: a damaged record is the same as none ----------------------------------------------------------------------------
def other_value(text):
    r = json.loads(text)
    r['body']['value'][0]['output'] = 99
    return json.dumps(r)


def other_question(text):
    r = json.loads(text)
    r['body']['key'] = 'f' * 64
    r['check'] = check(r['body'])
    return json.dumps(r)


def lost_evidence(text):
    r = json.loads(text)
    del r['body']['evidence']['unchecked']
    r['check'] = check(r['body'])
    return json.dumps(r)


DAMAGE = {'empty': lambda t: '', 'cut': lambda t: t[:len(t) // 2], 'not json': lambda t: 'hello', 'a list': lambda t: '[]', 'null': lambda t: 'null',
          'a number': lambda t: '7', 'nested': lambda t: '[' * 100000, 'other value': other_value, 'other question': other_question,
          'lost evidence': lost_evidence, 'no check': lambda t: json.dumps({'body': json.loads(t)['body']})}


@pytest.mark.parametrize('kind', DAMAGE)
def test_a_damaged_record_is_a_miss(program, tmp_path, kind):
    good, _ = ask(question(program), tmp_path)
    (entry,) = entries(tmp_path)
    entry.write_text(DAMAGE[kind](entry.read_text()))
    assert ask(question(program), tmp_path) == (good, 0)
    assert ask(question(program), tmp_path) == (good, 1)            # and it was repaired


def test_odd_things_in_the_folder(program, tmp_path):
    good, _ = ask(question(program), tmp_path)
    (entry,) = entries(tmp_path)
    entry.unlink()
    entry.mkdir()
    assert ask(question(program), tmp_path) == (good, 0)
    entry.rmdir()
    entry.write_bytes(b'\xff\xfe\x00')
    assert ask(question(program), tmp_path) == (good, 0)
    assert list((tmp_path / 'cache').rglob('*.tmp')) == []


def test_a_folder_that_cannot_be_written(program, tmp_path):
    (tmp_path / 'cache').write_text('a file, not a folder')
    assert outputs(ask(question(program), tmp_path)[0]) == [3, 15]


# --- never saved ---------------------------------------------------------------------------------------------------------
def test_errors_are_not_saved(program, tmp_path):
    for _ in range(2):
        host, problem = go(question(program, 'thrice'), tmp_path)
        assert 'No function matches' in problem and host.saved == 0
    # a claim turns an error into 'unknown': that is not saved either
    code = f"report(claim('c').step('a', bin('{program}').fn('thrice').info()))"
    for _ in range(2):
        reports, n = ask(code, tmp_path)
        assert reports[0]['answer'] == 'unknown' and n == 0
    assert entries(tmp_path) == []


def test_epsons_program_is_never_saved(tmp_path, monkeypatch):
    """Epson's program is not run here: a counter stands in for it."""
    from binqlib import engine
    asked = []
    monkeypatch.setitem(engine.OPS, 'oracle.color', lambda g, a: None)
    monkeypatch.setitem(engine.OPS, 'oracle.ask', lambda g, a: asked.append(1) or len(asked))
    code = "report(oracle.color('grayscale').ask(1))"
    assert ask(code, tmp_path, allow=['oracle']) == ([1], 0)
    assert ask(code, tmp_path, allow=['oracle']) == ([2], 0)
    assert entries(tmp_path) == []


def test_lists_of_files_are_not_saved(tmp_path):
    (tmp_path / 'a.json').write_text('{}')
    code = f"report(doc.list('{tmp_path}', '*.json'))"
    for _ in range(2): assert ask(code, tmp_path) == ([['a.json']], 0)
    assert entries(tmp_path) == []


def test_live_lambdas_are_not_saved(program, tmp_path):
    code = f"report(bin('{program}').fns('t*').where(live(f => true)).count())"
    for _ in range(2): assert ask(code, tmp_path) == ([1], 0)
    assert entries(tmp_path) == []


def test_answers_that_hit_a_time_limit_are_not_saved(program, tmp_path, monkeypatch):
    from binqlib import engine

    def slow(g, a):
        g.evidence.volatile = True
        return {'answer': 'unknown', 'why': 'Z3 did not finish in time'}
    monkeypatch.setitem(engine.OPS, 'fn.info', slow)
    code = f"report(bin('{program}').fn('twice').info())"
    assert ask(code, tmp_path)[1] == 0 and ask(code, tmp_path)[1] == 0 and entries(tmp_path) == []


def test_the_solver_running_out_of_time_is_noticed(program, tmp_path, monkeypatch):
    from binqlib import prove
    monkeypatch.setattr(prove, 'satisfiable', lambda facts, ms=200: None)
    (tmp_path / 'b.c').write_text('int f(int x) { if (x > 3) { if (x < 10) return 1; return 2; } return 3; }\nint main(int n, char **v) { return f(n); }\n')
    subprocess.run(['cc', '-O0', '-fno-inline', '-o', str(tmp_path / 'b'), str(tmp_path / 'b.c')], check=True)
    code = f"report(bin('{tmp_path}/b').fn('f').summarize(f => f.ret({{bytes: 4}}), {{inputs: {{x: v.arg(0)}}}}).paths())"
    assert ask(code, tmp_path)[1] == 0 and ask(code, tmp_path)[1] == 0 and entries(tmp_path) == []


def test_a_file_that_changes_meanwhile(tmp_path, monkeypatch):
    from binqlib import docs
    path = tmp_path / 'a.json'
    path.write_text('{"x": 1}')
    real = docs.load

    def load(p, kind):
        path.write_text('{"x": 22}')             # between working out the key and reading
        return real(p, kind)
    monkeypatch.setattr(docs, 'load', load)
    code = f"report(doc.json('{path}').value('x'))"
    assert ask(code, tmp_path) == ([22], 0)
    assert entries(tmp_path) == []
    path.write_text('{"x": 1}')
    monkeypatch.setattr(docs, 'load', real)
    assert ask(code, tmp_path) == ([1], 0)


def test_permissions_still_count(program, tmp_path):
    ask(question(program), tmp_path)
    host = Host(out=lambda s: None, cache=Cache(tmp_path / 'cache'))        # no longer allowed to read it
    assert 'not allowed' in host.execute(question(program))
    assert host.reports == [] and host.saved == 0


def test_a_missing_file(program, tmp_path):
    ask(question(program), tmp_path)
    program.unlink()
    host, problem = go(question(program), tmp_path)
    assert 'does not exist' in problem and host.saved == 0


# --- turning it off -------------------------------------------------------------------------------------------------------
def test_off_for_library_use(program, tmp_path):
    host = Host(out=lambda s: None, read=[tmp_path])
    assert host.execute(question(program)) is None and host.cache is None


def test_settings(monkeypatch, tmp_path):
    monkeypatch.setenv('BINQ_CACHE', 'off')
    assert from_settings() is None
    monkeypatch.setenv('BINQ_CACHE', str(tmp_path))
    assert from_settings().folder == tmp_path and from_settings(off=True) is None
    monkeypatch.delenv('BINQ_CACHE')
    assert from_settings().folder == ROOT / '.binq-cache'
    assert '.binq-cache/' in (ROOT / '.gitignore').read_text().split()


def test_command_line(program, tmp_path):
    script = tmp_path / 'a.js'
    script.write_text(question(program))
    env = {**os.environ, 'BINQ_CACHE': str(tmp_path / 'c')}

    def cli(*args, **more):
        done = subprocess.run([sys.executable, str(ROOT / 'tools/binq.py'), *args], capture_output=True, text=True, env={**env, **more})
        assert done.returncode == 0, done.stderr
        return done.stdout, done.stderr
    run = ('run', str(script), '--allow-read', str(tmp_path))
    first = cli(*run)
    assert 'Saved answers' not in first[1]
    second = cli(*run)
    assert second[0] == first[0] and 'Saved answers: 1 of 1' in second[1]
    assert cli(*run, '--no-cache') == first
    assert cli(*run, BINQ_CACHE='off') == first
    assert cli('cache')[0].startswith('1 saved answers')
    assert cli('cache', '--clear')[0].startswith('Removed 1 saved answers')
    assert 'Saved answers' not in cli(*run)[1]
