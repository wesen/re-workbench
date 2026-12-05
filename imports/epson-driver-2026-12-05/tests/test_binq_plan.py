"""The plan command shows what a script would ask, and does nothing."""
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip('lief'), pytest.importorskip('quickjs'), pytest.importorskip('capstone')
ROOT = Path(__file__).resolve().parents[1]


def plan(folder, code, *args):
    script = folder / 'script.js'
    script.write_text(code)
    return subprocess.run([sys.executable, str(ROOT / 'tools/binq.py'), 'plan', str(script), *args], capture_output=True, text=True)


def test_shows_the_question_without_running_it(tmp_path):
    done = plan(tmp_path, "report(bin('/no/such/file').fn('f').calls().pick('name'))")
    assert done.returncode == 0
    assert done.stdout.split('\n')[0].startswith('rows.pick') and '"/no/such/file"' in done.stdout


def test_a_shared_part_is_shown_once(tmp_path):
    done = plan(tmp_path, "const f = bin('x').fn('f')\nreport([f.calls(), f.strings()])")
    assert done.stdout.count('bin.fn') == 2 and done.stdout.count('(see above)') == 1 and done.stdout.count('bin.open') == 1


@pytest.mark.parametrize('code,problem', [
    ("report(bin('x').archs().run())", 'needs a result'),
    ("stream.read('x').write('y')", 'Nothing is written'),
    ("session('ipp://example.invalid/ipp/print', p => p.status())", 'printer is not used'),
])
def test_nothing_happens(tmp_path, code, problem):
    done = plan(tmp_path, code, '--allow', 'print', '--allow', 'printer-status', '--allow-write', str(tmp_path))
    assert done.returncode == 1 and problem in done.stderr
