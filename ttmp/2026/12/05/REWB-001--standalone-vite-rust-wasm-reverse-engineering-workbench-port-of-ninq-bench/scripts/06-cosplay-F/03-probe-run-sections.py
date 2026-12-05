# Probe (design turn): run a sections bench on demo:dwx in the original, in-process, and print what its tiles are —
# so the design can say which answers a recording has to hold.
# Usage: PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 03-probe-run-sections.py <repo> <state>
import sys, os, json
from pathlib import Path
REPO, STATE = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import host, server, toy
host.DEMOS.update(json.load(open(REPO / 'golden' / 'demos.json'))['demos'])
host.DEMOS.update({k: v.replace('<state>', str(STATE)) for k, v in host.DEMOS.items()})
swaps = {k: v.replace('<state>', str(STATE)) for k, v in json.load(open(REPO / 'golden' / 'demos.json'))['swaps'].items()}
config = {'state': str(STATE), 'allow': [], 'read': [str(STATE)], 'write': [], 'swaps': swaps, 'toy': True,
          'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)
SOURCE = """import { ui } from 'ninq/ui'

const b = bin('demo:dwx')
const sections = b.sections().where(s => s.size > 0)
const pick = ui.selected('ribbon', sections.where(s => s.name === '.rodata').first().run())
export default ui.bench('Sections: demo:dwx', {
  ribbon: sections.as(ui.ribbon({ title: 'Sections', value: 'entropy', max: 8, columns: ['name', 'address', 'size', 'kind', 'entropy'] })),
  entropy: sections.select(s => ({ name: s.name, entropy: s.entropy })).as(ui.bars({ title: 'Entropy', label: 'name', value: 'entropy' })),
  hex: b.bytes(pick.address, 64).as(ui.hex({ title: `${pick.name} @ ${pick.address}` })),
  picked: ui.json({ title: 'Pick' }).of(pick),
})
"""
name = 'probe-sections'
if not app.workspaces.exists(name): app.create(name, source=SOURCE)
full = app.run(name, force=True)
print('problem:', full.get('problem'))
for tid, t in full['tiles'].items():
    print(f"-- {tid} kind={t['kind']} status={t['status']} hash={t['hash']} error={t.get('error')} evidence={t.get('evidence')}")
    print('   value:', json.dumps(t['value'])[:300])
