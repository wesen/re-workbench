# Record what LIEF says about each demo program's sections and load segments (the facts the Rust side must read
# the same way), plus the bytes a few addresses give. Writes golden/elf.json.
# Usage: .venv-golden/bin/python -I 03-record-elf.py <repo> <state copy> <out.json>
import sys, os, json
from pathlib import Path
REPO, STATE, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3])
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import demos, host
host.DEMOS.update({k: str(v) for k, v in demos.build(STATE).items()})
from binqlib.elf import open_program

def READS(b):
    out = []
    start = b.sections[0][0]
    out.append({'address': hex(start), 'size': 32, 'hex': b.read(start, 32).hex()})
    tail = next(((s, e, len(c)) for s, e, _, c in b.segments if len(c) < e - s), None)
    if tail:                                                    # zero padding inside the segment, past its file bytes
        at, n = tail[0] + tail[2], min(16, tail[1] - (tail[0] + tail[2]))
        out.append({'address': hex(at), 'size': n, 'hex': b.read(at, n).hex()})
    out.append({'address': '0x100000', 'size': 8, 'ok': False})
    return out


out = {}
for name, path in sorted(host.DEMOS.items()):
    prog = open_program(Path(path))
    b = prog.arch()
    out[name] = {
        'format': b.format,
        'arch': b.arch,
        'entry': hex(b.image.entrypoint),
        'sections': [{'name': n, 'start': hex(s), 'end': hex(e)} for s, e, n, *_ in b.sections],
        'segments': [{'start': hex(s), 'end': hex(e), 'size': len(content)} for s, e, _, content in b.segments],
        # what read() gives back: a section's first bytes, the zero-padded tail of the last segment (bss), and an
        # address outside every segment
        'reads': READS(b),
    }
    print(f'{name:22} {len(out[name]["sections"]):3} sections {len(out[name]["segments"])} segments  {out[name]["arch"]}')

OUT.write_text(json.dumps(out, indent=1).replace(str(STATE), '<state>'))
print(len(out), 'programs')
