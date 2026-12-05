#!/usr/bin/env python3
"""Run workspace scripts in the Python original (server.App in-process, each on a fresh copy of a pristine state) and
write their tiles in the shape of round 2's oracle ({S: [...], W: [], M: []}), so that r2/results/hidden-r2.test.ts
(R2_ONLY=S) compares the port's tiles with them: problem, tile ids, kind/title/value/error/evidence/status and hash.
Usage: .venv-golden/bin/python -I 02-record-scripts.py <repo> <pristine state> <tmp dir> <out.json> <script.js>...
A script's workspace is named after its file (without .js)."""
import sys, os, json, shutil
from pathlib import Path
REPO, PRISTINE, TMP, OUT = Path(sys.argv[1]), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve(), Path(sys.argv[4])
SCRIPTS = [Path(p).resolve() for p in sys.argv[5:]]
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
DROP = {'time', 'modified', 'ms', 'seq'}
def clean(x):
    if isinstance(x, dict): return {k: clean(v) for k, v in x.items() if k not in DROP}
    if isinstance(x, (list, tuple)): return [clean(v) for v in x]
    return x
def fresh():
    state = TMP / 'state'
    if state.exists(): shutil.rmtree(state)
    shutil.copytree(PRISTINE, state)
    host.DEMOS.clear(); host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    toy.build(state)
    swaps = {k: str(v) for k, v in toy.swaps(state).items()}
    config = {'state': str(state), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(state)],
              'write': [str(state / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
    return server.App(config), state
def dump(x, state): return json.loads(json.dumps(clean(x), default=str).replace(str(state), '<state>'))
cases = []
for f in SCRIPTS:
    name, source = f.stem, f.read_text()
    app, state = fresh()
    app.create(name, source=source)
    out = app.run(name, force=True)
    tiles = {k: {kk: t.get(kk) for kk in ('kind', 'title', 'value', 'error', 'evidence', 'status', 'hash')} for k, t in (out.get('tiles') or {}).items()}
    cases.append(dump({'name': name, 'source': source, 'problem': out.get('problem'), 'title': out.get('title'), 'tiles': tiles}, state))
    errs = [k for k, t in tiles.items() if t.get('error')]
    print(f'{name}: {len(tiles)} tiles, problem={str(out.get("problem"))[:120]!r}, tile errors={errs}')
OUT.write_text(json.dumps({'S': cases, 'W': [], 'M': []}, indent=1))
