# Hidden oracles for cosplay round 2, recorded from the Python original (server.App in-process), each case on a fresh
# copy of a pristine state folder. Task S: tile runs of workspaces that use bin().sections()/bytes() and row ops on the
# demo binaries. Task W: eval() snippets that use workspace.* / workspaces.*, and App.mutate (POST /state), with the
# script, state and history they leave. Nondeterministic keys (time, modified, ms, seq) are removed.
# Usage: .venv-golden/bin/python -I 01-record-oracles.py <repo> <pristine state> <tmp dir> <out dir>
import sys, os, json, shutil
from pathlib import Path
REPO, PRISTINE, TMP, OUT = Path(sys.argv[1]), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve(), Path(sys.argv[4])
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
from binqlib.host import BinqError
DROP = {'time', 'modified', 'ms', 'seq'}

def clean(x):
    if isinstance(x, dict): return {k: clean(v) for k, v in x.items() if k not in DROP}
    if isinstance(x, (list, tuple)): return [clean(v) for v in x]
    return x

def fresh():
    state = TMP / 'state'
    if state.exists(): shutil.rmtree(state)
    shutil.copytree(PRISTINE, state)
    host.DEMOS.clear(); host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    toy.build(state)
    swaps = {k: str(v) for k, v in toy.swaps(state).items()}
    config = {'state': str(state), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(state)],
              'write': [str(state / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
    return server.App(config), state

def dump(x, state): return json.loads(json.dumps(clean(x), default=str).replace(str(state), '<state>'))

PRESET = (ORIGINAL / 'tools/ninqlib/presets/c-sections.js').read_text()
def preset_with(file, size):
    return PRESET.replace("}).state({\n  layout: {", "}).state({\n  params: { file: '%s', bytes: %d },\n  layout: {" % (file, size), 1)
assert preset_with('x', 1) != PRESET
U = "import { ui } from 'ninq/ui'\n"
S_CASES = [
    ('sections-dwx', preset_with('demo:dwx', 512)),
    ('sections-libtlv', preset_with('demo:libtlv', 128)),
    ('all-proto', U + "const b = bin('demo:proto')\nexport default ui.bench('All sections', { all: b.sections().as(ui.table({ title: 'All sections' })) })\n"),
    ('code-stripped', U + "const code = bin('demo:proto-stripped').sections().where(s => s.kind === 'code')\nexport default ui.bench('Code', { code: code.select(s => ({ name: s.name, size: s.size, entropy: s.entropy })).as(ui.table({ title: 'Code sections' })) })\n"),
    ('dense-shapes', U + "const dense = bin('demo:shapes').sections().where(s => s.entropy > 5)\nexport default ui.bench('Dense', { dense: dense.as(ui.table({ title: 'Entropy above 5' })), n: dense.select(s => s.name).as(ui.json({ title: 'Names' })) })\n"),
    ('first-empty', U + "const none = bin('demo:dwx').sections().where(s => s.name === '.nope')\nexport default ui.bench('Nothing', { first: none.first().as(ui.json({ title: 'First' })) })\n"),
    ('text-bytes', U + "const b = bin('demo:libtlv@2.4.0')\nconst t = b.sections().where(s => s.name === '.text').first().run()\nexport default ui.bench('Text', { hex: b.bytes(t.address, 64).as(ui.hex({ title: `.text @ ${t.address}` })), size: ui.json({ title: 'Size' }).of(t.size) })\n"),
    ('bad-column', U + "const rows = bin('demo:proto').sections().select(s => ({ n: s.nmae }))\nexport default ui.bench('Typo', { t: rows.as(ui.table({ title: 'Typo' })) })\n"),
    ('no-file', U + "export default ui.bench('Missing', { t: bin('demo:nope').sections().as(ui.table({ title: 'Missing' })) })\n"),
    ('control-files', (ORIGINAL / 'tools/ninqlib/presets/i-files.js').read_text()),       # control: live in the base already
    ('bss-and-big', U + "const s = bin('demo:dwx').sections()\nexport default ui.bench('Kinds', { bss: s.where(x => x.kind === 'bss').as(ui.table({ title: 'BSS' })), big: s.where(x => x.size > 1000).select(x => ({ name: x.name, kind: x.kind })).as(ui.table({ title: 'Big' })) })\n"),
]
W_CASES = [
    ('firmware', 'return 6 * 7'),                                         # controls: no workspace.*, pass in the base
    ('state', "log('x'); return [1, 2]"),
    ('firmware', 'return workspace.name()'),
    ('firmware', "return workspace.script().split('\\n')[0]"),
    ('firmware', 'return Object.keys(workspace.state()).sort()'),
    ('firmware', 'return workspace.layout()'),
    ('firmware', "const r = workspace.setParam('address', 4256)\nreturn { r, params: workspace.state().params }"),
    ('firmware', "workspace.setParam('address', 4256)\nconst u = workspace.undo()\nreturn { u, params: workspace.state().params ?? null }"),
    ('firmware', "workspace.dispatch({ type: 'params/set', name: 'address', value: 4300 }, { why: 'try a later address' })\nreturn workspace.history(3)"),
    ('firmware', 'return workspace.redo()'),
    ('scan', 'return workspace.tiles()'),
    ('firmware', "return workspace.tile('bytes')"),
    ('firmware', "return workspace.tile('nope')"),
    ('files', 'return workspace.run()'),
    ('firmware', 'return workspace.docs()'),
    ('state', "const before = workspace.script().split('\\n')[0]\nworkspace.edit(before, before + ' (edited)')\nreturn workspace.script().split('\\n')[0]"),
    ('state', "return workspace.edit('zzz-not-in-the-script', 'x')"),
    ('firmware', "workspace.addTile('extra', \"ui.json({ title: 'Extra' }).of({ a: 1 })\")\nreturn workspace.tiles().tiles.extra ?? null"),
    ('firmware', "workspace.removeTile('bytes')\nreturn Object.keys(workspace.tiles().tiles)"),
    ('firmware', "workspace.write(\"import { ui } from 'ninq/ui'\\nexport default ui.bench('Written', { a: ui.json({ title: 'A' }).of(1) })\\n\")\nreturn workspace.run()"),
    ('firmware', "return workspace.write('this is not javascript (')"),
    ('firmware', "workspace.select('bytes', { start: 4, end: 8 })\nreturn workspace.state().selection"),
    ('firmware', "workspace.close('bytes')\nreturn workspace.layout()"),
    ('firmware', "workspace.setParam('address', 4300)\nworkspace.setParam('address', 4400)\nworkspace.restore(1)\nreturn workspace.history(5)"),
    ('firmware', 'return workspace.blame()'),
    ('firmware', 'return workspaces.list().map(w => w.name)'),
    ('firmware', 'return workspaces.presets().length'),
    ('firmware', "const r = workspaces.create('fresh', { preset: 'a-first-bench' })\nreturn { r, names: workspaces.list().map(w => w.name).filter(n => n.startsWith('fr')) }"),
    ('firmware', "return workspaces.open('nope')"),
    ('firmware', "return workspaces.open('scan')"),
]
M_CASES = [   # App.mutate: POST /ws/<name>/state (the old /state API)
    ('firmware', {'op': 'setParam', 'name': 'address', 'value': 4256}),
    ('firmware', {'op': 'select', 'id': 'bytes', 'value': {'start': 1, 'end': 2}}),
    ('state', {'op': 'edit', 'old': 'zzz-not-there', 'new': 'x'}),
    ('firmware', {'op': 'addTile', 'id': 'note', 'expr': "ui.note('hello')"}),
    ('firmware', {'op': 'title'}),
    ('firmware', {'op': 'frobnicate'}),
]

def after(app, name, state):
    return dump({'script': app.workspaces.read(name), 'state': app.state_now(name), 'history': app.history(name).list(10)}, state)

out = {'S': [], 'W': [], 'M': []}
for name, src in S_CASES:
    app, state = fresh()
    app.create(name, source=src)
    full = app.run(name, force=True)
    tiles = {k: {f: t.get(f) for f in ('kind', 'title', 'value', 'error', 'evidence', 'status', 'hash')} for k, t in full['tiles'].items()}
    out['S'].append(dump({'name': name, 'source': src, 'problem': full.get('problem'), 'title': full.get('title'), 'tiles': tiles}, state))
for ws, code in W_CASES:
    app, state = fresh()
    rec = {'name': ws, 'code': code}
    try:
        r = app.runner(ws).eval(app.workspaces.read(ws), code, app.overlay(ws)); app.event('eval', name=ws, by='person')
        rec.update(ok=True, answer=dump(r, state))
    except BinqError as e:
        rec.update(ok=False, error=str(e))
    rec['after'] = after(app, ws, state)
    out['W'].append(rec)
for ws, body in M_CASES:
    app, state = fresh()
    rec = {'name': ws, 'body': body}
    try: rec.update(ok=True, answer=dump(app.mutate(ws, dict(body), actor='person'), state))
    except BinqError as e: rec.update(ok=False, error=str(e))
    rec['after'] = after(app, ws, state)
    out['M'].append(rec)
(OUT / 'oracle-r2.json').write_text(json.dumps(out, indent=1, default=str))
print({k: len(v) for k, v in out.items()})
