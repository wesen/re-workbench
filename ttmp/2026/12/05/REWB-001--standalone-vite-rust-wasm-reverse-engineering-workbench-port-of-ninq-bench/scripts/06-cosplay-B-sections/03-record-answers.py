# Record the original's answers for the one bench shape this task is about: a binary's sections, its bytes and the rows
# they make — on the demo binaries. The port (web/src/test/cosplay-b.test.ts) and the Rust ELF reader
# (rust/rewb-wasm/src/lib.rs: tests) are tested against these files, not against values worked out by hand.
#
#   PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 03-record-answers.py <repo> <state copy>
#
# Answers:
#   answers/<workspace>.json   {name, script, problem, tiles: {id: {kind, title, value, error, evidence, status, hash}}}
#                              — what App.run(name) says, cut to the fields the port must match.
#   answers/elf.json           per demo binary: arch, the raw section table [[start, end, name], …] from
#                              binqlib/elf.py, and reads (some refusing) — for the Rust reader's own test.
import sys, os, json
from pathlib import Path

REPO, STATE = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
HERE = Path(__file__).resolve().parent
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host, server
from binqlib.elf import open_program

host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
config = {'state': str(STATE), 'allow': ['debug', 'install'], 'read': ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(STATE)],
          'write': [str(STATE / 'out')], 'swaps': {}, 'toy': False, 'agent': 'mock', 'model': None, 'verbose': False,
          'budget': None, 'watch': False}
app = server.App(config)

TILE_FIELDS = ['kind', 'title', 'value', 'error', 'evidence', 'status', 'hash']
(OUT := HERE / 'answers').mkdir(exist_ok=True)

for source_file in sorted((HERE / 'workspaces').glob('*.js')):
    name, source = source_file.stem, source_file.read_text()
    if app.workspaces.exists(name): app.workspaces.write(name, source)
    else: app.create(name, source=source)
    out = app.run(name, force=True)
    tiles = {tid: {k: t.get(k) for k in TILE_FIELDS} for tid, t in (out.get('tiles') or {}).items()}
    rec = {'name': name, 'script': source, 'problem': out.get('problem'), 'tiles': tiles}
    (OUT / f'{name}.json').write_text(json.dumps(rec, indent=1, default=str).replace(str(STATE), '<state>'))
    print(f'{name:20} {len(tiles):2} tiles  problem={out.get("problem")}  errors={[t for t in tiles if tiles[t]["error"]]}')

# --- the Rust reader's own answers: sections and reads, straight from binqlib/elf.py -------------------------------
demos_json = json.loads((REPO / 'golden' / 'demos.json').read_text())['demos']
intro = []
for key, path in sorted(demos_json.items()):
    path = path.replace('<state>', str(STATE))
    file = open_program(Path(path))
    binary = file.arch()
    bundle = 'golden/bundle/state/' + Path(path).relative_to(STATE).as_posix()   # the same file, as the app ships it
    entry = {'demo': key, 'bundle': bundle, 'arch': binary.arch, 'sha256': file.sha256,
             'sections': [[start, end, name] for start, end, name, _seg, _raw in binary.sections],
             'reads': []}
    seeks = []
    for start, end, name, _seg, _raw in binary.sections:
        seeks.append((start, min(end - start, 32)))
        if name == '.bss': seeks.append((start, 16))          # past the file's bytes: zeros
    seeks.append((binary.sections[0][0], 1))
    for address, size in seeks:
        try: data = binary.read(address, size)
        except Exception: data = None
        entry['reads'].append({'address': address, 'size': size, 'hex': None if data is None else data.hex()})
    intro.append(entry)
(OUT / 'elf.json').write_text(json.dumps({'demos': intro}, indent=1))
print('elf.json:', len(intro), 'files,', sum(len(e['reads']) for e in intro), 'reads')
