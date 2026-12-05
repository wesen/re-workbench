# Probe: what the original answers for bin.sections/bin.bytes on the demo binaries, and what LIEF sees (sections,
# segments) — the answers the design has to reproduce.
# Usage: PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 01-probe-sections.py <repo> <state>
import sys, os, json
from pathlib import Path
REPO, STATE = Path(sys.argv[1]), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import host
from ninqlib import ops_ui
from binqlib import elf
from binqlib.engine import OPS

demos = json.load(open(REPO / 'golden' / 'demos.json'))['demos']
for name, path in sorted(demos.items()):
    p = path.replace('<state>', str(STATE))
    f = elf.open_program(p)
    b = f.arch()
    print('==', name, p.split('/')[-1], b.arch, 'sections', len(b.sections), 'segments', len(b.segments))
    for (start, end, sec, seg, *_) in b.sections:
        print(f'   sec {sec:22} {start:#08x} size {end-start:7d} in_seg {any(s <= start and end <= e for s,e,_,_ in b.segments)}')
    print('   segments', [(hex(s), hex(e), len(c)) for s, e, _, c in b.segments])
