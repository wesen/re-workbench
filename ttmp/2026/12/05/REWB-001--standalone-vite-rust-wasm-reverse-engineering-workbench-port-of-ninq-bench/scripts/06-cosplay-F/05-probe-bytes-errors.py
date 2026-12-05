# Probe (after review): which addresses the original refuses for bin.bytes, and what the refusals say.
# Usage: PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 05-probe-bytes-errors.py <repo> <state>
import sys, os, json
from pathlib import Path
REPO, STATE = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
sys.path.insert(0, str(ORIGINAL / 'tools')); os.chdir(ORIGINAL)
from ninqlib import host, server
host.DEMOS.update({k: v.replace('<state>', str(STATE)) for k, v in json.load(open(REPO / 'golden' / 'demos.json'))['demos'].items()})
swaps = {k: v.replace('<state>', str(STATE)) for k, v in json.load(open(REPO / 'golden' / 'demos.json'))['swaps'].items()}
config = {'state': str(STATE), 'allow': [], 'read': [str(STATE)], 'write': [], 'swaps': swaps, 'toy': True,
          'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
app = server.App(config)
SOURCE = "import { ui } from 'ninq/ui'\nconst b = bin('demo:dwx')\n"
name = 'probe-bytes'
if not app.workspaces.exists(name): app.create(name, source=SOURCE)
CASES = ["return b.bytes('0x1', 16)", "return b.bytes('0x0', 16)", "return b.bytes('0x2000', 0x1000)",
         "return b.bytes('0x2000', 64)", "return b.bytes(0x10b0, 16)", "return b.bytes('0x400000', 16)",
         "return b.bytes('0x14040', 4)", "return b.bytes('0x1403f', 4)", "return b.bytes('0x4020', 65536)",
         "return b.bytes('0x4020', 999999)", "return b.bytes('0x7fffffffffffffff', 8)"]
for code in CASES:
    try:
        r = app.runner(name).eval(app.workspaces.read(name), code, app.overlay(name))
        s = json.dumps({k: v for k, v in r.items() if k in ('value', 'error')})
        print(f'{code:45} -> {s[:160]}')
    except Exception as e:
        print(f'{code:45} -> {type(e).__name__}: {e}')
