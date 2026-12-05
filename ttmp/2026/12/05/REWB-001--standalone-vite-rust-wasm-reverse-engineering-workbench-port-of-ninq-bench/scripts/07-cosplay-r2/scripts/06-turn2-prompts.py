#!/usr/bin/env python3
"""Turn-2 prompts: each cell gets its own review (from the blind pack's name), in turn2-template.md.
Usage: python3 -I 06-turn2-prompts.py <coordinator r2 dir> <reviews dir> <out dir>"""
import json, re, sys
from pathlib import Path
R, V, O = map(Path, sys.argv[1:4]); O.mkdir(parents=True, exist_ok=True)
key = json.loads((R / 'results' / 'judge-r2-key.json').read_text())
cfg = json.loads((R / 'results' / 'r2-config-key.json').read_text())
tpl = (R / 'prompts' / 'turn2-template.md').read_text()
for pack, X in sorted(key.items()):
    review = (V / f'{pack}.md').read_text().strip()
    review = re.sub(rf'\b{re.escape(pack)}\b', 'your design', review)
    rust = ', and `rust/build.sh --test`' if cfg[X]['task'] == 'S' else ''
    (O / f'{X}.md').write_text(tpl.replace('{{REVIEW}}', review).replace('{{RUST}}', rust))
    print(X, pack, len(review.split()), 'words')
