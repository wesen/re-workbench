#!/usr/bin/env python3
"""How each cosplay cell worked, from its Pi session (.jsonl): a timeline of phases, every failing tool call with its
text, what it read of the orientation documents (AGENTS.md, index, guide, diary), when it started its diary
relative to its work and commits, its test runs, and how much it thought.

Usage: python3 -I 05-transcript-analysis.py <sessions dir (one folder per cell)> [--out report.md]
"""
import json, re, sys, pathlib
from datetime import datetime

def ts(o): return datetime.fromisoformat(o['timestamp'].replace('Z', '+00:00'))

GUIDE = 'design-doc/01-intern-guide'
DOCS = {'AGENTS.md': 'AGENTS.md', 'index.md': 'index', GUIDE: 'guide', 'diary/01-investigation': 'main diary', 'tasks.md': 'tasks'}

def analyse(path):
    L = [json.loads(l) for l in open(path)]
    t0 = ts(L[0])
    calls, results = {}, {}
    think = text = 0
    for o in L:
        m = o.get('message') or {}
        if m.get('role') == 'assistant':
            for c in m.get('content', []):
                if c.get('type') == 'toolCall': calls[c['id']] = (ts(o), c['name'], c.get('arguments', {}))
                elif c.get('type') == 'thinking': think += len(c.get('thinking', ''))
                elif c.get('type') == 'text': text += len(c.get('text', ''))
        elif m.get('role') == 'toolResult':
            out = ''.join(c.get('text', '') for c in m.get('content', []) if c.get('type') == 'text')
            results[m['toolCallId']] = (ts(o), bool(m.get('isError')), out)
    events = []
    for cid, (t, name, args) in sorted(calls.items(), key=lambda kv: kv[1][0]):
        rt, err, out = results.get(cid, (t, False, ''))
        what = args.get('command') or args.get('path') or ''
        what = re.sub(r'cd /home/\S+?cosplay-r1-[a-z]+(/\S*)? &&\s*', '', what)
        events.append({'min': (t - t0).total_seconds() / 60, 'tool': name, 'what': what, 'err': err or bool(re.search(r'(exited with code [1-9]|Command exited with code [1-9])', out)), 'out': out, 'args': args})
    first = lambda pred: next((e['min'] for e in events if pred(e)), None)
    is_code_edit = lambda e: e['tool'] in ('edit', 'write') and 'web/src' in e['what']
    is_diary = lambda e: ('02-diary' in e['what'] or 'doc add' in e['what']) and (e['tool'] in ('edit', 'write') or 'cat >' in e['what'] or 'doc add' in e['what'] or 'cat >>' in e['what'])
    is_commit = lambda e: e['tool'] == 'bash' and 'git commit' in e['what']
    is_test = lambda e: e['tool'] == 'bash' and re.search(r'vitest|tsc -b', e['what'])
    docs = {}
    for e in events:
        for k, label in DOCS.items():
            if k in e['what'] or k in json.dumps(e['args']):
                how = e['tool'] if e['tool'] != 'bash' else re.sub(r'\s+', ' ', e['what'])[:90]
                docs.setdefault(label, []).append(how)
    guide_lines = set()
    for e in events:
        if GUIDE not in json.dumps(e['args']): continue
        a = e['args']
        if e['tool'] == 'read':
            off = a.get('offset', 1) or 1; lim = a.get('limit', 2000) or 2000
            guide_lines.update(range(off, off + lim))
        for m in re.finditer(r"sed -n '?(\d+),(\d+)p", e['what']): guide_lines.update(range(int(m[1]), int(m[2]) + 1))
        if re.search(r'\bcat\b[^|]*' + re.escape(GUIDE), e['what']): guide_lines.update(range(1, 2000))
    tests = [(round(e['min'], 1), 'FAIL' if e['err'] or re.search(r'failed|error TS|×', e['out']) else 'ok', re.sub(r'\s+', ' ', e['what'])[:70]) for e in events if is_test(e)]
    errors = [(round(e['min'], 1), e['tool'], re.sub(r'\s+', ' ', e['what'])[:100], e['out'].strip()[-300:]) for e in events if e['err']]
    return {
        'minutes': round(events[-1]['min'], 1) if events else 0, 'calls': len(events),
        'first_code_edit': first(is_code_edit), 'first_diary': first(is_diary), 'first_commit': first(is_commit),
        'commits': sum(map(is_commit, events)), 'tests': tests, 'errors': errors, 'docs': docs,
        'guide_lines_read': len([x for x in guide_lines if x <= 1800]), 'thinking_chars': think, 'text_chars': text,
    }

def main():
    d = pathlib.Path(sys.argv[1]); out = []
    for cell in sorted(p for p in d.iterdir() if p.is_dir()):
        f = next(cell.glob('*.jsonl'), None)
        if not f: continue
        r = analyse(f)
        r1 = lambda x: '-' if x is None else f'{x:.1f}'
        out.append(f"## {cell.name}\n\n{r['minutes']} min, {r['calls']} tool calls, thinking {r['thinking_chars']:,} chars, "
                   f"visible text {r['text_chars']:,} chars. First code edit at {r1(r['first_code_edit'])} min, diary started "
                   f"at {r1(r['first_diary'])} min, first commit at {r1(r['first_commit'])} min ({r['commits']} commits). "
                   f"Guide lines read: ~{r['guide_lines_read']}.\n")
        out.append('Orientation documents read:\n' + ''.join(f"- {k}: {len(v)}× ({'; '.join(v[:3])})\n" for k, v in r['docs'].items()))
        out.append('Test and type-check runs:\n' + ''.join(f'- {m} min {s}: `{w}`\n' for m, s, w in r['tests']))
        out.append('Failing tool calls:\n' + (''.join(f"- {m} min [{t}] `{w}`\n  → {o!r}\n" for m, t, w, o in r['errors']) or '- none\n'))
    text = '\n'.join(out)
    if '--out' in sys.argv: pathlib.Path(sys.argv[sys.argv.index('--out') + 1]).write_text(text)
    print(text)

main()
