#!/usr/bin/env python3
"""Record golden JSON from the original ninq bench (the Python App, in-process) for the standalone app.

    .venv-golden/bin/python -I tools/golden/record.py --state build/ninq-state --out golden

Run tools/golden/prepare.sh for a fresh clone (Python env, compiler workaround, generated fixtures). Like
`ninq ui --toy --seed all`, this builds the demos and the toy driver, writes the fixtures and seeds one workspace per
preset in the state folder (once); then, for every workspace:

    golden/ws/<name>.json   { name, ms, full, wire, docs, history, blame, error? }
        full    App.run(name): every tile worked out (no budget), values not cut
        wire    server.wire(full): what GET /api/ws/<name> sends the page
        docs    App.bench_docs(name)       (GET ws/<name>/docs)
        blame   App.blame(name)            (GET ws/<name>/blame)
        history App.history(name).list()   (GET ws/<name>/history)
    golden/info.json        what GET /api/info answers, without the per-run sequence number
    golden/demos.json       demo: and epson: names → file paths in the state folder
    golden/bundle/state/    the files runs read (demos/, toy/, ui/fixtures/), at the same paths below the state
                            folder; the web app's worker serves them as its file system (P1)
    golden/bundle/files.json  [{path, size}] of those files, relative to the state folder

JSON is written the way server.py sends it (default=str), keys in their original order.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import traceback
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'


PLACES = []                                               # (absolute path, placeholder): set in main()


def dump(x):
    # keys keep their order: it is meaningful (tile order is the bench's ids; store.js diff compares JSON text)
    text = json.dumps(x, ensure_ascii=False, default=str, indent=1)
    for path, name in PLACES: text = text.replace(path, name)   # machine-independent: no home folders in goldens
    return text


BUNDLED = ('demos', 'toy', 'ui/fixtures')
VIRTUAL_STATE = '/ninq-state'                           # web/src/worker/vfs.ts: STATE


def bundle(state, out):
    """Copy what runs read from the state folder (binaries, toy driver, fixtures) into out/state, and list it."""
    import shutil
    if (out / 'state').exists(): shutil.rmtree(out / 'state')
    files = []
    for part in BUNDLED:
        for f in sorted((state / part).rglob('*')):
            if not f.is_file() or f.suffix in ('.o', '.c', '.cc', '.cpp', '.h'): continue   # built outputs only
            rel = f.relative_to(state)
            (out / 'state' / rel).parent.mkdir(parents=True, exist_ok=True)
            data = f.read_bytes()
            if str(state).encode() in data:                     # text that names the state folder (crash.ips): the
                data = data.replace(str(state).encode(), VIRTUAL_STATE.encode())   # worker's path for it, no home folder
            (out / 'state' / rel).write_bytes(data)
            shutil.copystat(f, out / 'state' / rel)
            files.append({'path': rel.as_posix(), 'size': len(data), 'mode': f.stat().st_mode & 0o777})
    (out / 'files.json').write_text(json.dumps(files, indent=1))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--state', default=str(REPO / 'build' / 'ninq-state'))
    ap.add_argument('--out', default=str(REPO / 'golden'))
    ap.add_argument('--only', action='append', default=[], help='record only these workspaces')
    ap.add_argument('--bundle-only', action='store_true', help='only copy the bundle (the state folder must be built)')
    args = ap.parse_args(argv)

    sys.path.insert(0, str(ORIGINAL / 'tools'))
    os.chdir(ORIGINAL)                                    # the original resolves some paths from the repo root
    from ninqlib import bench, demos, host, server, toy

    state = Path(args.state).resolve()
    state.mkdir(parents=True, exist_ok=True)
    PLACES[:] = [(str(state), '<state>'), (str(ORIGINAL), '<original>'), (str(REPO), '<repo>')]
    host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    built = toy.build(state)
    swaps = {k: str(v) for k, v in toy.swaps(state).items()}
    demos.fixtures(state, built['13.51'])
    folder = state / 'workspaces'
    spaces = bench.Workspaces(folder)
    if not spaces.list():                                  # as `ninq ui --seed all` does on its first start
        import shutil
        (folder / 'lib').mkdir(parents=True, exist_ok=True)
        for lib in (ORIGINAL / 'tools' / 'ninqlib' / 'examples' / 'lib').glob('*.js'):
            if not (folder / 'lib' / lib.name).exists(): shutil.copy2(lib, folder / 'lib' / lib.name)
        for p in bench.presets(): spaces.create(p['id'].split('-', 1)[1], preset=p['id'])
    config = {'state': str(state), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(state)],
              'write': [str(state / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False,
              'budget': None, 'watch': False}
    app = server.App(config)

    out = Path(args.out)
    bundle(state, out / 'bundle')
    if args.bundle_only: return 0
    (out / 'ws').mkdir(parents=True, exist_ok=True)
    (out / 'demos.json').write_text(dump({'demos': dict(host.DEMOS), 'swaps': swaps, 'state': str(state)}))
    names = [w['name'] for w in spaces.list()]
    info = {'workspaces': spaces.list(), 'presets': bench.presets(), 'agent': app.agent.describe()}
    (out / 'info.json').write_text(dump(info))

    failures = 0
    for name in names:
        if args.only and name not in args.only: continue
        rec = {'name': name}
        t0 = time.time()
        try:
            full = app.run(name, force=True)
            rec['ms'] = round((time.time() - t0) * 1000)
            rec['full'] = full
            rec['wire'] = server.wire(full)
            rec['docs'] = app.bench_docs(name)
            rec['blame'] = app.blame(name)
            rec['history'] = app.history(name).list()
        except Exception as e:                            # record it and go on: a golden file says what failed
            failures += 1
            rec['ms'] = round((time.time() - t0) * 1000)
            rec['error'] = f'{type(e).__name__}: {e}'
            rec['traceback'] = traceback.format_exc()[-2000:]
        tiles = (rec.get('full') or {}).get('tiles') or {}
        errs = [k for k, t in tiles.items() if t.get('error')]
        text = dump(rec)
        (out / 'ws' / f'{name}.json').write_text(text)
        print(f"{name:22} {len(tiles):3} tiles {rec['ms']:7} ms {len(text) / 1024:8.0f} KiB"
              f"{'  ERROR ' + rec['error'][:100] if rec.get('error') else ''}"
              f"{'  tile errors: ' + ','.join(errs) if errs else ''}"
              f"{'  problem: ' + str(rec['full'].get('problem'))[:100] if rec.get('full', {}).get('problem') else ''}", flush=True)
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
