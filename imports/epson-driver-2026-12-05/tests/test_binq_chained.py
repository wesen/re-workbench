"""Chained pointers: does binq agree with Apple's own tool?"""
import re
import shutil
import struct
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip('lief'), pytest.importorskip('capstone')
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from binqlib import chained  # noqa: E402
from binqlib.errors import BinqError  # noqa: E402
from binqlib.flow import analyze  # noqa: E402
from binqlib.macho import MachFile  # noqa: E402

needs_mac = pytest.mark.skipif(not shutil.which('dyld_info'), reason='needs dyld_info')
# together these use pointer formats 1, 2, 6 and 12 and import tables 1 to 3, where they are installed
PROGRAMS = ['/bin/ls', '/usr/bin/c++filt', '/usr/bin/ssh', '/usr/bin/file', '/usr/sbin/checkgid', '/usr/bin/ppdhtml', '/usr/bin/crlrefresh',
            '/Applications/Cursor.app/Contents/MacOS/Cursor', '/Applications/Orion.app/Contents/MacOS/Orion']


def apple(path):
    """{processor: {slot: target}} according to dyld_info."""
    text, out = subprocess.run(['dyld_info', '-fixups', path], capture_output=True, text=True).stdout, {}
    parts = re.split(r'^\S.*\[(\w+)\]:$', text, flags=re.M)
    for arch, body in zip(parts[1::2], parts[2::2]):
        if arch == 'arm64e' and 'arm64' in parts[1::2]: continue        # binq uses the plain version if there are both
        table = out['arm64' if arch == 'arm64e' else arch] = {}
        for line in body.splitlines():
            m = re.match(r'\s+\S+\s+\S+\s+0x([0-9A-F]+)\s+(?:auth-)?(bind|rebase)\s+(.*)$', line)
            if not m: continue
            what = m[3].replace('[weak-import]', '').split(' (')[0].strip()
            if m[2] == 'rebase':
                table[int(m[1], 16)] = int(what, 16)
                continue
            add = re.search(r' \+ ?(0x[0-9A-Fa-f]+|\d+)', what)
            table[int(m[1], 16)] = what.split(' + ')[0].split('/', 1)[-1].strip(), int(add[1], 0) if add else 0
    return out


@needs_mac
@pytest.mark.parametrize('path', PROGRAMS)
def test_every_pointer_agrees_with_dyld_info(path):
    if not Path(path).exists(): pytest.skip('not installed')
    for arch, theirs in apple(path).items():
        b = MachFile(path).arch(arch)
        if not b.image.has_dyld_chained_fixups: continue
        ours = {**b.chained_addresses, **{s: (n, a % (1 << 64)) for s, (n, a) in b.chained_imports.items()}}
        assert ours == theirs


@needs_mac
@pytest.mark.parametrize('path,arch', [('/bin/ls', 'arm64'), ('/bin/ls', 'x86_64')])
def test_whole_programs_can_be_analyzed(path, arch):
    b = MachFile(path).arch(arch)
    calls = [e for a in b.functions for e in analyze(b, a).events if e.kind == 'call']
    assert len(calls) > 200 and sum(e.name is None for e in calls) < len(calls) / 20


def test_packed_words():
    base = 0x100000000
    assert chained.unpack(chained.PTR_64_OFFSET, 0x898 | 3 << 51, base) == (('address', base + 0x898), 12)
    assert chained.unpack(chained.PTR_64, 0x100000898, base) == (('address', 0x100000898), 0)
    assert chained.unpack(chained.PTR_64_OFFSET, 1 << 63 | 5 << 24 | 7, base) == (('import', 7, 5), 0)
    assert chained.unpack(chained.ARM64E, 1 << 63 | 0x49f3 | 0x1234 << 32 | 1 << 51, base) == (('address', base + 0x49f3), 8)
    assert chained.unpack(chained.ARM64E_USERLAND24, 1 << 62 | 0x10002, base) == (('import', 0x10002, 0), 0)
    assert chained.unpack(chained.ARM64E, 1 << 62 | 0x7ffff << 32 | 2, base) == (('import', 2, -1), 0)


def test_other_formats_are_refused():
    table = struct.pack('<7I', 0, 28, 60, 60, 0, 1, 0) + struct.pack('<2I', 1, 8) + struct.pack('<IHHQIHH', 24, 4096, 9, 0, 0, 1, 0)
    with pytest.raises(BinqError, match='format 9'):
        chained.read(table, [(0, bytes(4096))], 0)
