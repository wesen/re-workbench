# A probe, not the recorder: run the original's sections bench on a demo binary and print its tiles, so the design
# note can name what the port must reproduce.
# Usage: .venv-golden/bin/python -I 01-probe-sections.py <repo> <state copy>
import sys, os, json
from pathlib import Path
REPO, STATE = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
#toy.build(STATE)
swaps = {}
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

SOURCE = """import { ui } from 'ninq/ui'

const b = bin('demo:dwx')
const sections = b.sections().where(s => s.size > 0)
const pick = ui.selected('ribbon', sections.where(s => s.name === '.rodata').first().run())
const size = 64

export default ui.bench('Sections probe', {
  ribbon: sections.as(ui.ribbon({ title: 'Sections', value: 'entropy', max: 8, columns: ['name', 'address', 'size', 'kind', 'entropy'] })),
  entropy: sections.select(s => ({ name: s.name, entropy: s.entropy })).as(ui.bars({ title: 'Entropy', label: 'name', value: 'entropy' })),
  hex: b.bytes(pick.address, size).as(ui.hex({ title: `${pick.name} @ ${pick.address}` })),
})
"""
name = 'probe-sections'
if not app.workspaces.exists(name): app.create(name, source=SOURCE)
full = app.run(name, force=True)
print('problem:', full['problem'])
for tid, t in full['tiles'].items():
    print('==', tid, t['kind'], t['title'], t['status'], t['error'])
    print('   evidence:', json.dumps(t.get('evidence')))
    print('   value:', json.dumps(t.get('value'))[:600])
print(json.dumps(full['tiles'], indent=1, default=str).replace(str(STATE), '<state>')[:200])
