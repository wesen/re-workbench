#!/usr/bin/env python3
"""binq: ask questions about compiled programs with JavaScript.

  binq.py run SCRIPT.js      run a script and print its reports as JSON
  binq.py plan SCRIPT.js     show what a script would ask, without running it
  binq.py params SCRIPT.js   list the script's parameters as JSON
  binq.py guide GUIDE.md     run the examples in the guide (--write updates results)
  binq.py cache              how many answers are saved (--clear removes them)
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

BLOCK = re.compile(r'```js name=(?P<name>\S+)(?P<tags>[^\n]*)\n(?P<code>.*?)```\n+```json (?P<kind>expected|captured)\n(?P<json>.*?)```\n', re.S)
ABILITIES = ('oracle', 'printer-status', 'print')


def options(parser):
    parser.add_argument('--param', action='append', default=[], metavar='NAME=VALUE')
    parser.add_argument('--allow', action='append', default=[], choices=ABILITIES)
    parser.add_argument('--allow-read', action='append', default=[], metavar='PATH')
    parser.add_argument('--allow-write', action='append', default=[], metavar='PATH')
    parser.add_argument('--swap', action='append', default=[], metavar='NAME=PATH', help='read another file in place of epson:NAME')
    parser.add_argument('--timeout', type=float, default=120, help='seconds')
    parser.add_argument('--strict', action='store_true', help="answer 'unknown' where an answer relies on a call that was not checked")
    parser.add_argument('--no-cache', action='store_true', help='work everything out again, and save nothing')


def child(args):
    """Runs inside the child process."""
    from binqlib.cache import from_settings
    from binqlib.host import Host
    params = dict(p.partition('=')[::2] for p in args.param)
    quiet = args.command == 'params'
    host = Host(args.script, params, args.allow, args.allow_read, args.allow_write, out=(lambda s: None) if quiet else (lambda s: print(s, flush=True)),
                list_params=quiet, plan_only=args.command == 'plan', strict=args.strict, cache=from_settings(args.no_cache), swaps=dict(p.partition('=')[::2] for p in args.swap))
    problem = host.execute(Path(args.script).read_text(), Path(args.script).name)
    for line in host.logs: print(line, file=sys.stderr)
    if host.notes: print('Not checked:', *host.notes, sep='\n  ', file=sys.stderr)
    if host.saved and not quiet: print(f'Saved answers: {host.saved} of {host.asked} (--no-cache works them out again)', file=sys.stderr)
    if quiet:
        print(json.dumps(host.declared, indent=2))
        return 0
    if getattr(args, 'save', None):
        Path(args.save).write_text(json.dumps(host.reports, indent=2, ensure_ascii=False) + '\n')
    if getattr(args, 'against', None):
        from binqlib.engine import differs
        difference = differs(host.reports, json.loads(Path(args.against).read_text()))
        print(f'Changed: {difference}' if difference else 'Same as before.', file=sys.stderr)
        if difference and not problem: return 3
    if problem:
        print(problem, file=sys.stderr)
        return 1
    return 0


def run(args, argv):
    """A child process, so that a time limit always works."""
    try:
        return subprocess.run([sys.executable, __file__, *argv, '--child'], timeout=args.timeout).returncode
    except subprocess.TimeoutExpired:
        print(f'Stopped after {args.timeout:g} seconds. Use --timeout for more.', file=sys.stderr)
        return 124


def run_text(code, allow=(), timeout=120, folder=None):
    """Run source text. Returns (reports, error)."""
    import tempfile
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        script = Path(temp) / 'example.js'
        script.write_text(code)
        command = [sys.executable, __file__, 'run', str(script), '--timeout', str(timeout)]
        for a in allow: command += ['--allow', a]
        done = subprocess.run(command, capture_output=True, text=True)
    reports, decoder, text = [], json.JSONDecoder(), done.stdout.strip()
    while text:
        value, end = decoder.raw_decode(text)
        reports.append(value)
        text = text[end:].strip()
    return reports, done.stderr.strip() if done.returncode else None


def guide(args):
    text = Path(args.guide).read_text()
    bad = 0

    def one(m):
        nonlocal bad
        allow = re.findall(r'allow=(\S+)', m['tags'])
        if args.only and m['name'] != args.only: return m.group(0)
        if any(a not in args.allow for a in allow):
            print(f"skip  {m['name']} (needs {allow})")
            return m.group(0)
        reports, problem = run_text(m['code'], allow)
        if problem:
            bad += 1
            print(f"FAIL  {m['name']}: {problem}")
            return m.group(0)
        got = reports[0] if len(reports) == 1 else reports
        same = m['kind'] == 'captured' and shorten(got) == json.loads(m['json'])
        print(f"{'ok   ' if same else 'new  '} {m['name']}")
        if not same: bad += not args.write
        return m.group(0)[:m.start('kind') - m.start()] + 'captured\n' + pretty(shorten(got)) + '\n```\n'
    new = BLOCK.sub(one, text)
    if args.write: Path(args.guide).write_text(new)
    return 1 if bad else 0


def shorten(v):
    """Long hashes and addresses would make the guide hard to read."""
    if isinstance(v, dict): return {k: shorten(x) for k, x in v.items()}
    if isinstance(v, list): return [shorten(x) for x in v]
    if isinstance(v, str) and re.fullmatch(r'[0-9a-f]{64}', v): return v[:8] + '...'
    return v


def pretty(v, width=110, indent=0):
    flat = json.dumps(v, ensure_ascii=False)
    if len(flat) + indent <= width or not isinstance(v, (dict, list)): return flat
    pad, inner = ' ' * indent, ' ' * (indent + 2)
    if isinstance(v, dict):
        return '{\n' + ',\n'.join(f'{inner}{json.dumps(k)}: {pretty(x, width, indent + 2)}' for k, x in v.items()) + f'\n{pad}}}'
    return '[\n' + ',\n'.join(inner + pretty(x, width, indent + 2) for x in v) + f'\n{pad}]'


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    inside = '--child' in argv
    if inside: argv.remove('--child')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    for name in ('run', 'plan', 'params'):
        p = sub.add_parser(name)
        p.add_argument('script')
        options(p)
        if name == 'run':
            p.add_argument('--save', metavar='FILE', help='keep the reports as JSON')
            p.add_argument('--against', metavar='FILE', help='compare with kept reports')
    g = sub.add_parser('guide')
    g.add_argument('guide')
    g.add_argument('--write', action='store_true')
    g.add_argument('--only')
    g.add_argument('--allow', action='append', default=[], choices=ABILITIES)
    c = sub.add_parser('cache')
    c.add_argument('--clear', action='store_true')
    args = parser.parse_args(argv)
    if args.command == 'guide': return guide(args)
    if args.command == 'cache':
        from binqlib.cache import from_settings
        cache = from_settings()
        if cache is None: print('Saving answers is turned off (BINQ_CACHE).')
        elif args.clear: print(f'Removed {cache.clear()} saved answers from {cache.folder}')
        else: print(f'{len(cache.entries())} saved answers, {sum(p.stat().st_size for p in cache.entries()):,} bytes, in {cache.folder}')
        return 0
    return child(args) if inside else run(args, argv)


if __name__ == '__main__':
    raise SystemExit(main())
