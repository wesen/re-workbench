# A probe: what the original's eval() answers for workspace.* and workspaces.*, and what POST /state does.
# Runs server.App in-process on a copy of the state folder (the run changes the copy: start from a fresh one).
# Usage: .venv-golden/bin/python -I 06-cosplay-G-probe.py <repo> <state copy>
import sys, os, json
from pathlib import Path
REPO, STATE = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
from binqlib.host import BinqError
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
toy.build(STATE)
swaps = {k: str(v) for k, v in toy.swaps(STATE).items()}
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

def show(what, v, most=900):
    print(f'--- {what}')
    print(json.dumps(v, indent=1, default=str)[:most])

def ev(name, code):
    try:
        r = app.runner(name).eval(app.workspaces.read(name), code, app.overlay(name))
        r.pop('ms', None)
        show(f'eval {name}: {code!r}', r, 2500)
    except BinqError as e:
        show(f'eval {name}: {code!r}  RAISED', str(e))

def can(name, code):
    show(f'eval {name}: {code!r}  RAISED?', _can(name, code))

def _can(name, code):
    try:
        return app.runner(name).eval(app.workspaces.read(name), code, app.overlay(name))
    except BinqError as e:
        return {'RAISED': str(e)}

app.run('state')
show('state tiles()', app.runner('state').last and app.tile_summaries('state')['tiles'], 1200)
ev('state', 'return workspace.tile("image")')
ev('state', 'return workspace.docs().root')
ev('state', 'return workspace.blame(["tasks"])')
ev('state', 'return workspace.refresh(["image"])')
ev('state', 'return workspace.restore(0)')
ev('state', 'return workspace.redo()')
ev('state', 'return workspace.history(3).map(h => h.kind)')
ev('state', 'return workspace.addTile("extra", "ui.note(\'hi\')", { dock: "right", near: "board" })')
show('state script has the tile', [l for l in app.workspaces.read('state').splitlines() if 'extra' in l])
ev('state', 'return workspace.removeTile("extra")')
ev('state', 'return workspace.title("x")')
ev('state', 'return workspace.setParam("nope", 1)')
ev('state', 'return workspace.nothing()')
ev('state', 'return workspaces.create("scratch", { preset: "i-files" })')
ev('state', 'return workspaces.open("nope")')
ev('state', 'return workspaces.create("scratch", { preset: "i-files" })')
show('history of state', app.history('state').list(30))
show('list has scratch', [w['name'] for w in app.workspaces.list() if w['name'].startswith('scr')])

# POST /state: server.py's route does app.mutate(name, b, actor='person') then app.run(name)
def state_post(name, body):
    try:
        m = app.mutate(name, body, actor='person')
        out = {**app.run(name), 'seq': app.seq}
        out.pop('ms', None); out.get('bench', {}).pop('ms', None) if isinstance(out.get('bench'), dict) else None
        show(f'POST state {name} {body}', {'mutate': {k: v for k, v in m.items() if k != 'state'} if isinstance(m, dict) else m, 'answer keys': sorted(out), 'changed': out.get('changed'),
             'rerun': out.get('rerun'), 'rev': out.get('rev'), 'history': out.get('history'), 'state.tasks0': (out.get('state') or {}).get('tasks', [None])[0],
             'tiles': list((out.get('tiles') or out.get('bench', {}).get('tiles') or {})), 'title': (out.get('title') or out.get('bench', {}).get('title'))}, 1500)
    except BinqError as e:
        show(f'POST state {name} {body}  RAISED', str(e))

state_post('state', {'op': 'select', 'id': 'board', 'value': {'id': 3}})
state_post('state', {'op': 'setParam', 'name': 'address', 'value': 5})
state_post('firmware', {'op': 'setParam', 'name': 'address', 'value': 4256})
state_post('state', {'op': 'close', 'id': 'board'})
state_post('state', {'op': 'openTile', 'id': 'board'})
state_post('state', {'op': 'setLayout', 'layout': {'tabs': ['board'], 'active': 'board'}})
state_post('state', {'op': 'dock', 'id': 'board', 'where': 'right', 'target': 'settings'})
state_post('firmware', {'op': 'edit', 'old': 'not in the script', 'new': 'x'})
state_post('firmware', {'op': 'write', 'source': 'const = 1'})
state_post('firmware', {'op': 'title'})
state_post('firmware', {'op': 'nope'})
show('firmware script after the failed writes', app.workspaces.read('firmware')[:80])
show('history of firmware', app.history('firmware').list(6))


# --- the review's cases: run() inside a snippet, tiles() on a bench with no run yet, seq, restore ---------------
print('=== review cases (fresh state each) ===')
import shutil, tempfile
SRC = Path(os.environ['PRISTINE'])

def fresh():
    d = Path(tempfile.mkdtemp()) / 'state'
    shutil.copytree(SRC, d)
    a = server.App({**config, 'state': str(d)})
    a.workspaces.root  # noqa
    return a

def case(what, fn):
    a = fresh()
    try:
        print(f'--- {what}')
        print(json.dumps(fn(a), indent=1, default=str)[:2500])
    finally:
        pass

case("files: log/select/run/log", lambda a: (lambda h: h)(a.runner('files').eval(a.workspaces.read('files'),
      "log('before'); workspace.select('x', 1); const r = workspace.run(); log('after'); return r", a.overlay('files'))))
case("files: what run() left in the host", lambda a: (lambda r: {'last': r.last and r.last['script'][:20], 'gen': r.gen})(a.runner('files')))
case("first-bench: tiles() with no run yet", lambda a: {'fns': a.tile_summaries('first-bench')['tiles'].get('fns', {}).get('kind'),
      'rows': len(a.tile_value('first-bench', 'fns')['value'] or []), 'title': a.tile_summaries('first-bench')['title'],
      'ids': list(a.tile_summaries('first-bench')['tiles']), 'last': a.runner('first-bench').last})
case("state: two dispatches then restore(0)", lambda a: a.runner('state').eval(a.workspaces.read('state'),
      "workspace.dispatch({type:'tasks/move', id:1, to:'todo'}); workspace.dispatch({type:'tasks/move', id:2, to:'done'});"
      " return workspace.restore(0)", a.overlay('state')))
case("state: history kinds after that", lambda a: a.history('state').list(9))
case("state: tiles() on a fresh app", lambda a: a.runner('state').eval(a.workspaces.read('state'), 'return workspace.tiles()', a.overlay('state')))
case("state: seq of two changes in one snippet", lambda a: a.runner('state').eval(a.workspaces.read('state'),
      "const a = workspace.select('x', 1); const b = workspace.setParam('p', 2); return [a.seq, b.seq]", a.overlay('state')))
