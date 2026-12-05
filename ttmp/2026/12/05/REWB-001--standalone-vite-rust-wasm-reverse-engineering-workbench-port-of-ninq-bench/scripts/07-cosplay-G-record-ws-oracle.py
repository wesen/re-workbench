# Records what the Python original answers for workspace.* / workspaces.* inside eval(), and for POST /state, so the
# port's tests can compare with the original instead of with values worked out by hand.
#
# One case = one fresh copy of the state folder and one fresh server.App, so cases are independent and both sides
# start from the seeded presets. For every case it records the answer (or the message it raised) and what the call
# left behind: the workspace's script, its state and its history (with the wall clock dropped).
#
# Usage: .venv-golden/bin/python -I 07-cosplay-G-record-ws-oracle.py <repo> <pristine state folder> <out.json>
#   <pristine state folder> is a copy of the shared ninq-state that no run has changed yet
#   (cp -a <shared>/ninq-state build/ninq-state, then chmod -R u+w build/ninq-state).
import hashlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

REPO, PRISTINE, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools'))
os.chdir(ORIGINAL)
from binqlib.host import BinqError
from ninqlib import demos, host, server, toy

GAUGE = """// A gauge: a slice, an effect and a builder tile
import { ui } from 'ninq/ui'

const n = ui.slice('n', { initial: 0, reducers: { add: (s, a) => s + (a.by ?? 1) } })
ui.effect('n/double', () => ({ type: 'n/add', by: 2 }))
const log = ui.feed('log', { max: 5 })

export default ui.bench('A gauge', {
  count: ui.bind('n'),
  rows: s => ui.table({ title: 'rows' }).of([{ at: 1, n: s.n }, { at: 2, n: s.n * 2 }]),
  note: ui.note('A gauge.'),
  seen: ui.log({ title: 'log', time: 'seq' }).of(ui.bind('log')),
})
"""

# what each case does: setup (benches to run, workspaces to create), then one eval snippet or one POST /state body
CASES = [
    # reading a bench
    {'what': 'name', 'name': 'state', 'code': 'return workspace.name()'},
    {'what': 'script', 'name': 'state', 'code': 'return [workspace.script().length, workspace.script().slice(0, 40)]'},
    {'what': 'state keys', 'name': 'state', 'code': 'return Object.keys(workspace.state()).sort()'},
    {'what': 'layout', 'name': 'state', 'code': 'return workspace.layout().split'},
    {'what': 'history (empty)', 'name': 'state', 'code': 'return workspace.history(3)'},
    {'what': 'docs', 'name': 'state', 'code': 'return workspace.docs().root'},
    {'what': 'tiles, no run yet', 'name': 'state', 'code': 'return workspace.tiles()'},
    {'what': 'tile', 'name': 'state', 'code':
        "return [workspace.tile('image').kind, workspace.tile('image').title, workspace.tile('board').kind]"},
    # changing a bench
    {'what': 'dispatch', 'name': 'state', 'code':
        "const r = workspace.dispatch({ type: 'tasks/move', id: 1, to: 'todo' })\n"
        "return { r, here: ui.state().tasks[0].status, saved: workspace.state().tasks[0].status }"},
    {'what': 'dispatch with why', 'name': 'state', 'code':
        "return workspace.dispatch([{ type: 'tasks/move', id: 3, to: 'done' }], { why: 'because' })"},
    {'what': 'blame after a dispatch', 'name': 'state', 'code':
        "workspace.dispatch({ type: 'tasks/move', id: 1, to: 'todo' })\nreturn workspace.blame(['tasks'])"},
    {'what': 'select, setParam', 'name': 'state', 'code':
        "const a = workspace.select('board', { id: 3 })\nconst b = workspace.setParam('nope', 5)\n"
        "return [a, b, ui.state().selection.board, ui.state().params.nope]"},
    {'what': 'undo', 'name': 'state', 'code':
        "workspace.dispatch({ type: 'tasks/move', id: 1, to: 'todo' })\nreturn [workspace.undo(), ui.state().tasks[0].status]"},
    {'what': 'undo then redo', 'name': 'state', 'code':
        "workspace.dispatch({ type: 'tasks/move', id: 1, to: 'todo' })\nworkspace.undo()\n"
        "return [workspace.redo(), ui.state().tasks[0].status]"},
    {'what': 'restore', 'name': 'state', 'code':
        "workspace.dispatch({ type: 'tasks/move', id: 1, to: 'todo' })\n"
        "workspace.dispatch({ type: 'tasks/move', id: 2, to: 'todo' })\nreturn workspace.restore(0)"},
    {'what': 'refresh', 'name': 'state', 'code': "return workspace.refresh(['image'])"},
    {'what': 'addTile then removeTile', 'name': 'state', 'code':
        "const a = workspace.addTile('extra', \"ui.note('hi')\", { dock: 'right', near: 'board' })\n"
        "const b = workspace.removeTile('extra')\nreturn [a, b, workspace.script().includes('extra')]"},
    {'what': 'write', 'name': 'state', 'code':
        "const w = workspace.write(\"// x\\nimport { ui } from 'ninq/ui'\\n\\nexport default ui.bench('X', { n: ui.note('hi') })\\n\")\n"
        "return [w, workspace.script()]"},
    {'what': 'edit', 'name': 'state', 'code':
        "const e = workspace.edit(\"ui.slice('settings'\", \"ui.slice('settngs'\")\nreturn [e, workspace.script().length]"},
    # what it refuses
    {'what': 'write that does not parse', 'name': 'state', 'code': "return workspace.write('const = 1')"},
    {'what': 'write with force', 'name': 'state', 'code': "return workspace.write('const = 1', { force: true })"},
    {'what': 'edit text that is not there', 'name': 'state', 'code': "return workspace.edit('nope', 'x')"},
    {'what': 'unknown tile', 'name': 'state', 'code': "return workspace.tile('nope')"},
    {'what': 'restore a step that is not there', 'name': 'state', 'code': 'return workspace.restore(99)'},
    {'what': 'undo with nothing to undo', 'name': 'state', 'code': 'return workspace.undo()'},
    {'what': 'a word that does not exist', 'name': 'state', 'code': "return workspace.title('x')"},
    # other workspaces
    {'what': 'listing', 'name': 'state', 'code': 'return [workspaces.list().length, workspaces.presets().length]'},
    {'what': 'create and open', 'name': 'state', 'code':
        "const c = workspaces.create('scratch', { preset: 'i-files' })\nconst o = workspaces.open('files')\nreturn [c, o]"},
    {'what': 'create twice', 'name': 'state', 'code':
        "workspaces.create('scratch', { preset: 'i-files' })\nreturn workspaces.create('scratch')"},
    {'what': 'open a workspace that is not there', 'name': 'state', 'code': "return workspaces.open('nope')"},
    {'what': 'run', 'name': 'files', 'setup': [{'run': 'files'}], 'code': 'return workspace.run()'},
    {'what': 'run between logs, with a change before it', 'name': 'files', 'setup': [{'run': 'files'}], 'code':
        "log('before')\nworkspace.select('x', 1)\nconst r = workspace.run()\nlog('after')\nreturn r"},
    {'what': 'a recorded bench, never run', 'name': 'first-bench', 'code':
        "const t = workspace.tiles()\nreturn [t.title, Object.keys(t.tiles), workspace.tile('fns').value.length]"},
    {'what': 'an effect that changes a slice', 'name': 'gauge', 'setup': [{'create': ['gauge', GAUGE]}], 'code':
        "const r = workspace.dispatch({ type: 'n/double' })\n"
        "return [r, ui.state().n, workspace.state().n, workspace.tiles().tiles.rows.title]"},
    {'what': 'a builder tile after a change', 'name': 'gauge', 'setup': [{'create': ['gauge', GAUGE]}], 'code':
        "workspace.dispatch({ type: 'n/double' })\nreturn workspace.tile('rows').value"},
    # more of the vocabulary, and what it refuses
    {'what': 'tiles after a run', 'name': 'files', 'setup': [{'run': 'files'}], 'code': 'return workspace.tiles().tiles.hex.title'},
    {'what': 'tile of a tile the page draws', 'name': 'state', 'code': "return workspace.tile('board')"},
    {'what': 'history with a limit of 0', 'name': 'state', 'code':
        "workspace.dispatch({ type: 'tasks/move', id: 1, to: 'todo' })\nreturn workspace.history(0)"},
    {'what': 'blame with no paths', 'name': 'state', 'code':
        "workspace.dispatch({ type: 'tasks/move', id: 1, to: 'todo' })\nreturn workspace.blame()"},
    {'what': 'addTile an id that is taken', 'name': 'state', 'code': "return workspace.addTile('board', 'ui.note(1)')"},
    {'what': 'removeTile that is not there', 'name': 'state', 'code': "return workspace.removeTile('nope')"},
    {'what': 'edit into a script that does not parse', 'name': 'state', 'code':
        "return workspace.edit(\"ui.slice('tasks'\", 'ui.slice(')"},
    {'what': 'create without a preset', 'name': 'state', 'code': "return workspaces.create('plain')"},
    {'what': 'an action nobody handles', 'name': 'state', 'code': "return workspace.dispatch({ type: 'nope/x' })"},
    {'what': 'select and read it back', 'name': 'state', 'code':
        "workspace.select('board', [1, { a: 2 }])\nreturn [ui.selected('board'), ui.state().selection.board]"},
    {'what': 'undo after a script change', 'name': 'state', 'code':
        "workspace.write(\"// z\\nimport { ui } from 'ninq/ui'\\n\\nexport default ui.bench('Z')\\n\")\nreturn workspace.undo()"},
    # POST /state: server.py's route runs mutate(), then the bench
    {'what': '/state select', 'op': 'state', 'name': 'state', 'body': {'op': 'select', 'id': 'board', 'value': {'id': 3}}},
    {'what': '/state setParam', 'op': 'state', 'name': 'firmware', 'setup': [{'run': 'firmware'}],
     'body': {'op': 'setParam', 'name': 'address', 'value': 4256}},
    {'what': '/state close', 'op': 'state', 'name': 'state', 'body': {'op': 'close', 'id': 'board'}},
    {'what': '/state setLayout', 'op': 'state', 'name': 'state',
     'body': {'op': 'setLayout', 'layout': {'tabs': ['board'], 'active': 'board'}}},
    {'what': '/state dock', 'op': 'state', 'name': 'state',
     'body': {'op': 'dock', 'id': 'board', 'where': 'right', 'target': 'settings'}},
    {'what': '/state write', 'op': 'state', 'name': 'state',
     'body': {'op': 'write', 'source': "// y\nimport { ui } from 'ninq/ui'\n\nexport default ui.bench('Y')\n"}},
    {'what': '/state edit text that is not there', 'op': 'state', 'name': 'firmware',
     'body': {'op': 'edit', 'old': 'not there', 'new': 'x'}},
    {'what': '/state write that does not parse', 'op': 'state', 'name': 'firmware',
     'body': {'op': 'write', 'source': 'const = 1'}},
    {'what': '/state title', 'op': 'state', 'name': 'firmware', 'body': {'op': 'title'}},
    {'what': '/state unknown op', 'op': 'state', 'name': 'firmware', 'body': {'op': 'nope'}},
]

SCRIPTS = {}


def app_on(state):
    """A fresh App on this copy: the demos and the toy driver are built once per source hash (demos.build skips what
    exists), so a copy of a prepared state folder costs a hash, not a compile."""
    host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    swaps = {k: str(v) for k, v in toy.swaps(state).items()}
    config = {'state': str(state), 'allow': ['debug', 'install'],
              'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(state)],
              'write': [str(state / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None,
              'verbose': False, 'budget': None, 'watch': False}
    return server.App(config)


def reduced(v):
    """A dict without the wall clock: `ms` anywhere, and history `time`."""
    if isinstance(v, list):
        return [reduced(x) for x in v]
    if isinstance(v, dict):
        return {k: reduced(x) for k, x in v.items() if k not in ('ms', 'time')}
    return v


def run_shape(out):
    """The parts of a bench's answer that are not a tile's value: enough to say the run is the same one."""
    out = out or {}
    small = {k: out.get(k) for k in ('title', 'problem', 'changed', 'rerun', 'reason', 'rev', 'gen', 'seq', 'history',
                                     'ids', 'logs', 'notes', 'hasBench') if k in out}
    tiles = out.get('tiles') or {}
    small['tiles'] = {tid: {k: t.get(k) for k in ('kind', 'title', 'error', 'status')} for tid, t in tiles.items()}
    return reduced(small)


def mutate_shape(out):
    out = out or {}
    small = {k: out.get(k) for k in ('op', 'changed', 'rerun', 'reason', 'rev', 'gen', 'seq', 'history', 'rebuilt')
             if k in out}
    if 'tiles' in out:
        small['tiles'] = {tid: {k: t.get(k) for k in ('kind', 'title', 'error', 'status')}
                          for tid, t in out['tiles'].items()}
    return reduced(small)


def after(app, name):
    hist = [{k: v for k, v in line.items() if k != 'time'} for line in app.history(name).list(20)]
    text = app.workspaces.read(name)
    sid = hashlib.sha1(text.encode()).hexdigest()[:12]
    SCRIPTS[sid] = text
    return {'script': sid, 'state': reduced(app.state_now(name)), 'history': hist,
            'list': [w['name'] for w in app.workspaces.list()]}


def one(case):
    state = Path(tempfile.mkdtemp()) / 'state'
    shutil.copytree(PRISTINE, state)
    app = app_on(state)
    for step in case.get('setup') or []:
        if 'run' in step:
            app.run(step['run'])
        elif 'create' in step:
            name, source = step['create']
            app.create(name, source=source)
    name = case['name']
    record = {'what': case['what'], 'op': case.get('op', 'eval'), 'name': name, 'setup': case.get('setup') or []}
    try:
        if case.get('op') == 'state':
            record['body'] = case['body']
            made = app.mutate(name, case['body'], actor='person')
            answer = {**app.run(name), 'seq': app.seq}
            record['ok'] = True
            record['mutate'] = mutate_shape(made)
            record['answer'] = run_shape(answer)
        else:
            record['code'] = case['code']
            out = app.runner(name).eval(app.workspaces.read(name), case['code'], app.overlay(name))
            record['ok'] = True
            record['answer'] = reduced({k: v for k, v in out.items() if k != 'ms'})
    except BinqError as exc:
        record['ok'] = False
        record['error'] = str(exc)
    try:
        record['after'] = after(app, name)
    except BinqError as exc:                     # a case that renamed nothing: still say what is there
        record['after'] = {'error': str(exc)}
    shutil.rmtree(state.parent, ignore_errors=True)
    return record


def main():
    cases = [one(c) for c in CASES]
    text = json.dumps({'cases': cases, 'scripts': SCRIPTS}, indent=1, default=str)
    text = text.replace(str(PRISTINE), '<state>')
    OUT.write_text(text + '\n')
    print(len(cases), 'cases;', sum(1 for c in cases if not c['ok']), 'raised;', len(text), 'bytes')


main()
