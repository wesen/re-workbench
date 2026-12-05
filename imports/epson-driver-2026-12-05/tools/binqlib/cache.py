"""Answers kept between runs.

An answer is saved under a key that covers everything it depends on: the
question, the contents of every file it reads, strictness, binq's own source,
the versions of the tools below it, and macOS. If any of these changes, the key
changes, and the old answer is never found again.

Not saved: anything that asks Epson's program, errors, questions with a live
lambda or a list of files, answers that hit a time limit, and answers whose
files changed while they were worked out.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import sys
import tempfile
from importlib import metadata
from pathlib import Path

from .epson import ROOT, resolve
from .errors import BinqError

TOOLS = Path(__file__).resolve().parents[1]
DEFAULT = ROOT / '.binq-cache'
FORMAT = 1


def source_hash(tools=TOOLS):
    """binq's own source, and the other tools it uses."""
    h = hashlib.sha256()
    for p in sorted([*tools.glob('*.py'), *tools.glob('binqlib/**/*.py'), *tools.glob('binqlib/**/*.js')]):
        h.update(f'{p.relative_to(tools)}\0'.encode() + hashlib.sha256(p.read_bytes()).digest())
    return h.hexdigest()


def versions():
    out = {'python': sys.version, 'mac': platform.mac_ver()[0], 'machine': platform.machine()}
    for name in ('capstone', 'lief', 'z3-solver', 'numpy', 'quickjs'):
        try: out[name] = metadata.version(name)
        except metadata.PackageNotFoundError: out[name] = None
    return out


SOURCE, VERSIONS = source_hash(), versions()        # as they were when this program started


def from_settings(off=False):
    """The cache the person asked for. BINQ_CACHE may be 'off' or a folder."""
    asked = os.environ.get('BINQ_CACHE', '')
    if off or asked.lower() in ('off', '0', 'no'): return None
    return Cache(asked or DEFAULT)


class Cache:
    def __init__(self, folder):
        self.folder = Path(folder)

    def key(self, host, plan):
        """(key, files) for a plan, or None if its answer must not be kept."""
        engine = host.engine
        if any(n['op'].startswith('oracle.') or n['op'] == 'doc.list' for n in plan['nodes']): return None
        try: question = engine.fingerprint(plan)
        except BinqError: return None           # the real run says what is wrong
        if question is None: return None
        files = engine.sources()
        where = {name: str(host.may_read(resolve(name, host.swaps))) for name in files}
        text = json.dumps([FORMAT, question, sorted(files.items()), sorted(where.items()), engine.strict, SOURCE, VERSIONS], sort_keys=True)
        return hashlib.sha256(text.encode()).hexdigest(), files

    def path(self, key):
        return self.folder / key[:2] / f'{key}.json'

    def get(self, key):
        """The saved record, or None. A record that is damaged in any way counts as missing."""
        try:
            record = json.loads(self.path(key).read_text())
            body = record['body']
            if record['check'] != check(body) or body['key'] != key: return None
            e = body['evidence']
            if not all(isinstance(e[k], t) for k, t in (('files', dict), ('assumptions', dict), ('warnings', list), ('unchecked', dict), ('basis', str))): return None
            return {'value': body['value'], 'evidence': e}
        except (OSError, ValueError, KeyError, TypeError, RecursionError):
            return None

    def put(self, key, value, evidence):
        """Save an answer. Not being able to save is never an error."""
        body = {'key': key, 'value': value, 'evidence': {k: getattr(evidence, k) for k in ('files', 'assumptions', 'warnings', 'unchecked', 'basis')}}
        temp = None
        try:
            text = json.dumps({'body': body, 'check': check(body)}, allow_nan=False)
            if json.loads(text)['body'] != body: return False           # would come back different
            path = self.path(key)
            path.parent.mkdir(parents=True, exist_ok=True)
            handle, temp = tempfile.mkstemp(dir=path.parent, suffix='.tmp')
            with os.fdopen(handle, 'w') as f: f.write(text)
            os.replace(temp, path)
            return True
        except (OSError, ValueError, TypeError, RecursionError):
            if temp and os.path.exists(temp): os.unlink(temp)
            return False

    def entries(self):
        return sorted(self.folder.glob('??/*.json'))

    def clear(self):
        found = self.entries()
        for p in found: p.unlink(missing_ok=True)
        return len(found)


def check(body):
    return hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
