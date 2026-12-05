# Probe: what the original does with (a) a tile whose plan is a binary itself, and (b) the sections preset's shape on
# demo:libtlv (its .rodata is 20 bytes), so the port can name the same errors.
# Usage: .venv-golden/bin/python -I 04-probe-errors.py <repo> <state copy>
import sys, os, json
from pathlib import Path
REPO, STATE = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': {}, 'toy': False, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

SOURCE = """import { ui } from 'ninq/ui'

const b = bin('demo:libtlv')
const sections = b.sections().where(s => s.size > 0)
const pick = ui.selected('ribbon', sections.where(s => s.name === '.rodata').first().run())

export default ui.bench('Errors probe', {
  itself: b.as(ui.json({ title: 'The file itself' })),
  rodata: b.bytes(pick.address, 64).as(ui.hex({ title: `${pick.name} @ ${pick.address}` })),
  wrongname: b.sections().where(s => s.typo === 1).as(ui.table({ title: 'No such column' })),
})
"""
name = 'probe-errors'
if not app.workspaces.exists(name): app.create(name, source=SOURCE)
full = app.run(name, force=True)
print('problem:', full['problem'])
for tid, t in full['tiles'].items():
    print('==', tid, t['kind'], t['title'], '| error:', repr(t['error']), '| hash:', t['hash'])
