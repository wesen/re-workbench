# The oracle for cosplay-D (round 2): what the Python original answers for snippets that use workspace.* and
# workspaces.*, and for POST ws/<name>/state, and what each call leaves behind (script, state, history).
# Runs server.App in-process on a copy of the state folder (so the real one is not changed), in one order, one App:
# the test replays the same steps in the same order on one fresh App.
#
# The workspaces it uses are put back to their preset source first: the shared state folder carries state that
# earlier runs wrote into it, and the worker seeds a workspace per preset (workspaces.ts seed()).
# Usage: <venv>/bin/python -I 02-record-ws.py <repo> <state copy> <out.json>
import sys, os, json
from pathlib import Path
REPO, STATE, OUT = Path(sys.argv[1]), Path(sys.argv[2]).resolve(), Path(sys.argv[3])
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
from ninqlib import bench as B
from binqlib.host import BinqError
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
toy.build(STATE)
swaps = {k: str(v) for k, v in toy.swaps(STATE).items()}
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

# each step: ('eval', ws, code) or ('state', ws, body) for POST ws/<name>/state
STEPS = [
  # --- reads: what a snippet sees of its workspace and of the others --------------------------------------------
  ('eval', 'state', 'return workspace.name()'),
  ('eval', 'state', 'return workspace.script().length'),
  ('eval', 'state', 'return Object.keys(workspace.state()).sort()'),
  ('eval', 'state', 'return workspace.layout()'),
  ('eval', 'state', 'return workspace.history(3)'),
  ('eval', 'state', 'return workspace.blame()'),
  ('eval', 'state', "return workspace.blame('tasks', 'settings')"),
  ('eval', 'state', 'return [workspace.docs().root, workspace.docs().types.length]'),
  ('eval', 'state', 'return workspace.tiles()'),
  ('eval', 'state', "return workspace.tile('board').kind"),
  ('eval', 'state', 'return workspace.tile("nope")'),
  ('eval', 'first-bench', 'return workspace.tiles()'),
  ('eval', 'first-bench', "return workspace.tile('fns').value.length"),
  ('eval', 'first-bench', 'return workspace.docs().types.length'),
  ('eval', 'state', 'return workspace.run()'),
  # log('before') is wiped by the run: the original runs on the eval's own host (bench.py Runner.reset)
  ('eval', 'state', "log('before'); workspace.select('board', 1); const r = workspace.run(); log('after'); return r"),
  ('eval', 'first-bench', 'return workspace.run()'),
  ('eval', 'state', 'return workspaces.list().length'),
  ('eval', 'state', 'return workspaces.presets().length'),
  ('eval', 'state', 'return workspaces.list()[0].name'),
  # --- mutations of the state ----------------------------------------------------------------------------------
  ('eval', 'state', "return workspace.dispatch({ type: 'tasks/move', id: 1, to: 'todo' })"),
  ('eval', 'state', "return workspace.dispatch([{ type: 'tasks/move', id: 2, to: 'done' }], { why: 'a test moved it' })"),
  ('eval', 'state', "return workspace.dispatch({ type: 'nope/nothing' })"),
  ('eval', 'state', "return workspace.select('board', { id: 3 })"),
  ('eval', 'state', "return workspace.goto({ fn: 'main' })"),
  ('eval', 'state', 'return workspace.blame()'),
  ('eval', 'state', 'return workspace.undo()'),
  ('eval', 'state', 'return workspace.redo()'),
  ('eval', 'state', 'return workspace.history(2)'),
  ('eval', 'state', 'return workspace.restore(0)'),
  ('eval', 'state', 'return workspace.restore(99)'),
  ('eval', 'params', "return workspace.setParam('minSize', 800)"),
  ('eval', 'params', "return workspace.dispatch({ type: 'params/set', name: 'named', value: true })"),
  ('eval', 'first-bench', 'return workspace.undo()'),
  ('eval', 'first-bench', 'return workspace.redo()'),
  ('eval', 'first-bench', 'return workspace.history(3)'),
  ('eval', 'first-bench', 'return workspace.restore(0)'),
  ('eval', 'first-bench', 'return workspace.restore(99)'),
  ('eval', 'state', "return workspace.setLayout({ split: 'row', children: [{ tabs: ['board'], active: 'board' }] })"),
  ('eval', 'state', "return workspace.close('chunks')"),
  ('eval', 'state', "return workspace.open('chunks')"),
  ('eval', 'state', "return workspace.dock('board', 'right', 'log')"),
  ('eval', 'state', 'return workspace.refresh()'),
  ('eval', 'state', "return workspace.refresh('board')"),
  # --- script edits --------------------------------------------------------------------------------------------
  ('eval', 'files', 'return workspace.script().length'),
  ('eval', 'files', "return workspace.edit('// ', '// edited ')"),
  ('eval', 'files', "return workspace.edit('no such text', 'x')"),
  ('eval', 'files', "return workspace.addTile('extra', 'ui.note(\"hi\")')"),
  ('eval', 'files', "return workspace.addTile('extra', 'ui.note(\"again\")')"),
  ('eval', 'files', "return workspace.removeTile('extra')"),
  ('eval', 'files', "return workspace.removeTile('no-such-tile')"),
  ('eval', 'files', "return workspace.write(workspace.script().replace('// edited ', '// W '))"),
  ('eval', 'files', "return workspace.write('this is not js {{')"),
  ('eval', 'files', "return workspace.write('this is not js {{', { force: true })"),
  # that left a script that does not parse: put one back (the state of a script that does not parse raises)
  ('eval', 'files', "return workspace.write(workspace.script().replace('this is not js {{', '// fixed'))"),
  ('eval', 'files', "return workspace.addTile('extra2', 'ui.note(\"docked\")', { dock: 'right', near: 'entropy' })"),
  ('eval', 'state', "return workspace.nothingAtAll('x')"),
  ('eval', 'state', "return workspaces.create('made-by-eval')"),
  ('eval', 'state', "return workspaces.create('made-by-eval')"),
  ('eval', 'state', "return workspaces.create('with-source', { source: 'export default 1\\n' })"),
  ('eval', 'state', "return workspaces.open('made-by-eval')"),
  ('eval', 'state', "return workspaces.open('no-such-ws')"),
  ('eval', 'state', "return workspaces.nothingAtAll()"),
  ('eval', 'state', "log('one'); workspace.select('board', 2); log('two'); return [1, 2]"),
  # --- the old /state API --------------------------------------------------------------------------------------
  ('state', 'state', {'op': 'select', 'id': 'board', 'value': {'id': 4}}),
  ('state', 'state', {'op': 'setParam', 'name': 'x', 'value': 1}),
  ('state', 'state', {'op': 'dock', 'id': 'board', 'where': 'right', 'target': 'log'}),
  ('state', 'state', {'op': 'close', 'id': 'chunks'}),
  ('state', 'state', {'op': 'openTile', 'id': 'chunks'}),
  ('state', 'state', {'op': 'edit', 'old': '// ', 'new': '// S '}),
  ('state', 'state', {'op': 'edit', 'old': 'no such text', 'new': 'x'}),
  ('state', 'files', {'op': 'write', 'source': None}),                 # filled in below: files + '// a note'
  ('state', 'files', {'op': 'addTile', 'id': 'extra', 'expr': 'ui.note("state api")', 'dock': 'right'}),
  ('state', 'files', {'op': 'removeTile', 'id': 'extra'}),
  ('state', 'files', {'op': 'removeTile', 'id': 'no-such-tile'}),
  ('state', 'files', {'op': 'noSuchOp'}),
  ('state', 'files', {'op': 'title'}),
  ('state', 'files', {'op': 'write', 'source': 'this is not js {{'}),
  # dashes are not a workspace name
  ('state', 'no-such-ws', {'op': 'select', 'id': 'x', 'value': 1}),
]

# the workspaces this recording uses, from their preset (the state folder's own copies carry state of earlier runs)
USED = {'state': 'j-state', 'files': 'i-files', 'params': 'c-params', 'first-bench': 'a-first-bench'}
for name, pid in USED.items():
    app.workspaces.write(name, B.preset_source(pid))
# POST /state with a script body: the pristine files bench with a line added
note = app.workspaces.read('files') + '// a note\n'
STEPS = [(k, n, dict(b, source=note)) if k == 'state' and b.get('op') == 'write' and b.get('source') is None else (k, n, b)
         for (k, n, b) in STEPS]

def snapshot(name):
    script = app.workspaces.read(name)
    try: state = app.state_now(name)
    except BinqError as exc: state = {'problem': str(exc)}          # a script that does not parse
    try: history = app.history(name).list(50)
    except BinqError as exc: history = {'problem': str(exc)}
    return {'script': script, 'state': state, 'history': history}

out = []
for kind, name, arg in STEPS:
    rec = {'kind': kind, 'name': name}
    if kind == 'eval':
        rec['code'] = arg
    else:
        rec['body'] = arg
    try: rec['before'] = app.workspaces.read(name)
    except BinqError as exc: rec['before'] = None
    try:
        if kind == 'eval':
            answer = app.runner(name).eval(app.workspaces.read(name), arg, app.overlay(name))
            answer.pop('ms', None)
            app.event('eval', name=name, by='person')       # what the route does (and the worker's App.eval does)
        else:
            app.mutate(name, arg, actor='person')
            answer = {**app.run(name), 'seq': app.seq}
            answer.pop('ms', None)
            for t in (answer.get('tiles') or {}).values(): t.pop('ms', None)
        rec['ok'], rec['answer'] = True, answer
    except BinqError as exc:
        rec['ok'], rec['error'] = False, str(exc)
    if kind == 'eval' and rec['ok'] and rec['name'] != 'no-such-ws':
        rec['after'] = snapshot(name)
    out.append(rec)

# the workspaces the eval made and opened
out.append({'kind': 'list', 'after': {'workspaces': [w['name'] for w in app.workspaces.list()]}})
text = json.dumps(out, indent=1, default=str).replace(str(STATE), '<state>')
OUT.write_text(text)
print(len(out), 'steps;', sum(1 for r in out if r.get('ok') is False), 'errors')
