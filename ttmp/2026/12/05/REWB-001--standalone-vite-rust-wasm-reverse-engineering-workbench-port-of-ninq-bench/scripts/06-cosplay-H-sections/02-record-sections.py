# Record the original's answers for the section-reading scripts the cosplay-H port must compute live: one workspace
# per demo binary, plus scripts that make the ops fail. Writes golden/sections.json.
# Usage: .venv-golden/bin/python -I 02-record-sections.py <repo> <state copy> <out.json>
import sys, os, json
from pathlib import Path
REPO, STATE, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3])
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from binqlib.host import BinqError
from ninqlib import demos, host, server
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': {}, 'toy': False, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

ONE = """import { ui } from 'ninq/ui'

const b = bin('demo:NAME')
const sections = b.sections().where(s => s.size > 0)
const pick = ui.selected('ribbon', sections.where(s => s.name === '.text').first().run())
const size = param.slider('bytes', { value: 64, min: 16, max: 4096, step: 16, label: 'Bytes to show' })

export default ui.bench('Sections of demo:NAME', {
  controls: ui.controls({ title: 'Controls' }),
  ribbon: sections.as(ui.ribbon({ title: 'Sections (color: entropy)', value: 'entropy', max: 8, columns: ['name', 'address', 'size', 'kind', 'entropy'] })),
  entropy: sections.select(s => ({ name: s.name, entropy: s.entropy })).as(ui.bars({ title: 'Entropy per section', label: 'name', value: 'entropy' })),
  rodata: b.sections().where(s => s.name === '.rodata').select(s => ({ name: s.name, size: s.size })).as(ui.table({ title: 'Read-only data' })),
  hex: b.bytes(pick.address, size.value).as(ui.hex({ title: `${pick.name} @ ${pick.address}` })),
})
"""

# a workspace name is letters, digits, '.', '_' and '-': 'libtlv@2.4.0' is called 'libtlv-2.4.0' here
DEMOS = [('dwx', 'dwx'), ('proto', 'proto'), ('proto-stripped', 'proto-stripped'), ('shapes', 'shapes'),
         ('libtlv', 'libtlv'), ('libtlv-2.4.0', 'libtlv@2.4.0'), ('libtlv-2.4.1', 'libtlv@2.4.1')]

FAILS = """import { ui } from 'ninq/ui'

const b = bin('demo:dwx')

export default ui.bench('Sections that fail', {
  typo: b.sections().where(s => s.nmae === '.text').as(ui.table({ title: 'Misspelled column' })),
  empty: b.sections().where(s => s.size > 1000000).first().as(ui.json({ title: 'First of no rows' })),
  outside: b.bytes('0x999999', 16).as(ui.hex({ title: 'Bytes outside the file' })),
  nodemo: bin('demo:nope').sections().as(ui.table({ title: 'A demo that is not there' })),
})
"""

# a tile whose plan is the program file itself (engine.py: run → json), and the preset's own shape on demo:libtlv,
# whose .rodata is 20 bytes, so a 64-byte read does not fit in the segment
PRESET = """import { ui } from 'ninq/ui'

const b = bin('demo:libtlv')
const sections = b.sections().where(s => s.size > 0)
const pick = sections.where(s => s.name === '.rodata').first().run()

export default ui.bench('Preset-shaped sections that fail', {
  itself: b.as(ui.json({ title: 'The file itself' })),
  rodata: b.bytes(pick.address, 64).as(ui.hex({ title: `${pick.name} @ ${pick.address}` })),
})
"""

# the first sigil-error: a misspelled column read while the script runs, which reports the hint too (errors.py: closest)
PROBLEM = """import { ui } from 'ninq/ui'

const text = bin('demo:dwx').sections().where(s => s.nmae === '.text').first().run()

export default ui.bench('A script that fails', { ok: ui.json({ title: 'Never drawn' }).of(text) })
"""

# the preset itself (ninqlib/presets/c-sections.js), with its default file changed to a demo program, as a person
# would change it in Controls: ribbon, bars, hex, the picked json and the layout state, all at once
PRESET_SOURCE = (ORIGINAL / 'tools' / 'ninqlib' / 'presets' / 'c-sections.js').read_text().replace(
    "{ value: '/usr/bin/ls' }", "{ value: 'demo:libtlv' }")

CASES = [(f'sec-demo-{slug}', ONE.replace('NAME', demo)) for slug, demo in DEMOS]
CASES += [('sec-preset-libtlv', PRESET_SOURCE)]
CASES += [('sec-fails', FAILS), ('sec-preset-fails', PRESET), ('sec-problem', PROBLEM)]
out = {}
for name, source in CASES:
    if not app.workspaces.exists(name): app.create(name, source=source)
    full = app.run(name, force=True)
    out[name] = {'source': source, 'full': full}
    tiles = full.get('tiles') or {}
    print(f"{name:22} {len(tiles):3} tiles  problem: {str(full.get('problem'))[:60]}")

text = json.dumps(out, indent=1, default=str).replace(str(STATE), '<state>')
OUT.write_text(text)
print(len(out), 'workspaces,', len(text) // 1024, 'KiB')
