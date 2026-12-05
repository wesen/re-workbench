# review-r2 probe: what the original answers for sections/bytes/rows scripts on demo binaries, to check the task-S
# designs' claims (float formatting in hashes, -0.0, error texts, address forms, plan ops).
# Usage: <venv python> -I 01-sections-oracle.py <repo> <state copy> <out.json>
import sys, os, json
from pathlib import Path
REPO, STATE, OUT = Path(sys.argv[1]), Path(sys.argv[2]).resolve(), Path(sys.argv[3])
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server, toy
from binqlib.host import BinqError
from binqlib import engine as E
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
toy.build(STATE)
swaps = {k: str(v) for k, v in toy.swaps(STATE).items()}
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': swaps, 'toy': True, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)

# record which ops plans reach
seen = set()
for name, fn in list(E.OPS.items()):
    def wrap(g, a, _fn=fn, _name=name):
        seen.add(_name)
        return _fn(g, a)
    E.OPS[name] = wrap

HEAD = "import { ui } from 'ninq/ui'\n"
CASES = {
  'p-dwx': HEAD + """const b = bin('demo:dwx')
const sections = b.sections().where(s => s.size > 0)
const pick = sections.where(s => s.name === '.rodata').first().run()
export default ui.bench('t', {
  ribbon: sections.as(ui.ribbon({ title: 'S', value: 'entropy', max: 8, columns: ['name', 'address', 'size', 'kind', 'entropy'] })),
  ent: sections.select(s => ({ name: s.name, entropy: s.entropy })).as(ui.bars({ title: 'E', label: 'name', value: 'entropy' })),
  hex: b.bytes(pick.address, 64).as(ui.hex({ title: `${pick.name} @ ${pick.address}` })),
})
""",
  'p-errors': HEAD + """const b = bin('demo:dwx')
const s = b.sections()
export default ui.bench('t', {
  nofirst: s.where(x => x.name === '.nope').first(),
  nocol: s.select(x => x.nam),
  outside: b.bytes('0x1', 16),
  big: b.bytes('0x1000', 100000),
  numaddr: b.bytes(4096, 16),
  nohex: b.bytes('1000', 16),
  whole: b,
  missing: bin('demo:nope').sections(),
  gtstr: s.where(x => x.name > '.d'),
  bss: b.bytes('0x4020', 16),
  badhex: b.bytes('zz', 4),
  straddle: b.bytes('0x2000', 0x1000),
})
""",
  'p-runerr': HEAD + """const b = bin('demo:dwx')
const x = b.sections().select(s => s.nam).run()
export default ui.bench('t', { a: ui.json({title: 'x'}).of(x) })
""",
  'p-runbin': HEAD + """const x = bin('demo:dwx').run()
export default ui.bench('t', { a: ui.json({title: 'x'}).of(x) })
""",
}
for d in ['demo:proto', 'demo:proto-stripped', 'demo:shapes', 'demo:libtlv', 'demo:libtlv@2.4.0', 'demo:libtlv@2.4.1']:
    CASES['p-' + d.split(':')[1].replace('@', '-')] = CASES['p-dwx'].replace('demo:dwx', d)

out = {}
for name, src in CASES.items():
    if not app.workspaces.exists(name): app.create(name, source=src)
    seen.clear()
    try:
        r = app.run(name, force=True)
        tiles = {tid: {k: t.get(k) for k in ('kind', 'title', 'opts', 'value', 'error', 'context', 'evidence', 'status', 'hash', 'paths', 'tags')} for tid, t in r['tiles'].items()}
        out[name] = {'problem': r.get('problem'), 'tiles': tiles, 'ops': sorted(seen)}
    except BinqError as e:
        out[name] = {'raised': str(e)}
text = json.dumps(out, indent=1, default=str).replace(str(STATE), '<state>')
OUT.write_text(text)
print(len(out), 'cases')
