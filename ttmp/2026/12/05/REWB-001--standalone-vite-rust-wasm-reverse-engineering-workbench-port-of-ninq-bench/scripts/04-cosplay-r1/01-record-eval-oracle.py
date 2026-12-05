# The hidden oracle for task E: what the Python original's POST /ws/<name>/eval answers, for fixed snippets.
# Runs server.App in-process on a copy of the state folder (so the real one is not changed).
# Usage: .venv-golden/bin/python -I 01-record-eval-oracle.py <repo> <state copy> <out.json>
import sys, os, json
from pathlib import Path
REPO, STATE, OUT = Path(sys.argv[1]), Path(sys.argv[2]).resolve(), Path(sys.argv[3])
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
for name, source in [('broken', "import { ui } from 'ninq/ui'\nthrow new Error('the script broke')\n")]:
    if not app.workspaces.exists(name): app.create(name, source=source)
CASES = [
  ('firmware', 'return 1 + 1'),
  ('firmware', "log('hello'); return [1, 2, 3].map(x => x * 2)"),
  ('firmware', 'return image.map()'),
  ('firmware', 'return at.value'),
  ('firmware', "return ui.state().params ?? null"),
  ('firmware', 'return same'),
  ('files', "return { n: 3, s: 'text', list: [true, null, 1.5] }"),
  ('files', "throw new Error('nope')"),
  ('files', 'return ('),
  ('files', "const x = 1\nconst y = 2\nreturn notDefined + x + y"),
  ('scan', "return ui.table({ title: 'T' }).of([{ a: 1 }, { a: 2 }])"),
  ('state', 'return 6 * 7'),
  ('broken', 'return 40 + 2'),
  ('broken', 'return missingThing'),
  ('nope', 'return 1'),
]
out = []
for name, code in CASES:
    try:
        r = app.runner(name).eval(app.workspaces.read(name), code, app.overlay(name))
        r.pop('ms', None)
        out.append({'name': name, 'code': code, 'ok': True, 'answer': r})
    except BinqError as e:
        out.append({'name': name, 'code': code, 'ok': False, 'error': str(e)})
text = json.dumps(out, indent=1, default=str).replace(str(STATE), '<state>')
OUT.write_text(text)
print(len(out), 'cases')
