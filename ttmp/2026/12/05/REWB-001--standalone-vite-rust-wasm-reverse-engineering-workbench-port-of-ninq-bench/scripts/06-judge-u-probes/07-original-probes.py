# judge-u: run the same probe scripts (*.js in this folder) in the Python original's server.App, in-process, on a
# copy of the state folder; write each run's problem and tile errors/values to <out.json>, to tell upstream
# behaviour from port bugs. Also lists the original's workspaces' titles after a save with a long first comment.
# Usage: PATH=<ccshim>:$PATH <venv>/bin/python -I 07-original-probes.py <repo> <state copy> <out.json>
import sys, os, json, time
from pathlib import Path
REPO, STATE, OUT = Path(sys.argv[1]), Path(sys.argv[2]).resolve(), Path(sys.argv[3])
HERE = Path(__file__).resolve().parent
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
out = {}
for f in sorted(HERE.glob('p*.js')):
    name = 'jp-' + f.stem
    if app.workspaces.exists(name): app.workspaces.write(name, f.read_text())
    else: app.create(name, source=f.read_text())
    try:
        r = app.run(name, force=True)
        time.sleep(0.2)
        last = app.runner(name).last or r
        out[f.name] = {'problem': last.get('problem'), 'tiles': {t: {'kind': x['kind'], 'error': x.get('error'), 'value': x.get('value')} for t, x in last['tiles'].items()}}
    except BinqError as e:
        out[f.name] = {'raised': str(e)}
# the workspace list's title after a long first comment (P-report-1 friction 9, P-report-2 bug 2)
name = 'jp-title'
src = "// jp-title: a long first comment line\nimport { ui } from 'ninq/ui'\nexport default ui.bench('t', { n: ui.note('x') })\n"
if app.workspaces.exists(name): app.workspaces.write(name, src)
else: app.create(name, source=src)
out['list-title'] = [w for w in app.workspaces.list() if w['name'] == name]
try:
    r = app.runner('jp-p8-fixture').eval(app.workspaces.read('jp-p8-fixture'), "return files.list(ui.fixture('formats') + '/*')", app.overlay('jp-p8-fixture'))
    out['eval-files-list'] = r
except BinqError as e:
    out['eval-files-list'] = {'raised': str(e)}
OUT.write_text(json.dumps(out, indent=1, default=str).replace(str(STATE), '<state>'))
print(len(out), 'entries')
