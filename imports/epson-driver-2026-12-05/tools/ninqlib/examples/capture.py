#!/usr/bin/env python3
"""Run the examples' Input commands and write what they print into each file's Output block.

    python3 tools/ninqlib/examples/capture.py            every example, in order
    python3 tools/ninqlib/examples/capture.py 07 12      some of them
    python3 tools/ninqlib/examples/capture.py --check    fail if an Output block would change

Each example has an Input section of `//   $ ninq ...` lines. They run in this
folder, in order, with one state folder (.ninq) for the whole capture, so
an example can build on an earlier one (11 writes names that 13 uses). A
whole capture starts with no state; times are written as <time> and HH:MM:SS.
Outputs longer than LIMIT lines are cut, and the cut is said.
"""
from __future__ import annotations

import os
import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NINQ = HERE.parents[1] / 'ninq.py'
LIMIT = 70
BLOCK = re.compile(r'/\* Output.*?\*/\n?', re.S)


def commands(text):
    out, inside = [], False
    for line in text.splitlines():
        if line.startswith('// Input'): inside = True; continue
        if inside:
            m = re.match(r'//\s+\$ (ninq .*)', line)
            if m: out.append(m.group(1)); continue
            if line.strip() in ('//', '') or not line.startswith('//'): break
    return out


def tidy(text, limit=LIMIT):
    text = text.replace(str(HERE) + '/', '').replace(str(HERE), '.').replace(str(Path.home()), '~')
    text = re.sub(r'\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}[-:]\d{2}Z', '<time>', text)       # so a capture can be checked again
    text = re.sub(r'\b\d{2}:\d{2}:\d{2}\b', 'HH:MM:SS', text)
    lines = text.rstrip().splitlines()
    if len(lines) > limit: lines = lines[:limit] + [f'… ({len(lines) - limit} more lines)']
    return '\n'.join(lines)


def run(command):
    argv = shlex.split(command)
    env = {**os.environ, 'BINQ_CACHE': 'off'}
    if '|' in argv:                                        # `ninq ... | jq ...` is not supported; keep examples plain
        raise SystemExit(f'pipes are not supported: {command}')
    stdin = None
    if '<' in argv:
        i = argv.index('<')
        stdin = open(HERE / argv[i + 1])
        argv = argv[:i] + argv[i + 2:]
    done = subprocess.run([sys.executable, str(NINQ), *argv[1:]], cwd=HERE, capture_output=True, text=True, env=env, stdin=stdin, timeout=600)
    out, err = tidy(done.stdout), tidy(done.stderr)        # stdout is cut at LIMIT lines; stderr (evidence, notes) is kept
    return '\n'.join(t for t in (out, err) if t) or f'(exit {done.returncode}, nothing printed)'


def capture(path, check=False):
    text = path.read_text()
    blocks = []
    for c in commands(text):
        blocks.append(f'/* Output of `{c}`\n{run(c)}\n*/\n')
    new = BLOCK.sub('', text).rstrip() + '\n\n' + '\n'.join(blocks)
    if check: return new == text
    path.write_text(new)
    return True


def main(argv):
    check = '--check' in argv
    wanted = [a for a in argv if not a.startswith('--')]
    files = sorted(p for p in HERE.glob('[0-9][0-9]-*.js') if not wanted or p.name[:2] in wanted)
    if not wanted:                       # a whole capture starts from nothing, so it comes out the same each time
        for name in ('.ninq', 'build', 'notes', 'out'): shutil.rmtree(HERE / name, ignore_errors=True)
        (HERE / 'crash.ips').unlink(missing_ok=True)
    bad = []
    for p in files:
        print(p.name, flush=True)
        if not capture(p, check): bad.append(p.name)
    if bad: print('Changed:', ', '.join(bad)); return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
