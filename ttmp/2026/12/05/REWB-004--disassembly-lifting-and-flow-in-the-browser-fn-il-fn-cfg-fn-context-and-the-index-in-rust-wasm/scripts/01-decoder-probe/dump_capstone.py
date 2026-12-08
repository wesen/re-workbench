#!/usr/bin/env python3
"""REWB-004 decoder probe, part 1: what Capstone (through the original's code) says for every instruction of every
function in the bundled ELF files, as JSON lines: {bin, fn, address, bytes, text}.

    .venv-golden/bin/python -I -B dump_capstone.py <repo> > capstone.jsonl

The functions and the sweep are the original's own (`ElfBinary.functions`, `listing.asm`), so the instructions are
exactly the ones an `asm` listing shows. Read-only: -B writes no bytecode into imports/.
"""
import json
import sys
from pathlib import Path

repo = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(repo / 'imports' / 'epson-driver-2026-12-05' / 'tools'))
from binqlib.elf import ElfFile  # noqa: E402
from ninqlib import listing  # noqa: E402

state = repo / 'golden' / 'bundle' / 'state'
for path in sorted(list((state / 'demos').rglob('*')) + list((state / 'toy').rglob('*'))):
    if not path.is_file(): continue
    b = ElfFile(path).arch()
    rel = path.relative_to(state).as_posix()
    for fn in b.functions:
        for row in listing.asm(b, fn):
            print(json.dumps({'bin': rel, 'fn': hex(fn), **row}))
