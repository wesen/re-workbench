# Which engine ops a "sections and bytes" bench really needs, and what the original answers for the demo binaries.
#
# Runs the Python original (server.App, in-process) on a copy of the state folder, with a few workspaces that use only
# bin(path), .sections(), .bytes(address, size), .where(fn), .first(), .select(fn), .run() and, inside the lambdas,
# property reads, === and >. For every tile it prints the ops the engine ran, and the tile's own answer.
#
#   PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 01-probe-plans.py <repo> <state copy>
import sys, os, json
from pathlib import Path

REPO, STATE = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
from binqlib import engine as E

host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
toy.build(STATE)
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': {k: str(v) for k, v in toy.swaps(STATE).items()}, 'toy': True,
          'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

SCRIPTS = {}
for demo in ['demo:dwx', 'demo:proto', 'demo:proto-stripped', 'demo:shapes', 'demo:libtlv', 'demo:libtlv@2.4.0', 'demo:libtlv@2.4.1']:
    key = demo.replace('demo:', '').replace('.', '_').replace('@', '-')
    SCRIPTS[key] = f'''import {{ ui }} from 'ninq/ui'

const b = bin('{demo}')
const sections = b.sections().where(s => s.size > 0)
const rodata = sections.where(s => s.name === '.rodata').first().run()

export default ui.bench('{demo}', {{
  ribbon: sections.as(ui.ribbon({{ title: 'Sections (width: size, color: entropy)', value: 'entropy', max: 8, columns: ['name', 'address', 'size', 'kind', 'entropy'] }})),
  entropy: sections.select(s => ({{ name: s.name, entropy: s.entropy }})).as(ui.bars({{ title: 'Entropy per section', label: 'name', value: 'entropy' }})),
  hex: b.bytes(rodata.address, 512).as(ui.hex({{ title: `${{rodata.name}} @ ${{rodata.address}}` }})),
  text: b.bytes(rodata.address, 64).as(ui.hex({{ title: 'sixty-four bytes' }})),
}})
'''

SEEN = []
WRAPPED = {}
for name, fn in list(E.OPS.items()):
    def wrap(fn=fn, name=name):
        def run(g, a):
            SEEN.append(name)
            return fn(g, a)
        return run
    WRAPPED[name] = E.OPS[name]
    E.OPS[name] = wrap()

for key, source in SCRIPTS.items():
    if not app.workspaces.exists(key): app.create(key, source=source)
    else: app.workspaces.write(key, source)
    out = app.run(key)
    print('=' * 100)
    print(key, '| problem:', out.get('problem'))
    for tid, t in (out.get('tiles') or {}).items():
        print(f'  {tid:10} kind={t.get("kind"):8} error={t.get("error")} hash={t.get("hash")}')
        v = t.get('value')
        print('     value:', json.dumps(v)[:180] if not isinstance(v, list) else f'{len(v)} rows, first: ' + json.dumps(v[0])[:160])
        print('     evidence:', json.dumps(t.get('evidence'))[:200])
    print('  ops:', sorted(set(SEEN)))
    SEEN.clear()
