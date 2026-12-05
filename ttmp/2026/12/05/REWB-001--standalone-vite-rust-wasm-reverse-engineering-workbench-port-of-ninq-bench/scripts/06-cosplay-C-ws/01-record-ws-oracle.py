# The oracle for cosplay-C: what the Python original answers for workspace.* in eval() and for POST ws/<name>/state,
# and what those calls leave behind (the script, the state, the history).
# Runs server.App in-process on a copy of the state folder (so the real one is not changed) and records
# scripts/06-cosplay-C-ws/answers-ws.json for web/src/test/ws.test.ts.
#
# Usage: PATH=<ccshim>:$PATH <venv>/bin/python -I 01-record-ws-oracle.py <repo> <state copy> <answers.json>
import sys, os, json, copy
from pathlib import Path

REPO, STATE, OUT = Path(sys.argv[1]), Path(sys.argv[2]).resolve(), Path(sys.argv[3])
HERE = Path(__file__).resolve().parent
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools'))
os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy                                    # noqa: E402
from binqlib.host import BinqError                                             # noqa: E402

host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
toy.build(STATE)
swaps = {k: str(v) for k, v in toy.swaps(STATE).items()}
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)


def fill(x, src=None):
    """{{SRC}} in a case is the text of its workspace file, as a JavaScript string literal (in code) or as text."""
    if isinstance(x, dict):
        return {k: (Path(HERE / src).read_text() if k == 'source' and v == '{{SRC}}' else fill(v, src)) for k, v in x.items()}
    if isinstance(x, list):
        return [fill(v, src) for v in x]
    if isinstance(x, str) and src and '{{SRC}}' in x:
        return x.replace('{{SRC}}', json.dumps(Path(HERE / src).read_text()))
    return x


cases = json.loads((HERE / 'cases.json').read_text())
for name, rel in cases['workspaces'].items():
    source = (HERE / rel).read_text()
    if app.workspaces.exists(name):
        app.workspaces.write(name, source)
    else:
        app.create(name, source=source)


def script_of(name):
    return app.workspaces.read(name)


def state_of(name):
    try:
        return app.state_now(name)
    except BinqError:
        return None                                   # a script that does not parse has no state to record


def history_of(name):
    out = []
    for line in app.history(name).list(40):
        line = dict(line)
        line.pop('time', None)
        out.append(line)
    return out


def after(name, answer):
    return {'answer': answer, 'script': script_of(name), 'state': state_of(name), 'history': history_of(name)}


results = []
for case in cases['cases']:
    case = fill(case, case.get('src'))
    name = case['name']
    rec = {'case': case}
    try:
        if case.get('open', True):
            app.run(name)                                 # the bench is open, as it is when someone evals it
        rec['ran'] = True
    except BinqError as exc:                              # (a script a case wrote with { force: true } may not parse)
        rec['ran'] = False
        rec['runError'] = str(exc)
    if case['kind'] == 'eval':
        try:
            answer = app.runner(name).eval(app.workspaces.read(name), case['code'], app.overlay(name))
            answer.pop('ms', None)
            rec['ok'] = True
            rec['answer'] = answer
        except BinqError as exc:
            rec['ok'] = False
            rec['error'] = str(exc)
        rec.update(after(name, rec.get('answer')))
        if rec['ok']:
            app.event('eval', name=name, by='person')      # what POST ws/<name>/eval does after an answer
    else:
        try:
            app.mutate(name, case['body'], actor='person')  # what POST ws/<name>/state does, then the bench
            rec['ok'] = True
            run = app.run(name)
            answer = {**run, 'seq': app.seq}       # what Handler.api sends: the run, then the sequence number
            rec['answer'] = {
                'keys': sorted(answer.keys()), 'title': run['title'], 'problem': run.get('problem'), 'state': run['state'],
                'ids': run['ids'], 'pending': run['pending'], 'rev': run.get('rev'), 'history': run.get('history'),
                'seq': app.seq,
                'tiles': {tid: {k: t.get(k) for k in ('kind', 'title', 'status', 'error')} for tid, t in run['tiles'].items()},
            }
            rec['script'] = script_of(name)
            rec['history'] = history_of(name)
        except BinqError as exc:
            rec['ok'] = False
            rec['error'] = str(exc)
            rec['script'] = script_of(name)
            rec['history'] = history_of(name)
    results.append(rec)

text = json.dumps({'cases': cases['cases'], 'results': results}, indent=1, default=str).replace(str(STATE), '<state>')
OUT.write_text(text)
print(len(results), 'cases recorded')
