# Record what the Python original answers for task E: workspace.* / workspaces.* inside eval(), and POST
# /ws/<name>/state (server.py: App.mutate, then app.run), plus what each case leaves behind (script, state,
# history). Every case runs on a fresh copy of the state folder.
#
# Usage: python -I 06-cosplay-E-probe.py <repo> <state> <out.json> [case...]
import sys, os, json, shutil, time, tempfile
from pathlib import Path

REPO, STATE0, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
ONLY = sys.argv[4:]
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools'))
os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
from binqlib.host import BinqError


def make_app(state):
    host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})     # as tools/golden/record.py does
    toy.build(state)
    swaps = {k: str(v) for k, v in toy.swaps(state).items()}
    config = {'state': str(state), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(state)],
              'write': [str(state / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
    return server.App(config)


def left(app, name):
    """What a case leaves behind: the script, the state, the history."""
    hist = app.history(name)
    return {
        'script': app.workspaces.read(name),
        'state': app.state_now(name),
        'history': hist.list(30),
        'counts': hist.counts(),
        'names': [w['name'] for w in app.workspaces.list()],
    }


# The route's answer for POST /ws/<name>/state, as server.py's Handler.api builds it.
ROUTE = ['title', 'problem', 'ids', 'state', 'params', 'pending', 'logs', 'history', 'rev', 'seq', 'proposal']


def post(app, name, body):
    app.mutate(name, body, actor='person')
    route = {k: app.run(name).get(k) for k in ROUTE}
    route['seq'] = app.seq                     # server.py: {**app.run(name), 'seq': app.seq}
    return {'route': route}


def ev(app, name, code):
    """server.py's POST /ws/<name>/eval branch."""
    r = app.runner(name).eval(app.workspaces.read(name), code, app.overlay(name))
    app.event('eval', name=name, by='person')
    r.pop('ms', None)
    return r


def E(code): return ('eval', code)
def P(body): return ('post', body)

# (case name, workspaces to run first, steps)
CASES = []
def case(name, run, *steps):
    CASES.append((name, list(run), list(steps)))

# --- reading the workspace -----------------------------------------------------------------------------------------
case('name', ['first-bench'], E('return workspace.name()'))
case('script', ['first-bench'], E("const s = workspace.script(); return { len: s.length, hasBench: s.includes('ui.bench') }"))
case('state', ['first-bench'], E('const st = workspace.state(); return { keys: Object.keys(st).sort(), layout: !!st.layout }'))
case('layout', ['first-bench'], E('return Object.keys(workspace.layout()).sort()'))
case('history', ['first-bench'], E('return workspace.history(5)'))
case('blame', ['first-bench'], E('return workspace.blame()'))
case('blame-paths', ['files'], E("return workspace.blame('params.which', 'nav.fn')"))
case('docs', ['first-bench'], E('const d = workspace.docs(); return { root: d.root, n: d.types.length, first: d.types[0].name }'))
case('tiles', ['first-bench'], E('const t = workspace.tiles(); return { title: t.title, ids: Object.keys(t.tiles).sort(), problem: t.problem }'))
case('tiles-preview', ['files'], E('const t = workspace.tiles(); return { ids: Object.keys(t.tiles).sort(), previews: Object.values(t.tiles).map(x => x.preview) }'))
case('tile', ['first-bench'], E("const t = workspace.tile('fns'); return { keys: Object.keys(t).sort(), kind: t.kind, title: t.title }"))
case('tile-value', ['files'], E("const t = workspace.tile('tree'); return { kind: t.kind, n: (t.value || []).length, status: t.status, opts: t.opts }"))
case('tile-missing', ['first-bench'], E("return workspace.tile('nope')"))
# never run first: the original runs the bench nested (server.py: runner.last or run(nested=True))
case('tiles-never-ran', [], E('const t = workspace.tiles(); return { title: t.title, ids: Object.keys(t.tiles).sort(), state: Object.keys(t.state).sort() }'))
case('tile-never-ran', [], E("const t = workspace.tile('summary'); return { kind: t.kind, error: t.error, status: t.status }"))
case('docs-never-ran', [], E('const d = workspace.docs(); return { root: d.root, types: d.types.map(t => t.name) }'))
case('layout-never-ran', [], E('return workspace.state().nav'))

# --- changing the workspace ----------------------------------------------------------------------------------------
case('dispatch', ['first-bench'], E("return workspace.dispatch({ type: 'nav/goto', fn: 'main' })"))
case('dispatch-select', ['first-bench'], E("return workspace.select('fns', { name: 'main' })"))
case('dispatch-bad', ['first-bench'], E("return dispatch('nope')"))
case('setParam', ['params'], E("return workspace.setParam('minSize', 900)"))
case('set-layout', ['first-bench'], E("return workspace.dock('fns', 'right', 'code')"))
case('undo', ['first-bench'], E("workspace.select('fns', { name: 'main' }); return workspace.undo()"))
case('undo-nothing', ['first-bench'], E('return workspace.undo()'))
case('redo', ['first-bench'], E("workspace.select('fns', { name: 'main' }); workspace.undo(); return workspace.redo()"))
case('restore', ['first-bench'], E("workspace.select('fns', { name: 'main' }); return workspace.restore(0)"))
case('restore-bad', ['first-bench'], E('return workspace.restore(99)'))
case('refresh', ['first-bench'], E("return workspace.refresh('fns')"))
case('refresh-never-ran', [], E("return workspace.refresh('tree')"))
case('write', ['first-bench'], E("return workspace.write(workspace.script().replace('Your first bench', 'Renamed'))"))
case('write-bad', ['first-bench'], E("return workspace.write('const 1')"))
case('edit', ['first-bench'], E("return workspace.edit('Your first bench', 'Renamed')"))
case('edit-missing', ['first-bench'], E("return workspace.edit('no such text', 'x')"))
case('addTile', ['first-bench'], E("return workspace.addTile('extra', 'ui.note(\"hi\")')"))
case('addTile-dock', ['first-bench'], E("return workspace.addTile('extra', 'ui.note(\"hi\")', { dock: 'right', near: 'code' })"))
case('removeTile', ['first-bench'], E("return workspace.removeTile('callees')"))
case('removeTile-missing', ['first-bench'], E("return workspace.removeTile('nope')"))
case('title', ['first-bench'], E('return workspace.write(workspace.script())'))
case('run', ['first-bench'], E('return workspace.run()'))
case('run-never-ran', [], E('const r = workspace.run(); return { r, ids: Object.keys(workspace.tiles().tiles).sort() }'))
# the run takes the eval host over (bench.py: Runner.reset): its logs, changed and evidence become the answer's
case('run-resets-the-host', ['files'],
     E("log('before'); const a = workspace.select('x', 1); log('selected'); const r = workspace.run(); log('after'); return { r, a }"))
case('run-then-state', ['files'], E("workspace.setParam('which', 'a.png'); const r = workspace.run(); return { r, which: ui.state().params.which }"))
case('state-after-dispatch', ['first-bench'], E("workspace.setParam('minSize', 1); return workspace.state()"))
case('seq-changed', ['first-bench'], E("const a = workspace.dispatch({ type: 'nav/goto', fn: 'main' }); return { a, b: workspace.state() }"))
case('undo-after-write', ['files'], E("workspace.write(workspace.script().replace('files', 'FILES')); return { s: workspace.state(), h: workspace.history(3) }"))

# --- other workspaces ----------------------------------------------------------------------------------------------
case('wss-list', ['first-bench'], E('const l = workspaces.list(); return { n: l.length, first: l[0].name, keys: Object.keys(l[0]).sort() }'))
case('wss-presets', ['first-bench'], E('const p = workspaces.presets(); return { n: p.length, first: p[0] }'))
case('wss-create', ['first-bench'], E("return workspaces.create('made-one')"))
case('wss-create-source', ['first-bench'], E("return workspaces.create('made-two', { source: \"import { ui } from 'ninq/ui'\\nexport default ui.bench('M', {})\" })"))
case('wss-create-closed', ['first-bench'], E("return workspaces.create('made-three', { open: false })"))
case('wss-open', ['first-bench'], E("return workspaces.open('files')"))
case('wss-open-missing', ['first-bench'], E("return workspaces.open('nope')"))
case('wss-bad', ['first-bench'], E('return workspaces.nope()'))

# --- POST /ws/<name>/state ------------------------------------------------------------------------------------------
case('post-select', ['first-bench'], P({'op': 'select', 'id': 'fns', 'value': {'name': 'main'}}))
case('post-setParam', ['params'], P({'op': 'setParam', 'name': 'minSize', 'value': 900}))
case('post-setLayout', ['first-bench'], P({'op': 'setLayout', 'layout': {'tabs': ['fns'], 'active': 'fns'}}))
case('post-dock', ['first-bench'], P({'op': 'dock', 'id': 'fns', 'where': 'right', 'target': 'code'}))
case('post-close', ['first-bench'], P({'op': 'close', 'id': 'callees'}))
case('post-openTile', ['first-bench'], P({'op': 'openTile', 'id': 'callees'}))
case('post-write', ['first-bench'], P({'op': 'write', 'source': "import { ui } from 'ninq/ui'\nexport default ui.bench('W', { n: ui.note('x') })\n"}))
case('post-write-noforce', ['first-bench'], P({'op': 'write', 'source': 'const 1', 'force': False}))
case('post-edit', ['first-bench'], P({'op': 'edit', 'old': 'Your first bench', 'new': 'Renamed'}))
case('post-addTile', ['first-bench'], P({'op': 'addTile', 'id': 'extra', 'expr': 'ui.note("hi")'}))
case('post-removeTile', ['first-bench'], P({'op': 'removeTile', 'id': 'callees'}))
case('post-title', ['first-bench'], P({'op': 'title', 'title': 'x'}))
case('post-bad', ['first-bench'], P({'op': 'nope'}))

# --- short sequences on one app -------------------------------------------------------------------------------------
case('sequence-dispatch-undo-redo', ['first-bench'],
     E("return workspace.select('fns', { name: 'main' })"), E('return workspace.undo()'), E('return workspace.redo()'),
     E('return { state: workspace.state().selection, hist: workspace.history(5) }'))
case('sequence-write-then-tiles', ['first-bench'],
     E("return workspace.write(workspace.script().replace('Your first bench', 'Renamed'))"),
     E('return { tiles: workspace.tiles().title, docs: workspace.docs().root }'))
case('sequence-post-then-eval', ['first-bench'],
     P({'op': 'select', 'id': 'fns', 'value': {'name': 'main'}}),
     E('return workspace.state().selection'))
case('sequence-addTile-dock', ['first-bench'],
     E("return workspace.addTile('extra', 'ui.note(\"hi\")', { dock: 'left', near: 'code' })"),
     E('return workspace.state().layout'))

out = []
tmp = Path(tempfile.mkdtemp())
for name, runs, steps in CASES:
    if ONLY and name not in ONLY:
        continue
    state = tmp / name
    shutil.copytree(STATE0, state)
    for p in state.rglob('*'):                       # the shared copy is read-only
        p.chmod(p.stat().st_mode | 0o200)
    state.chmod(state.stat().st_mode | 0o200)
    app = make_app(state)
    ws = runs[0] if runs else 'files'
    for n in runs:                                  # the bench runs once (the page has opened it), then the steps
        app.run(n)
    answers = []
    started = time.time()
    for kind, arg in steps:
        try:
            answers.append({'ok': True, 'answer': ev(app, ws, arg) if kind == 'eval' else post(app, ws, arg)})
        except BinqError as e:
            answers.append({'ok': False, 'error': str(e)})
    behind = left(app, ws)
    out.append({'case': name, 'run': runs, 'ws': ws,
                'steps': [{'kind': k, 'arg': a} for k, a in steps], 'answers': answers,
                'left': behind, 'elapsed': round(time.time() - started, 2)})
    first = answers[0]
    print(name, (first.get('error') or json.dumps(first.get('answer'))[:110]).replace('\n', ' '), round(time.time() - started, 2))

text = json.dumps(out, indent=1, default=str).replace(str(Path(STATE0)), '<state>').replace(str(tmp), '<tmp>')
OUT.write_text(text)
print(len(out), 'cases ->', OUT)
