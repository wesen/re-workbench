# What the Python original answers for workspaces that list a binary's sections, read its bytes and pick rows from
# them: App.run(name) for each case below, recorded so the worker's port (bin.sections, bin.bytes, rows.where/first/
# select, value.prop and the comparisons) can be tested against it (web/src/test/sections.test.ts).
#
# Runs server.App in-process on a copy of the state folder (the real one is left alone).
# Usage: PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 01-record-sections-oracle.py <repo> <state copy> <out.json>
import sys, os, json
from pathlib import Path

REPO, STATE, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server

# The demos only (the state folder is a copy of the shared one, whose demos/ is already built): every case below reads
# a demo:. No toy driver, so no compiler is run here and epson: names are not in these cases.
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
swaps = {}
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

DEMOS = ['demo:dwx', 'demo:proto', 'demo:proto-stripped', 'demo:shapes', 'demo:libtlv', 'demo:libtlv@2.4.0', 'demo:libtlv@2.4.1']
PRESET = (ORIGINAL / 'tools' / 'ninqlib' / 'presets' / 'c-sections.js').read_text()

# The sections preset, unchanged, with the parameters the person would have set in Controls (.state({…}) gets
# `params` next to its `layout`): the preset's default is a file of the recording machine, which the browser has not.
def preset(file, size):
    assert PRESET.count('.state({') == 1
    return PRESET.replace('.state({', '.state({\n  params: { file: %s, bytes: %s },' % (json.dumps(file), size), 1)

def slug(d):
    return d.split(':', 1)[1].replace('.', '-').replace('@', '-')

CASES = []
# The preset itself, for the two demo files its list of choices offers (its other choices are files of the machine
# the recordings were made on), at the smallest and the largest size the slider allows.
for d in ['demo:dwx', 'demo:libtlv']:
    for size in (64, 4096):
        CASES.append(('A-sections-%s-%d' % (slug(d), size), preset(d, size)))

# Where, first, select and a plain run, with the two operators a lambda needs (=== and >), as tiles and as a value the
# script works out at once: every demo file.
ROWS = ("import { ui } from 'ninq/ui'\nconst b = bin('%(d)s')\n"
        "const sections = b.sections().where(s => s.size > 0)\n"
        "const text = sections.where(s => s.name === '.text').first().run()\n"
        "export default ui.bench('Rows', {\n"
        "  big: sections.where(s => s.size > 4096).as(ui.table({ title: 'Big sections' })),\n"
        "  one: sections.where(s => s.name === '.text').first().as(ui.json({ title: 'Text' })),\n"
        "  names: sections.select(s => ({ name: s.name, entropy: s.entropy })).as(ui.table({ title: 'Names' })),\n"
        "  picked: ui.json({ title: 'Text, at once' }).of(text),\n"
        "  hex: b.bytes(text.address, 64).as(ui.hex({ title: 'Text bytes' })),\n"
        "})\n")
for d in DEMOS:
    CASES.append(('A-rows-' + slug(d), ROWS % {'d': d}))

# A first() that finds nothing, a column that rows do not have, and bytes that start outside every segment: what the
# tiles of a failing plan say.
CASES.append(('A-rows-none', "import { ui } from 'ninq/ui'\nconst b = bin('demo:dwx')\n"
              "const sections = b.sections().where(s => s.size > 0)\n"
              "export default ui.bench('Rows', {\n"
              "  none: sections.where(s => s.name === '.nope').first().as(ui.json({ title: 'Nothing' })),\n"
              "  column: sections.where(s => s.name === '.text').select(s => ({ nope: s.nope })).as(ui.table({ title: 'No column' })),\n"
              "  outside: b.bytes('0xffffff', 64).as(ui.hex({ title: 'Outside' })),\n"
              "})\n"))
# A plan whose value has no printed form (engine.py: Engine.json), and a size past what bin.bytes reads: ops_ui.py
# clamps it to 65536, so the .bss of dwx (65568 zero bytes) comes back as 65536 zeros, entropy -0.0.
CASES.append(('A-rows-bare', "import { ui } from 'ninq/ui'\nconst b = bin('demo:dwx')\n"
              "export default ui.bench('Rows', {\n"
              "  bare: ui.json({ title: 'The file' }).of(b),\n"
              "  clamp: b.bytes('0x4020', 100000).as(ui.json({ title: 'Clamped zeros' })),\n"
              "  past: b.bytes('0x1000', 100000).as(ui.hex({ title: 'Past the segment' })),\n"
              "})\n"))
# A whole run of the rows in the script, and the same rows counted and looked at one by one.
CASES.append(('A-rows-count', "import { ui } from 'ninq/ui'\nconst b = bin('demo:proto')\n"
              "const all = b.sections().run()\n"
              "export default ui.bench('Rows', {\n"
              "  count: ui.json({ title: 'Count' }).of(all.length),\n"
              "  first: ui.json({ title: 'First' }).of(all[0]),\n"
              "})\n"))

out = []
for name, source in CASES:
    if app.workspaces.exists(name):
        # a re-recording must not keep the script of an earlier one
        (STATE / 'workspaces' / (name + '.js')).unlink()
    app.create(name, source=source)
    rec = {'name': name, 'script': source}
    try:
        rec['full'] = app.run(name, force=True)
        rec['ok'] = True
    except Exception as e:                                   # noqa: BLE001 - recorded as it came
        rec['ok'] = False
        rec['error'] = '%s: %s' % (type(e).__name__, e)
    out.append(rec)

text = json.dumps(out, indent=1, default=str).replace(str(STATE), '<state>')
OUT.write_text(text)
print(len(out), 'cases;', sum(not c['ok'] for c in out), 'failed;', OUT)
