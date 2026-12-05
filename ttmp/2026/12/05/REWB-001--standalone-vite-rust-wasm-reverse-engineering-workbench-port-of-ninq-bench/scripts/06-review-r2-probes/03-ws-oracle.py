# review-r2 probe: what the original answers for eval() snippets that use workspace.* / workspaces.*, for
# App.mutate and for POST /ws/<name>/state, and what each leaves behind (script, state_now, history), to check the
# task-W designs' claims. Each case runs on a fresh copy of the state folder.
# Usage: <venv python> -I 03-ws-oracle.py <repo> <state folder (read only)> <scratch dir> <out.json>
# The state folder is copied once into <scratch>/base (made writable; the toy driver is built there once), then
# each case gets its own copy of that base.
import sys, os, json, shutil
from pathlib import Path
REPO, SRC, SCRATCH, OUT = Path(sys.argv[1]), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve(), Path(sys.argv[4]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
from binqlib.host import BinqError

import subprocess
BASE = SCRATCH / 'base'
if not BASE.exists():
    SCRATCH.mkdir(parents=True, exist_ok=True)
    subprocess.run(['cp', '-a', str(SRC), str(BASE)], check=True)
    subprocess.run(['chmod', '-R', 'u+w', str(BASE)], check=True)
    toy.build(BASE)

def fresh(i):
    st = SCRATCH / f'case-{i}'
    if st.exists(): shutil.rmtree(st)
    subprocess.run(['cp', '-a', str(BASE), str(st)], check=True)
    host.DEMOS.clear(); host.DEMOS.update({k: str(v) for k, v in demos.build(st).items()})
    toy.build(st)
    swaps = {k: str(v) for k, v in toy.swaps(st).items()}
    config = {'state': str(st), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(st)],
              'write': [str(st / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
    return server.App(config), st

def leftovers(app, name):
    return {'script_tail': app.workspaces.read(name)[-400:], 'state': app.state_now(name),
            'history': [{k: v for k, v in h.items() if k != 'time'} for h in app.history(name).list(30)], 'seq': app.seq}

def step(app, s):
    kind = s[0]
    try:
        if kind == 'eval':
            _, name, code = s
            r = app.runner(name).eval(app.workspaces.read(name), code, app.overlay(name))
            app.event('eval', name=name, by='person')
            r.pop('ms', None)
            return {'ok': True, 'answer': r}
        if kind == 'mutate':
            _, name, body, actor = s
            r = app.mutate(name, body, actor=actor)
            return {'ok': True, 'answer': {k: (v if k != 'bench' else {'keys': sorted(v)}) for k, v in r.items()}}
        if kind == 'post':
            _, name, body = s
            app.mutate(name, body, actor='person')
            r = {**app.run(name), 'seq': app.seq}
            return {'ok': True, 'keys': sorted(r), 'answer': {k: r.get(k) for k in ('state', 'problem', 'title', 'seq', 'history', 'rev', 'ids')}}
        if kind == 'run':
            _, name = s
            r = app.run(name)
            return {'ok': True, 'keys': sorted(r)}
    except BinqError as e:
        return {'ok': False, 'error': str(e), 'hint': e.hint}
    except Exception as e:
        return {'ok': False, 'python': f'{type(e).__name__}: {e}'}

NEW = json.dumps("import { ui } from 'ninq/ui'\nexport default ui.bench('M', { n: ui.note('hi') })\n")    # a JS string literal
CASES = {
  'name': [('eval', 'state', 'return workspace.name()')],
  'dispatch-why': [('eval', 'state', "return workspace.dispatch({ type: 'tasks/move', id: 5, to: 'done' }, { why: 'probe' })")],
  'dispatch-then-read': [('eval', 'state', "workspace.dispatch({ type: 'tasks/move', id: 5, to: 'done' }); return [workspace.state().tasks[4], ui.state().tasks[4]]")],
  'run-mid-eval': [('eval', 'files', "log('before'); workspace.select('x', 1); const r = workspace.run(); log('after'); return r")],
  'run-twice-then': [('eval', 'files', "const r = workspace.run(); return [r, workspace.name()]"), ('run', 'files')],
  'tiles-fresh': [('eval', 'files', 'return workspace.tiles()')],
  'tile-missing': [('eval', 'firmware', "return workspace.tile('nope')")],
  'undo-nothing': [('eval', 'state', 'return workspace.undo()')],
  'undo-redo': [('eval', 'state', "workspace.dispatch({ type: 'tasks/move', id: 5, to: 'done' }); workspace.undo(); const r = workspace.redo(); return [r, workspace.history()]")],
  'write-bad': [('eval', 'state', "return workspace.write('let = (')")],
  'write-force': [('eval', 'state', f"return workspace.write({NEW}, {{ force: true }})")],
  'edit': [('eval', 'state', "return workspace.edit('Widgets over', 'Widgets on')")],
  'edit-twice': [('eval', 'state', "return workspace.edit('ui', 'UI')")],
  'addTile-dock': [('eval', 'state', "return workspace.addTile('extra', \"ui.note('hi')\", { dock: 'right' })")],
  'removeTile': [('eval', 'state', "return workspace.removeTile('board')")],
  'wss-create': [('eval', 'state', f"return workspaces.create('made', {{ source: {NEW} }})")],
  'wss-open': [('eval', 'state', "return [workspaces.open('files')]")],
  'wss-open-missing': [('eval', 'state', "return workspaces.open('nope')")],
  'refresh': [('eval', 'state', 'return workspace.refresh()')],
  'blame-restore': [('eval', 'state', "workspace.dispatch({ type: 'tasks/move', id: 5, to: 'done' }); workspace.dispatch({ type: 'tasks/move', id: 4, to: 'done' }); return [workspace.blame(), workspace.restore(0)]")],
  'first-bench-tiles': [('eval', 'first-bench', 'return workspace.tiles()')],
  'first-bench-select': [('eval', 'first-bench', "workspace.select('fns', { name: 'main' }); return workspace.state().selection")],
  'mutate-title': [('mutate', 'state', {'op': 'title'}, 'person')],
  'mutate-unknown': [('mutate', 'state', {'op': 'nope'}, 'person')],
  'mutate-select': [('mutate', 'state', {'op': 'select', 'id': 'board', 'value': 1}, 'person')],
  'mutate-write': [('mutate', 'state', {'op': 'write', 'source': "import { ui } from 'ninq/ui'\nexport default ui.bench('M', {})\n"}, 'person')],
  'post-select': [('post', 'state', {'op': 'select', 'id': 'board', 'value': 2})],
  'post-title': [('post', 'state', {'op': 'title'})],
}
ONLY = sys.argv[5].split(',') if len(sys.argv) > 5 else None     # rerun some cases into the same file
out = json.loads(OUT.read_text()) if ONLY and OUT.exists() else {}
for i, (cname, steps) in enumerate(CASES.items()):
    if ONLY and cname not in ONLY: continue
    app, st = fresh(i)
    res = []
    for s in steps:
        res.append({'step': [x if not isinstance(x, dict) else x for x in s], **step(app, s)})
    out[cname] = {'steps': res, 'after': leftovers(app, steps[0][1])}
    shutil.rmtree(st)
text = json.dumps(out, indent=1, default=str).replace(str(SCRATCH), '<scratch>')
import re
text = re.sub(r'<scratch>/case-\d+', '<state>', text)
OUT.write_text(text)
print(len(out), 'cases')
