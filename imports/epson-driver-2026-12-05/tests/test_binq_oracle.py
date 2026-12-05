"""Ports that run Epson's own program. They never print.

They are skipped unless BINQ_ORACLE=1 is set.
"""
import json
import os
import subprocess
import sys

import pytest

import test_binq_ports as ports

pytestmark = [pytest.mark.skipif(os.environ.get('BINQ_ORACLE') != '1', reason="set BINQ_ORACLE=1 to run Epson's program"), ports.needs_app]
ORACLE = ['--allow', 'oracle']


def test_port_31_gets_the_same_settings(tmp_path):
    ports.python(31, '--output-dir', str(tmp_path / 'out'))
    theirs = json.loads((tmp_path / 'out/printer-settings.json').read_text())
    assert ports.port(31, *ORACLE) == {'settings': theirs, 'paper': 'not asked'}


def test_port_40_gets_the_same_settings(tmp_path):
    ports.python(40, '--output-dir', str(tmp_path / 'out'))
    ours = ports.port(40, *ORACLE)
    assert ours['abw'] == json.loads((tmp_path / 'out/result/printer-settings.json').read_text())


def test_port_49_grayscale():
    assert ports.port(49, *ORACLE) == {'proved': {'answer': 'yes', 'basis': 'proved', 'how': 'all 16777216 inputs'},
                                       'tested': {'answer': 'yes', 'basis': 'tested', 'tested': 4096, 'mismatches': 0}}


@pytest.mark.parametrize('number', [50, 52])
def test_ports_50_and_52_whole_images(number, tmp_path):
    ports.python(number, '--output-dir', str(tmp_path / 'out'))
    assert ports.port(number, *ORACLE) == {'pixels': 65536, 'colors': 4096, 'mismatches': 0}


def test_port_51_ramp():
    theirs, ours = ports.python(51), ports.port(51, *ORACLE)
    assert len(ours['ramp']) == 256 and ours['ramp'] == theirs['ramp']
    assert ours['mismatches'] == {'314159': 0, '8675309': 0}


def test_a_wrong_formula_is_noticed(tmp_path):
    """49 with 30/58/12 instead of 30/59/11 must say no, twice."""
    js = ports.SCRIPTS / 'js'
    (tmp_path / 'lib').mkdir()
    (tmp_path / 'lib/gray.js').write_text((js / 'lib/gray.js').read_text().replace('59', '58').replace('11)', '12)').replace('11 *', '12 *'))
    script = tmp_path / '49.js'
    script.write_text(next(js.glob('49-*.js')).read_text())
    done = subprocess.run([sys.executable, str(ports.ROOT / 'tools/binq.py'), 'run', str(script), *ORACLE],
                          capture_output=True, text=True, cwd=ports.ROOT)
    found = json.loads(done.stdout)
    assert found['proved']['answer'] == 'no' and found['tested']['answer'] == 'no'
