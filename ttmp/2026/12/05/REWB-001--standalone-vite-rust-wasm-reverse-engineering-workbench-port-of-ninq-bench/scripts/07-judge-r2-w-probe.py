# judge-r2: settle claims the task-W design notes make about the original (workspace.* in eval, POST /state).
# Runs server.App in-process on a copy of the state folder, as scripts/04-cosplay-r1/01-record-eval-oracle.py does.
# Usage: PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 07-judge-r2-w-probe.py <repo> <state copy>
import sys, os, json
from pathlib import Path
REPO, STATE = Path(sys.argv[1]), Path(sys.argv[2]).resolve()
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

SRC = ("// judge\nimport { ui } from 'ninq/ui'\n"
       "const n = param.slider('n', { value: 1, min: 0, max: 10, step: 1 })\n"
       "export default ui.bench('J', { a: ui.json({ title: 'A' }).of({ n: n.value }) })\n")


def fresh(name, run=True):
    if app.workspaces.exists(name): app.workspaces.write(name, SRC)
    else: app.create(name, source=SRC)
    if run: app.run(name)


def ev(name, code):
    try:
        r = app.runner(name).eval(app.workspaces.read(name), code, app.overlay(name))
        r.pop('ms', None)
        return r
    except BinqError as e:
        return {'raised': str(e)}


def show(label, x):
    print('==', label)
    print('  ', json.dumps(x, default=str)[:700].replace(str(STATE), '<state>'))


# 1. workspace.run() inside eval: what happens to the eval's logs and changed list
fresh('jw-run')
show('run: logs before and after workspace.run()', ev('jw-run', "log('before'); workspace.setParam('n', 2); const r = workspace.run(); log('after'); return r"))
print('   runner.last is the new run:', app.runner('jw-run').last is not None, 'gen', app.runner('jw-run').gen)

# 2. after a change, the eval reads the new state
fresh('jw-read')
show('setParam then ui.state().params and param read', ev('jw-read', "const d = workspace.setParam('n', 3); return { d, params: ui.state().params }"))

# 3. tiles on a workspace that has not run (nested run), and the answer's keys
fresh('jw-tiles', run=False)
show('tiles before any run', ev('jw-tiles', 'return workspace.tiles()'))
print('   runner.last after tiles():', app.runner('jw-tiles').last)

# 4. POST /state: the route's answer is app.run's, plus seq
fresh('jw-post')
app.mutate('jw-post', {'op': 'setParam', 'name': 'n', 'value': 5}, actor='person')
out = {**app.run('jw-post'), 'seq': app.seq}
print('== POST /state answer keys:', sorted(out.keys()))
for op in [{'op': 'title', 'title': 'x'}, {'op': 'nope'}, {'op': 'edit', 'old': 'zzz', 'new': 'y'}]:
    try:
        app.mutate('jw-post', op, actor='person'); print('==', op, 'no error')
    except BinqError as e:
        print('==', op, 'raises:', str(e))

# 5. a mutation answer as do_ws filters it, and a script op's answer
fresh('jw-mut')
show('setParam via workspace.dispatch', ev('jw-mut', "return workspace.setParam('n', 6)"))
show('addTile', ev('jw-mut', "return workspace.addTile('b', \"ui.json({ title: 'B' }).of({ b: 1 })\")"))
show('undo nothing on a fresh bench', ev('jw-read', "return workspace.redo()"))
