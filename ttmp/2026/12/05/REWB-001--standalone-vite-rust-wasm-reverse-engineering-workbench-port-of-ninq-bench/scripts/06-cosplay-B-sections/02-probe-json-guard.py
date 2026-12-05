# What the original answers for the two shapes a tile can take that the design note missed: a tile whose plan is the
# binary itself (the engine's json() refuses it) and the tile hash of a value with floats (entropy).
#
#   PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 02-probe-json-guard.py <repo> <state copy>
import sys, os, json
from pathlib import Path

REPO, STATE = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy

host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
toy.build(STATE)
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': {k: str(v) for k, v in toy.swaps(STATE).items()}, 'toy': True,
          'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

SOURCES = {
  'probe-json-guard': '''import { ui } from 'ninq/ui'

const b = bin('demo:dwx')

export default ui.bench('json guard', {
  whole: ui.json({ title: 'The binary' }).of(b),
  info: b.info().as(ui.json({ title: 'info' })),
})
''',
  'probe-floats': '''import { ui } from 'ninq/ui'

const b = bin('demo:libtlv')
const sections = b.sections()

export default ui.bench('floats', {
  ribbon: sections.as(ui.ribbon({ title: 'Sections', value: 'entropy', max: 8, columns: ['name', 'size', 'entropy'] })),
})
''',
}
for name, source in SOURCES.items():
    if not app.workspaces.exists(name): app.create(name, source=source)
    else: app.workspaces.write(name, source)
    out = app.run(name)
    print('=' * 90)
    print(name, '| problem:', out.get('problem'))
    for tid, t in (out.get('tiles') or {}).items():
        print(f'  {tid}: error={t.get("error")!r} hash={t.get("hash")} value={json.dumps(t.get("value"))[:200]}')
    if name == 'probe-floats':
        zero = [r for r in out['tiles']['ribbon']['value'] if r['entropy'] == 0]
        print('  zero-entropy rows:', zero)
        # what json.dumps makes of them (the tile hash's input)
        from binqlib.engine import Engine
        what = json.dumps([{'entropy': 0.0, 'size': 28}, {'entropy': 3.0}, {'entropy': -0.0}], sort_keys=True, default=str)
        print('  dumps of float rows:', what)
        print('  repr:', repr(0.0), repr(-0.0), repr(round(-0.0, 3)), repr(round(3.0, 3)))
