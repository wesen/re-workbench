"""Small Linux x86-64 programs for benches and presets, built from tests/fixtures/ninq/demos with the system C compiler.

    demo:libtlv@2.4.0, demo:libtlv@2.4.1   a message library before and after a length check (shared objects)
    demo:proto, demo:proto-stripped        a serial protocol state machine; the second without symbols
    demo:shapes                            a game loop with an Actor struct and per-kind operation tables
    demo:dwx                               a reader for a small drawing format

Fixtures (sample input files, and the toy driver's crash report when gdb is there) go to <state>/ui/fixtures.
"""
from __future__ import annotations

import hashlib
import shutil
import struct
import subprocess
from pathlib import Path

from binqlib.errors import BinqError

SOURCES = Path(__file__).resolve().parents[2] / 'tests' / 'fixtures' / 'ninq' / 'demos'
FLAGS = ['-O1', '-U_FORTIFY_SOURCE', '-D_FORTIFY_SOURCE=0', '-fno-builtin-memcpy', '-fno-inline', '-fno-jump-tables', '-fcf-protection=none', '-fno-omit-frame-pointer', '-g0', '-fno-asynchronous-unwind-tables']
BUILDS = [
    ('libtlv@2.4.0', 'tlv.c', ['-shared', '-fPIC'], 'libtlv.so.2.4.0'),
    ('libtlv@2.4.1', 'tlv.c', ['-shared', '-fPIC', '-DV241'], 'libtlv.so.2.4.1'),
    ('proto', 'proto.c', [], 'proto'),
    ('shapes', 'shapes.c', [], 'shapes'),
    ('dwx', 'dwx.c', [], 'dwxread'),
]


def build(state):
    """Build every demo once per source version; return {'demo:name': path}."""
    cc = shutil.which('cc') or shutil.which('gcc')
    if not cc: raise BinqError('Building the demos needs a C compiler (cc)')
    h = hashlib.sha256()
    for p in sorted(SOURCES.glob('*.c')): h.update(p.name.encode() + p.read_bytes())
    h.update(' '.join(FLAGS).encode())
    out = Path(state) / 'demos' / h.hexdigest()[:12]
    out.mkdir(parents=True, exist_ok=True)
    found = {}
    for name, src, extra, file in BUILDS:
        target = out / file
        if not target.exists():
            done = subprocess.run([cc, *FLAGS, *extra, '-o', str(target), str(SOURCES / src)], capture_output=True, text=True)
            if done.returncode: raise BinqError(f'Building demo {name} failed', done.stderr.strip().splitlines()[-1] if done.stderr else '')
        found[f'demo:{name}'] = target
    stripped = out / 'proto-stripped'
    if not stripped.exists():
        shutil.copy2(out / 'proto', stripped)
        subprocess.run(['strip', '-s', str(stripped)], check=False)
    found['demo:proto-stripped'] = stripped
    found['demo:libtlv'] = found['demo:libtlv@2.4.1']
    return found


def fixtures(state, toy_paths=None):
    """Sample files for the presets: drawings, serial captures, and the toy's crash report (if gdb is installed)."""
    root = Path(state) / 'ui' / 'fixtures'
    (root / 'dwx').mkdir(parents=True, exist_ok=True)
    for name, version, records in DRAWINGS:
        path = root / 'dwx' / name
        if not path.exists(): path.write_bytes(drawing(version, records))
    frames = root / 'proto-frames.bin'
    if not frames.exists():
        frames.write_bytes(b''.join(frame(cmd, payload) for cmd, payload in [(0x01, b''), (0x21, b'\x03\xe8'), (0x30, b''), (0x40, b''), (0x31, b'')]))
    formats(root / 'formats')
    crash = root / 'crash.ips'
    if toy_paths and not crash.exists() and shutil.which('gdb'):
        from .debug import record_crash
        settings = root / 'settings.txt'
        settings.write_text('PageNumber=2\nCollate=0\ncom.apple.print.PrintSettings.PMCopies=3\ncom.apple.print.PrintSettings.PMCopyCollate=1\nHardwareOption=1\n')
        try:
            record_crash([str(toy_paths['rastertoescpII']), str(toy_paths['EPConvertManager']), '--no-settings'], crash, str(settings))
        except BinqError:
            pass
    return root


DRAWINGS = [
    ('pump-housing.dwx', 1, [(1, 0x0000, 'flange'), (2, 0x0001, 'bore'), (0, 0x0000, 'datum'), (3, 0x0004, 'label'), (4, 0x0000, 'assembly')]),
    ('bracket.dwx', 1, [(1, 0x0000, 'edge-a'), (1, 0x0000, 'edge-b'), (2, 0x0001, 'fillet')]),
    ('gear-v2.dwx', 2, [(2, 0x8000, 'tooth'), (2, 0x8000, 'root'), (0, 0x0000, 'center'), (3, 0x0004, 'module 2')]),
    ('panel-v2.dwx', 2, [(1, 0x0000, 'cut'), (4, 0x8001, 'holes'), (3, 0x0000, 'note')]),
    ('legacy-flags.dwx', 1, [(2, 0x8000, 'tooth'), (1, 0x0000, 'edge')]),
    ('broken.dwx', 3, [(1, 0x0000, 'x')]),
]


def drawing(version, records):
    """A drawing file: header (16 bytes), padding to 0x20, the entry table, then 24-byte records."""
    table = 0x20
    first = table + 8 * len(records)
    body, entries = b'', b''
    for i, (kind, flags, name) in enumerate(records):
        rec = struct.pack('<HHI16s', kind, flags, 0x1000 + i, name.encode()[:16])
        entries += struct.pack('<II', first + len(body), len(rec))
        body += rec
    header = b'DWX1' + struct.pack('<HHII', version, len(records), 0x20, table)
    return header + b'\0' * (table - len(header)) + entries + body


def crc16(data):
    c = 0xffff
    for byte in data:
        c ^= byte << 8
        for _ in range(8):
            c = ((c << 1) ^ 0x1021) if c & 0x8000 else (c << 1)
            c &= 0xffff
    return c


def frame(cmd, payload):
    return bytes([0x7e, len(payload), cmd]) + payload + crc16(bytes([cmd]) + payload).to_bytes(2, 'big')


REPO = Path(__file__).resolve().parents[2]
SYSTEM = {   # real files of the system, copied when they exist (each has a fallback made by Python's own encoders)
    'logo.png': ['/usr/share/pixmaps/debian-logo.png', '/usr/share/icons/hicolor/48x48/apps/python3.png', '/usr/share/pixmaps/python3.xpm'],
    'changelog.gz': ['/usr/share/doc/adduser/changelog.gz', '/usr/share/doc/gzip/changelog.gz', '/usr/share/doc/bash/changelog.gz'],
    'terminfo-xterm': ['/usr/share/terminfo/x/xterm', '/lib/terminfo/x/xterm', '/etc/terminfo/x/xterm'],
}


def formats(root):
    """Real files for the ninq/fmt presets: Epson print jobs captured from the driver, a loopback packet capture, files
    of this system (PNG, gzip, terminfo, a ZIP), Intel HEX and S-records made by objcopy, and a blob that joins them."""
    import gzip as _gzip, zipfile, zlib
    root.mkdir(parents=True, exist_ok=True)
    copy = {
        'neutral-header.escpr': REPO / 'tests' / 'fixtures' / 'binq' / 'neutral-header.escpr',
        'contrast-test.escpr': REPO / 'tools' / 'ninqlib' / 'examples' / 'build' / 'contrast-test.escpr',
        'loopback.pcap': REPO / 'tests' / 'fixtures' / 'ninq' / 'captures' / 'loopback.pcap',
        'dsp-session.pcap': REPO / 'tests' / 'fixtures' / 'ninq' / 'captures' / 'dsp-session.pcap',
    }
    for name, path in copy.items():
        if path.exists() and not (root / name).exists(): shutil.copy2(path, root / name)
    for name, candidates in SYSTEM.items():
        if (root / name).exists(): continue
        found = next((Path(c) for c in candidates if Path(c).is_file() and (not name.endswith('.png') or c.endswith('.png'))), None)
        if found: shutil.copy2(found, root / name)
        elif name == 'logo.png': (root / name).write_bytes(_png(32, 32))
        elif name == 'changelog.gz': (root / name).write_bytes(_gzip.compress((REPO / 'README.md').read_bytes()))
    if not (root / 'archive.zip').exists():
        with zipfile.ZipFile(root / 'archive.zip', 'w', zipfile.ZIP_DEFLATED) as z:
            for f in ['README.md', 'tests/fixtures/ninq/demos/proto.c', 'tests/fixtures/ninq/demos/dwx.c', 'tests/fixtures/binq/neutral-header.escpr']:
                if (REPO / f).exists(): z.write(REPO / f, f)
            z.writestr(zipfile.ZipInfo('empty/'), b'')
    from . import host
    proto = Path(host.DEMOS['demo:proto']) if 'demo:proto' in host.DEMOS else None
    objcopy = shutil.which('objcopy')
    if proto and objcopy:
        for kind, name in (('ihex', 'proto.hex'), ('srec', 'proto.srec'), ('binary', 'proto.bin')):
            if not (root / name).exists():
                subprocess.run([objcopy, '-O', kind, '-j', '.text', '-j', '.rodata', '-j', '.data', str(proto), str(root / name)], check=False, capture_output=True)
    blob = root / 'blob.bin'
    if not blob.exists():
        parts, out = [p for p in ('neutral-header.escpr', 'logo.png', 'changelog.gz', 'archive.zip') if (root / p).exists()], bytearray()
        if proto: parts.append(str(proto))
        for p in parts:
            data = Path(p).read_bytes() if p.startswith('/') else (root / p).read_bytes()
            out += data[:65536] if p.startswith('/') else data
            out += bytes((-len(out)) % 0x200)
        blob.write_bytes(bytes(out))
    return root


def _png(w, h):
    """A small gradient PNG, written with zlib and crc32 (only when the system has no PNG to copy)."""
    import zlib
    raw = b''.join(b'\0' + bytes((x * 8) & 255 for x in range(w)) for _ in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
