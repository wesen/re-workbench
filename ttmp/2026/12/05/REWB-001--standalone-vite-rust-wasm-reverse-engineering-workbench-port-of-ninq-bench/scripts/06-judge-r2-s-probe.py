# judge-r2: settle claims the task-S design notes make about the original (sections, bytes, rows).
# Runs server.App in-process on a copy of the state folder, as scripts/04-cosplay-r1/01-record-eval-oracle.py does.
# Usage: PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 06-judge-r2-s-probe.py <repo> <state copy>
import sys, os, json, math
from pathlib import Path
REPO, STATE = Path(sys.argv[1]), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
toy.build(STATE)
swaps = {k: str(v) for k, v in toy.swaps(STATE).items()}
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

HEAD = "import { ui } from 'ninq/ui'\n"
CASES = {
    # every demo's sections: look for entropies Python writes as floats with an integral value (0.0, -0.0, 3.0)
    **{f'judge-sec-{i}': HEAD + f"const b = bin('{d}')\nexport default ui.bench('S', {{ t: b.sections().as(ui.table({{ title: 'T' }})) }})\n"
       for i, d in enumerate(['demo:dwx', 'demo:proto', 'demo:proto-stripped', 'demo:shapes', 'demo:libtlv', 'demo:libtlv@2.4.0',
                              'demo:libtlv@2.4.1', 'epson:rastertoescpII'])},
    # errors in tiles
    'judge-err': HEAD + "const b = bin('demo:dwx')\nconst s = b.sections()\nexport default ui.bench('E', {\n"
                 "  first: s.where(x => x.name === '.nope').first().as(ui.json({ title: 'first' })),\n"
                 "  column: s.where(x => x.nme === '.text').as(ui.table({ title: 'column' })),\n"
                 "  b2000: b.bytes('0x2000', 16).as(ui.hex({ title: 'b2000' })),\n"
                 "  b1: b.bytes('0x1', 16).as(ui.hex({ title: 'b1' })),\n"
                 "  bnum: b.bytes(4096, 16).as(ui.hex({ title: 'bnum' })),\n"
                 "  binobj: ui.json({ title: 'binobj' }).of(b),\n"
                 "  nodemo: bin('demo:nope').sections().as(ui.table({ title: 'nodemo' })),\n"
                 "})\n",
    # a missing column inside the script's own .run(): the hint reaches the problem text
    'judge-script-col': HEAD + "const b = bin('demo:dwx')\nconst p = b.sections().where(s => s.nme === '.text').first().run()\n"
                        "export default ui.bench('C', { t: ui.json({ title: 'p' }).of(p) })\n",
}
for name, source in CASES.items():
    if app.workspaces.exists(name): app.workspaces.write(name, source) if hasattr(app.workspaces, 'write') else None
    else: app.create(name, source=source)
    r = app.run(name, force=True)
    print('==', name, 'problem:', json.dumps(r.get('problem')))
    for tid, t in (r.get('tiles') or {}).items():
        v = t.get('value')
        if isinstance(v, list) and v and isinstance(v[0], dict) and 'entropy' in v[0]:
            odd = [(x['name'], x['entropy']) for x in v if isinstance(x['entropy'], float) and x['entropy'] == int(x['entropy'])]
            neg = [x['name'] for x in v if isinstance(x['entropy'], float) and math.copysign(1, x['entropy']) < 0]
            print('  ', tid, 'sections:', [(x['name'], x['address'], x['size'], x['kind']) for x in v])
            print('     integral-float entropies:', odd, 'negative-zero:', neg)
        else:
            print('  ', tid, 'error:', json.dumps(t.get('error')), 'value:', json.dumps(v)[:160])
        print('     evidence:', json.dumps(t.get('evidence')), 'paths:', json.dumps(t.get('paths')).replace(str(STATE), '<state>'), 'hash:', t.get('hash'))
