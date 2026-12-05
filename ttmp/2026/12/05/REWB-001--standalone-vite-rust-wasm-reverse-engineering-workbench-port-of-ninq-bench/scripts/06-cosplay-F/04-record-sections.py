# Record, from the Python original, what a sections bench answers on the demo binaries — the answers
# web/src/test/engine-sections.test.ts compares the worker with, and the section tables the Rust crate tests against.
#
# Usage: PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 04-record-sections.py <repo> <state> <out.json>
#
# Writes <out.json>:
#   cases     [{name, script, full}]  full is App.run(name, force=True) without 'ms'
#   elf       {"demos/<hash>/<file>": {arch, sections, segments, reads}}   LIEF's view, for rust/rewb-wasm's tests
#   rounding  [{x, python, text}]     round(x, 3), to check the port of ops_ui.py's entropy rounding
#   closest   [{word, options, python}] difflib.get_close_matches, for value.prop's hint
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

REPO, STATE, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools'))
os.chdir(ORIGINAL)

from binqlib import elf
from binqlib.errors import closest
from ninqlib import host, server

PLACES = [(str(STATE), '<state>'), (str(ORIGINAL), '<original>'), (str(REPO), '<repo>')]


def dump(x):
    text = json.dumps(x, ensure_ascii=False, default=str, indent=1)
    for path, name in PLACES:
        text = text.replace(path, name)
    return text


def bench(demo, title, extra=''):
    """One sections bench per demo binary: rows filtered three ways, a `.run()` inside the script, and bytes read
    from what the first code section holds."""
    return f"""import {{ ui }} from 'ninq/ui'

const b = bin('{demo}')
const sections = b.sections().where(s => s.size > 0)
const big = sections.where(s => s.size > 1000)
const code = sections.where(s => s.kind === 'code').first()
const pick = ui.selected('table', code.run())
export default ui.bench('{title}', {{
  table: sections.as(ui.table({{ title: 'Sections' }})),
  ribbon: sections.as(ui.ribbon({{ title: 'Sections', value: 'entropy', max: 8, columns: ['name', 'address', 'size', 'kind', 'entropy'] }})),
  entropy: sections.select(s => ({{ name: s.name, entropy: s.entropy }})).as(ui.bars({{ title: 'Entropy per section', label: 'name', value: 'entropy' }})),
  big: big.select(s => ({{ name: s.name, size: s.size, kind: s.kind }})).as(ui.table({{ title: 'Sections over 1000 bytes' }})),
  hex: b.bytes(pick.address, 256).as(ui.hex({{ title: `${{pick.name}} @ ${{pick.address}}` }})),
  first: ui.json({{ title: 'The first code section' }}).of(pick),
{extra}}})
"""


CASES = [
    ('f-sections-dwx', bench('demo:dwx', 'Sections: demo:dwx')),
    ('f-sections-proto', bench('demo:proto', 'Sections: demo:proto')),
    ('f-sections-proto-stripped', bench('demo:proto-stripped', 'Sections: demo:proto-stripped')),
    ('f-sections-shapes', bench('demo:shapes', 'Sections: demo:shapes')),
    ('f-sections-libtlv240', bench('demo:libtlv@2.4.0', 'Sections: demo:libtlv@2.4.0')),
    ('f-sections-libtlv241', bench('demo:libtlv@2.4.1', 'Sections: demo:libtlv@2.4.1')),
    ('f-sections-libtlv', bench('demo:libtlv', 'Sections: demo:libtlv')),
    # the preset the brief names, with the file its Controls choose
    ('f-sections-preset', None),
    # `.run()` at the top of the script: the value is plain JavaScript from there on
    ('f-sections-run', """import { ui } from 'ninq/ui'

const b = bin('demo:dwx')
const all = b.sections().run()
const rodata = b.sections().where(s => s.name === '.rodata').first().run()
const text = b.sections().where(s => s.kind === 'code').where(s => s.size > 100).select(s => s.name).run()
export default ui.bench('Run inside the script: demo:dwx', {
  count: ui.json({ title: 'How many sections' }).of(all.length),
  rodata: ui.json({ title: 'The .rodata row' }).of(rodata),
  code: ui.json({ title: 'Code section names over 100 bytes' }).of(text),
  bytes: b.bytes(rodata.address, 32).as(ui.hex({ title: '.rodata[0..32]' })),
  at: b.bytes('0x1', 16).as(ui.hex({ title: 'The ELF header, 16 bytes' })),
})
"""),
    # every operator a row lambda can use here, and the padding a .bss read gets
    ('f-sections-compare', """import { ui } from 'ninq/ui'

const b = bin('demo:proto')
const sections = b.sections().where(s => s.size > 0)
const high = sections.where(s => s.entropy > 6)
const notCode = sections.where(s => s.kind !== 'code').select(s => ({ name: s.name, size: s.size }))
const small = sections.where(s => s.size <= 100).where(s => s.size >= 8)
const sizes = sections.select(s => s.size).run()
const bss = sections.where(s => s.kind === 'bss').first().run()
export default ui.bench('Sections: comparisons', {
  high: high.as(ui.table({ title: 'Entropy over 6' })),
  notCode: notCode.as(ui.table({ title: 'Not code' })),
  small: small.select(s => ({ name: s.name, address: s.address })).as(ui.table({ title: '8 to 100 bytes' })),
  count: ui.json({ title: 'Sizes of every section' }).of(sizes),
  bss: ui.json({ title: 'The .bss row' }).of(bss),
  zeros: b.bytes(bss.address, 16).as(ui.hex({ title: '.bss, 16 bytes (zeros)' })),
})
"""),
    # what the original refuses, and what a typo in a column name says
    ('f-sections-errors', """import { ui } from 'ninq/ui'

const b = bin('demo:dwx')
const sections = b.sections()
export default ui.bench('Sections: what goes wrong', {
  outside: b.bytes('0x2000', 0x1000).as(ui.hex({ title: 'Past the end of .rodata' })),
  far: b.bytes('0x400000', 16).as(ui.hex({ title: 'Not in the file' })),
  none: sections.where(s => s.name === '.nope').first().as(ui.json({ title: 'No such section' })),
  column: sections.select(s => s.entropi).as(ui.table({ title: 'A column that is not there' })),
  counted: sections.where(s => s.size < 0).select(s => ({ name: s.name })).as(ui.table({ title: 'No section is smaller than 0' })),
})
"""),
    # a binary on its own has no printed form
    ('f-sections-open', """import { ui } from 'ninq/ui'

const b = bin('demo:dwx')
export default ui.bench('A binary is not a value', {
  binary: ui.json({ title: 'bin()' }).of(b.run()),
})
"""),
]

ROUNDING = [0.0, -0.0, 0.0625, 0.1875, 0.0624, 4.8845, 3.941, 7.9999, 1 / 3, 0.0005, 0.00049999, 8.0,
            2.0615, 2.0624999999999996, 0.9375, 1e-9, 5.5555, 6.2845]

CLOSEST = [
    ('entropi', ['name', 'address', 'size', 'kind', 'entropy']),
    ('sizes', ['name', 'address', 'size', 'kind', 'entropy']),
    ('adress', ['name', 'address', 'size', 'kind', 'entropy']),
    ('zzz', ['name', 'address', 'size', 'kind', 'entropy']),
    ('kind', ['name', 'address', 'size', 'kind', 'entropy']),
    ('nam', ['name', 'address', 'size', 'kind', 'entropy']),
    ('nmae', ['name', 'address', 'size', 'kind', 'entropy']),
    ('x', ['name']),
    ('size', ['sizes', 'sized', 'sizer', 'size']),
]


def main():
    demos = json.load(open(REPO / 'golden' / 'demos.json'))
    host.DEMOS.update({k: v.replace('<state>', str(STATE)) for k, v in demos['demos'].items()})
    config = {'state': str(STATE), 'allow': [], 'read': [str(STATE)], 'write': [], 'swaps': demos['swaps'],
              'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
    app = server.App(config)

    out = {'cases': [], 'elf': {}, 'rounding': [], 'closest': []}
    for name, source in CASES:
        if not app.workspaces.exists(name):
            app.create(name, source=source, preset='c-sections' if source is None else None)
        if source is None:                                  # the preset, with the file a person picks in Controls
            app.dispatch(name, [{'type': 'params/set', 'name': 'file', 'value': 'demo:dwx'}])
        else:
            app.workspaces.write(name, source)
        full = app.run(name, force=True)
        full.pop('ms', None)
        out['cases'].append({'name': name, 'script': app.workspaces.read(name), 'full': full})
        print(f"{name:28} {len(full.get('tiles') or {}):3} tiles  problem={str(full.get('problem'))[:60]}", flush=True)

    seen = set()
    for name, path in sorted(demos['demos'].items()):
        p = Path(path.replace('<state>', str(STATE)))
        key = str(p.relative_to(STATE))
        if key in seen:
            continue
        seen.add(key)
        b = elf.open_program(p).arch()
        reads = []
        for at, size in [(0x1, 16), (0x0, 16), (b.sections[0][0], 64), (b.sections[-1][0], 8)]:
            data = b.read(at, size)
            reads.append({'address': hex(at), 'size': size, 'hex': data.hex() if data else None})
        out['elf'][key] = {'arch': b.arch,
                           'sections': [{'name': n, 'address': hex(s), 'size': e - s} for s, e, n, _, _ in b.sections],
                           'segments': [[hex(s), hex(e), len(c)] for s, e, _, c in b.segments],
                           'reads': reads}

    for x in ROUNDING:
        r = round(x, 3)
        out['rounding'].append({'x': x, 'python': r, 'text': json.dumps(r)})
    for word, options in CLOSEST:
        out['closest'].append({'word': word, 'options': options, 'python': closest(word, options)})

    OUT.write_text(dump(out))
    print(f"wrote {OUT}: {len(out['cases'])} cases, {len(out['elf'])} files")


main()
