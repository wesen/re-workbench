# Check the three review claims against the Python original.
# Usage: python -I 07-cosplay-E-verify.py <repo> <state> <out.json>
import sys, os, json, shutil, tempfile
from pathlib import Path

REPO, STATE0, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools'))
os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
from binqlib.host import BinqError


def make_app(state, run=()):
    host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    toy.build(state)
    swaps = {k: str(v) for k, v in toy.swaps(state).items()}
    config = {'state': str(state), 'allow': [], 'read': [str(state)], 'write': [str(state / 'out')], 'swaps': swaps,
              'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
    app = server.App(config)
    for name in run:
        app.run(name)
    return app


CASES = [
    # (name, workspaces to run first, code)
    ('run-resets-the-eval-host', ('files',),
     "log('before'); const a = workspace.select('x', 1); log('selected'); const r = workspace.run(); log('after'); return { r, a }"),
    ('run-on-a-bench-that-never-ran', (),
     "const r = workspace.run(); return { r, tiles: Object.keys(workspace.tiles().tiles), state: Object.keys(workspace.state()) }"),
    ('tiles-on-a-bench-that-never-ran', (), "return workspace.tiles().tiles"),
    ('tile-on-a-bench-that-never-ran', (), "const t = workspace.tile('rows'); return { kind: t.kind, n: (t.value || []).length, err: t.error }"),
    ('docs-on-a-bench-that-never-ran', (), "const d = workspace.docs(); return { root: d.root, types: d.types.map(t => t.name) }"),
    ('refresh-nested-fresh', (), "return workspace.refresh('rows')"),
    ('refresh-nested-ran', ('files',), "return workspace.refresh('rows')"),
    ('tiles-once-ran', ('files',), "const t = workspace.tiles(); return { title: t.title, ids: Object.keys(t.tiles).sort() }"),
    ('logs-and-changed-after-run', ('files',), "const r = workspace.run(); log('x'); return { r, logs: 1 }"),
    ('undo-after-run', ('files',), "workspace.setParam('which', 'a.png'); workspace.run(); return workspace.undo()"),
    ('mutate-write-then-state', ('files',),
     "workspace.write(workspace.script().replace('files', 'FILES')); return { s: workspace.state(), h: workspace.history(3) }"),
]

out = []
tmp = Path(tempfile.mkdtemp())
for name, run, code in CASES:
    state = tmp / name
    shutil.copytree(STATE0, state)
    for p in state.rglob('*'):
        p.chmod(p.stat().st_mode | 0o200)
    state.chmod(state.stat().st_mode | 0o200)
    app = make_app(state, run)
    ws = 'files'
    try:
        r = app.runner(ws).eval(app.workspaces.read(ws), code, app.overlay(ws))
        r.pop('ms', None)
        answer = {'ok': True, 'answer': r}
    except BinqError as e:
        answer = {'ok': False, 'error': str(e)}
    left = {'script': app.workspaces.read(ws), 'state': app.state_now(ws),
            'history': app.history(ws).list(30), 'counts': app.history(ws).counts()}
    out.append({'case': name, 'run': list(run), 'ws': ws, 'code': code, **answer, 'left': left})
    print(name, (answer.get('error') or json.dumps(answer.get('answer'))[:200]).replace('\n', ' '))

OUT.write_text(json.dumps(out, indent=1, default=str).replace(str(STATE0), '<state>').replace(str(tmp), '<tmp>'))
print(len(out), 'cases ->', OUT)
