# Probe (design turn): the section list LIEF gives the original, as JSON, to compare with the Rust `object` crate.
# Usage: PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 02-probe-lief-sections.py <repo> <state> <out.json>
import sys, os, json
from pathlib import Path
REPO, STATE, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3])
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from binqlib import elf
demos = json.load(open(REPO / 'golden' / 'demos.json'))['demos']
out = {}
for name, path in sorted(demos.items()):
    b = elf.open_program(path.replace('<state>', str(STATE))).arch()
    rows = []
    for s, e, n, _, _ in b.sections:
        seg = [[hex(x), hex(y), len(c)] for x, y, _, c in b.segments if x <= s and e <= y]
        rows.append({'name': n, 'address': hex(s), 'size': e - s, 'segment': seg})
    out[name] = rows
OUT.write_text(json.dumps(out, indent=1))
print(len(out), 'files')
