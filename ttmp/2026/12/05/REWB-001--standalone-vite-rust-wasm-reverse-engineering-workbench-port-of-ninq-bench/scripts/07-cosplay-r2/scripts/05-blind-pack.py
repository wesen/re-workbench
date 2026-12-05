#!/usr/bin/env python3
"""Pack round 2's design notes blind: per task, shuffled, cell letters and file numbers scrubbed, frontmatter dropped.
Usage: python3 -I 05-blind-pack.py <worktrees> <coordinator r2 dir> <pack dir>"""
import json, random, re, sys
from pathlib import Path
W, R, P = map(Path, sys.argv[1:4])
key = json.loads((R / 'results' / 'r2-config-key.json').read_text())
out = {}
rng = random.Random(4207)
for task in 'SW':
    cells = sorted(k for k, v in key.items() if v['task'] == task); rng.shuffle(cells)
    for i, X in enumerate(cells, 1):
        f = next((W / f'cosplay-r2-{X.lower()}').glob(f'ttmp/2026/12/05/REWB-001*/design-doc/*cosplay-{X}-design.md'))
        t = f.read_text()
        t = re.sub(r'\A---\n.*?\n---\n', '', t, flags=re.S)
        t = re.sub(rf'cosplay-{X}\b', 'cosplay-X', t, flags=re.I)
        t = re.sub(r'\b(0[4-9]|1[01])-(diary|cosplay)(?!-r1)', r'NN-\2', t)
        t = re.sub(r'\b06-cosplay-X', 'NN-cosplay-X', t)
        name = f'{task}-design-{i}'
        (P / f'{name}.md').write_text(t)
        out[name] = X
        print(name, len(t.split()), 'words', 'leftover letters:', re.findall(r'cosplay-[A-Ha-h]\b', t))
(R / 'results' / 'judge-r2-key.json').write_text(json.dumps(out, indent=1))
# the briefs as the cells saw them (task part, without the per-cell file names)
for task in 'SW':
    (P / f'brief-{task}.md').write_text((R / 'prompts' / 'common.md').read_text().replace('<ID>', 'X') + (R / 'prompts' / f'{task}.md').read_text())
