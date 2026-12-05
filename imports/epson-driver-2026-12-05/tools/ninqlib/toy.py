"""The toy driver: small Linux programs shaped like Epson's, for tests and examples.

`--toy` builds them (once per source change) and points epson:rastertoescpII,
epson:EPConvertManager and epson:ESCPLib at them, with @13.50 and @13.51
versions, so scripts written for the real driver run here.
"""
from __future__ import annotations

import hashlib
import shutil
import subprocess
from pathlib import Path

from binqlib.errors import BinqError

SOURCES = Path(__file__).resolve().parents[2] / 'tests' / 'fixtures' / 'ninq' / 'toy'
FLAGS = ['-O1', '-fno-inline', '-fcf-protection=none', '-fPIC', '-fno-exceptions', '-fno-omit-frame-pointer', '-g0']
VERSIONS = {'13.50': [], '13.51': ['-DV1351']}


def compilers():
    cc = shutil.which('clang') or shutil.which('gcc')
    cxx = shutil.which('clang++') or shutil.which('g++')
    if not cc or not cxx: raise BinqError('The toy driver needs a C and C++ compiler', 'Install clang or gcc')
    return cc, cxx


def build(state):
    cc, cxx = compilers()
    key = hashlib.sha256(b''.join((SOURCES / n).read_bytes() for n in ('cf.c', 'convert.cpp', 'raster.cpp')) + ' '.join(FLAGS + [cc, cxx]).encode()).hexdigest()[:12]
    out = {}
    for version, extra in VERSIONS.items():
        folder = Path(state) / 'toy' / key / version
        files = {'CoreFoundation': folder / 'libCoreFoundation.so', 'EPConvertManager': folder / 'libEPConvertManager.so',
                 'rastertoescpII': folder / 'rastertoescpII'}
        if not all(f.exists() for f in files.values()):
            folder.mkdir(parents=True, exist_ok=True)
            run([cc, *FLAGS, '-shared', '-o', str(files['CoreFoundation']), str(SOURCES / 'cf.c')])
            run([cxx, *FLAGS, *extra, '-shared', '-o', str(files['EPConvertManager']), str(SOURCES / 'convert.cpp'),
                 f'-L{folder}', '-lCoreFoundation', "-Wl,-rpath,$ORIGIN"])
            run([cxx, *FLAGS, *extra, '-o', str(files['rastertoescpII']), str(SOURCES / 'raster.cpp'),
                 f'-L{folder}', '-lCoreFoundation', '-ldl', "-Wl,-rpath,$ORIGIN"])
        out[version] = files
    return out


def run(command):
    done = subprocess.run(command, capture_output=True, text=True)
    if done.returncode: raise BinqError('Building the toy driver failed: ' + done.stderr.strip()[-400:])


def swaps(state):
    """--swap entries that point Epson names at the toy driver."""
    built = build(state)
    out = {}
    for version, files in built.items():
        for name in ('rastertoescpII', 'EPConvertManager'):
            out[f'{name}@{version}'] = files[name]
        out[f'ESCPLib@{version}'] = files['rastertoescpII']      # the toy keeps the ESC/P-R classes in the filter
    for name in ('rastertoescpII', 'EPConvertManager', 'ESCPLib'):
        out[name] = out[f'{name}@13.51']
    return out
