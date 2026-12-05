#!/usr/bin/env python3
"""ninq: binq's grammar with Binary Ninja's reach: questions, listings, types, annotations, evidence and actions.

  ninq.py run SCRIPT.js          run a script (actions are a dry run unless --apply)
  ninq.py plan SCRIPT.js         show what a script would ask and do, without running it
  ninq.py params SCRIPT.js       list the script's parameters as JSON
  ninq.py live SCRIPT.js         run, then run again for each line of JSON parameters on stdin
  ninq.py watch SCRIPT.js        run again whenever a file the script read changes
  ninq.py layer FILE             show a binary's annotation layer (--undo removes the last step,
                                 --binja OUT.bndb writes it into a Binary Ninja database)
  ninq.py rollback [ID]          put back a file that install() replaced (default: the latest)
  ninq.py crash -- PROGRAM ARGS  run a program under a debugger and write a crash report (.ips shape)
  ninq.py serve                  answer MCP requests on stdin/stdout (for agents)
  ninq.py toy                    build the toy driver and print where it is
  ninq.py ui                     the workbench in a browser: benches of tiles, a script per workspace, an agent

--toy points epson:rastertoescpII, epson:EPConvertManager and epson:ESCPLib (and @13.50, @13.51) at the toy driver.
NINQ_BACKEND=binja uses Binary Ninja's ILs for listings, when its Python API can be imported.
See tools/ninqlib/README.md and the examples in tools/ninqlib/examples.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

ABILITIES = ('oracle', 'printer-status', 'print', 'write-db', 'install', 'sign', 'debug', 'ask')


def options(parser):
    parser.add_argument('--param', action='append', default=[], metavar='NAME=VALUE')
    parser.add_argument('--allow', action='append', default=[], choices=ABILITIES)
    parser.add_argument('--allow-read', action='append', default=[], metavar='PATH')
    parser.add_argument('--allow-write', action='append', default=[], metavar='PATH')
    parser.add_argument('--swap', action='append', default=[], metavar='NAME=PATH', help='read another file in place of epson:NAME (or NAME@VERSION)')
    parser.add_argument('--toy', action='store_true', help='use the toy driver for the Epson names')
    parser.add_argument('--apply', action='store_true', help='do the actions, instead of saying what they would do')
    parser.add_argument('--answer', action='append', default=[], metavar='ID=ANSWER', help='answer a question that ask.user() would ask')
    parser.add_argument('--state', default='.ninq', help='folder for layers, kept answers, installs and the toy driver')
    parser.add_argument('--timeout', type=float, default=300, help='seconds')
    parser.add_argument('--strict', action='store_true')
    parser.add_argument('--no-cache', action='store_true')


def swaps_of(args):
    """--swap NAME=PATH entries (and the toy driver's, with --toy). A PATH may be another epson: name."""
    swaps = dict(p.partition('=')[::2] for p in getattr(args, 'swap', []) or [])
    if getattr(args, 'toy', False):
        from ninqlib import toy
        for name, path in toy.swaps(args.state).items(): swaps.setdefault(name, str(path))
    if any(v.startswith('epson:') for v in swaps.values()):
        import ninqlib.host  # noqa: F401  (Epson names with versions)
        from binqlib import epson
        for k, v in list(swaps.items()):
            if v.startswith('epson:'): swaps[k] = str(epson.resolve(v, {n: p for n, p in swaps.items() if n != k}))
    return swaps


def make_host(args, out=None, quiet=False):
    from binqlib.cache import from_settings
    from ninqlib.host import NinqHost
    swaps = swaps_of(args)
    read = list(args.allow_read)
    read.append(args.state)
    params = dict(p.partition('=')[::2] for p in args.param)
    return NinqHost(Path(args.script) if getattr(args, 'script', None) else None, params, args.allow, read, args.allow_write,
                    out=out or ((lambda s: None) if quiet else (lambda s: print(s, flush=True))), list_params=quiet,
                    plan_only=args.command == 'plan', strict=args.strict, cache=None if args.no_cache or args.apply else from_settings(False),
                    swaps=swaps, apply=args.apply, answers=dict(p.partition('=')[::2] for p in args.answer), state=Path(args.state))


def summary(host):
    did = [s for s, n in host.actions for _ in range(n)]
    if not did: return
    would = [s for s in did if s.startswith('would') or s in ('proposed', 'designed')]
    blocked = [s for s in did if s.startswith('blocked') or s.startswith('failed')]
    if would and not host.apply:
        print(f'Nothing was changed. Run with --apply to do the {len(would)} action{"s" if len(would) != 1 else ""} that would happen'
              + (f' ({len(blocked)} blocked)' if blocked else '') + '.', file=sys.stderr)


def ids(names):
    """'A1', 'A2', 'A3', 'A6' -> 'A1–A3, A6'"""
    nums = sorted(int(n[1:]) for n in names)
    out, i = [], 0
    while i < len(nums):
        j = i
        while j + 1 < len(nums) and nums[j + 1] == nums[j] + 1: j += 1
        out.append(f'A{nums[i]}' if i == j else f'A{nums[i]}–A{nums[j]}')
        i = j + 1
    return ', '.join(out)


def evidence(host):
    """How sure each report is, on stderr: its basis, what it assumed, and which files it read.
    binq's lifting assumptions (A1–A14) are named but not spelled out."""
    rows = host.report_evidence
    if not rows: return
    print('Evidence:', file=sys.stderr)
    legend = {}
    for r in rows:
        lifting = [a for a in r['assumes'] if a[0] == 'A' and a[1:].isdigit()]
        own = [a for a in r['assumes'] if a not in lifting]
        legend.update({a: r['assumes'][a] for a in own})
        parts = [r['basis']]
        if own or lifting: parts.append('assumes ' + ', '.join(own + ([ids(lifting)] if lifting else [])))
        if r['files']: parts.append('reads ' + ', '.join(f.split('#')[0] for f in r['files']))
        if r['volatile']: parts.append('may differ next run')
        label = f"report {r['report']}" + (f" ({r['name']})" if r.get('name') else '')
        print(f'  {label}: ' + ' · '.join(parts), file=sys.stderr)
    for a, text in sorted(legend.items()):
        print(f'  {a}: {text}', file=sys.stderr)


def child(args):
    quiet = args.command == 'params'
    host = make_host(args, quiet=quiet)
    problem = host.execute(Path(args.script).read_text(), Path(args.script).name)
    for line in host.logs: print(line, file=sys.stderr)
    if host.notes: print('Not checked:', *host.notes, sep='\n  ', file=sys.stderr)
    evidence(host)
    if quiet:
        print(json.dumps(host.declared, indent=2))
        return 0
    host.save_kept()
    summary(host)
    sources = sorted({str(p) for p in host.engine.files})
    (Path(args.state) / 'watch').mkdir(parents=True, exist_ok=True)
    (Path(args.state) / 'watch' / (Path(args.script).stem + '.json')).write_text(json.dumps(sources))
    if problem:
        print(problem, file=sys.stderr)
        return 1
    return 0


def run_child(args, argv):
    try:
        return subprocess.run([sys.executable, __file__, *argv, '--child'], timeout=args.timeout).returncode
    except subprocess.TimeoutExpired:
        print(f'Stopped after {args.timeout:g} seconds. Use --timeout for more.', file=sys.stderr)
        return 124


def live(args):
    """Run once, then again for each line of JSON on stdin, reusing every answer whose plan didn't change.
    Each run prints one line of JSON: {"params", "reports", "nodes": {"reused", "worked out"}, "problem"}."""
    host = make_host(args, out=lambda text: None)
    from binqlib import engine as E
    counts = {'reused': 0, 'worked out': 0}
    node = E.Engine.node

    def counted(self, i):
        key = self.key(i)
        if key is not None:          # nodes inside lambdas have no fixed identity, so they always run
            counts['reused' if (key, self.strict) in self.memo else 'worked out'] += 1
        return node(self, i)
    E.Engine.node = counted
    source = Path(args.script).read_text()
    for line in [None, *sys.stdin]:
        if line is not None:
            line = line.strip()
            if not line: continue
            try:
                host.params.update(json.loads(line))
            except ValueError:
                print('Each line should be JSON, for example {"minSize": 512}', file=sys.stderr)
                continue
        counts.update({'reused': 0, 'worked out': 0})
        host.reports, host.declared, host.notes, host.report_evidence = [], [], [], []
        problem = host.execute(source, Path(args.script).name)
        print(json.dumps({'params': host.params, 'reports': host.reports, 'evidence': host.report_evidence, 'nodes': dict(counts), 'problem': problem},
                         ensure_ascii=False), flush=True)
    return 0


def watch(args, argv):
    """Run, then run again when a file that the run read changes."""
    import hashlib
    state = Path(args.state) / 'watch' / (Path(args.script).stem + '.json')

    def shas():
        files = json.loads(state.read_text()) if state.is_file() else []
        return {f: hashlib.sha256(Path(f).read_bytes()).hexdigest() if Path(f).is_file() else 'missing' for f in files}
    argv = ['run' if a == 'watch' else a for a in argv]
    argv = [a for i, a in enumerate(argv) if not (a in ('--every', '--once') or a.startswith('--every=') or (i and argv[i - 1] == '--every'))]
    runs = 0
    while True:
        runs += 1
        print(f'run {runs}  {time.strftime("%H:%M:%S")}', file=sys.stderr, flush=True)
        run_child(args, argv)
        before = shas()
        print(f'watching {len(before)} file{"s" if len(before) != 1 else ""}: ' + ', '.join(f'{Path(f).name} ({s[:8]})' for f, s in before.items()), file=sys.stderr, flush=True)
        if args.once: return 0
        while shas() == before: time.sleep(args.every)
        changed = [Path(f).name for f, s in shas().items() if before.get(f) != s]
        print(f'changed: {", ".join(changed)}', file=sys.stderr, flush=True)


def layer(args):
    from binqlib.elf import open_program
    from binqlib import epson
    import ninqlib.host  # noqa: F401  (Epson names with versions)
    from ninqlib.layer import Layers
    swaps = swaps_of(args)
    f = open_program(epson.resolve(args.file, swaps))
    b = f.arch(args.arch) if args.arch or len(f.slices) > 1 else f.arch()
    layers = Layers(Path(args.state) / 'layers')
    L = layers.of(b)
    if args.binja:
        from ninqlib import binja
        from ninqlib.ops_evidence import static_base
        print(json.dumps(binja.write_layer(L, b.file.path, args.binja, static_base(b)), indent=2))
        return 0
    if args.undo:
        step = L.undo()
        print(f"Removed step {step['id']} ({step['count']} changes from {step['script']})" if step else 'Nothing to undo.')
        return 0
    print(L.text(), end='')
    return 0


def rollback(args):
    from ninqlib.actions import rollback as undo
    ident = args.id
    if ident == '--last' or args.last:
        done = sorted((p for p in (Path(args.state) / 'installs').glob('*') if (p / 'manifest.json').is_file() and not (p / 'rolled-back').is_file()),
                      key=lambda p: json.loads((p / 'manifest.json').read_text())['time'])
        if not done:
            print('Nothing to roll back.')
            return 0
        ident = done[-1].name
    print(json.dumps(undo(Path(args.state), ident), indent=2))
    return 0


def ui(args):
    """`ninq ui`: build the demos (and the toy, with --toy), seed workspaces from the presets, serve the bench."""
    import shutil
    from binqlib.errors import BinqError
    from ninqlib import bench, demos, host, server
    state = Path(args.state).resolve()
    state.mkdir(parents=True, exist_ok=True)
    try:
        host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    except BinqError as exc:
        print(f'Demos not built ({exc}); presets that use demo: names will say so.', file=sys.stderr)
    swaps = swaps_of(args)
    toy_paths = None
    if args.toy:
        from ninqlib import toy
        toy_paths = toy.build(state)['13.51']
    demos.fixtures(state, toy_paths)
    folder = state / 'workspaces'
    (folder / 'lib').mkdir(parents=True, exist_ok=True)
    for lib in (Path(__file__).resolve().parent / 'ninqlib' / 'examples' / 'lib').glob('*.js'):
        if not (folder / 'lib' / lib.name).exists(): shutil.copy2(lib, folder / 'lib' / lib.name)
    spaces = bench.Workspaces(folder)
    if not spaces.list() and args.seed != 'none':
        for p in bench.presets():
            if args.seed == 'all' or p['id'].startswith('a-'):
                spaces.create(p['id'].split('-', 1)[1], preset=p['id'])
    read = [*args.allow_read, '/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', str(state)]
    config = {'state': str(state), 'allow': args.allow, 'read': read, 'write': [*args.allow_write, str(state / 'out')], 'swaps': swaps,
              'toy': args.toy, 'agent': args.agent, 'model': args.model, 'verbose': args.verbose, 'budget': args.budget, 'watch': not args.no_watch}

    def ready(httpd, app):
        print(f'ninq ui: http://{args.host}:{httpd.server_address[1]}/  ({len(spaces.list())} workspaces in {folder}; '
              f"agent: {app.agent.describe()['provider']}{'' if app.agent.describe()['ready'] else ' (not connected: set ANTHROPIC_API_KEY)'})", flush=True)
    try:
        server.serve(config, args.host, args.port, ready)
    except KeyboardInterrupt:
        pass
    return 0


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    is_child = '--child' in argv
    if is_child: argv.remove('--child')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    for name in ('run', 'plan', 'params', 'live', 'watch'):
        p = sub.add_parser(name)
        p.add_argument('script')
        options(p)
        if name == 'watch':
            p.add_argument('--every', type=float, default=30, help='seconds between checks')
            p.add_argument('--once', action='store_true', help='run once and exit (for tests)')
    p = sub.add_parser('layer')
    p.add_argument('file')
    p.add_argument('--arch')
    p.add_argument('--undo', action='store_true')
    p.add_argument('--binja', metavar='OUT.bndb', help='write the layer into a Binary Ninja database (needs its Python API)')
    p.add_argument('--swap', action='append', default=[])
    p.add_argument('--toy', action='store_true')
    p.add_argument('--state', default='.ninq')
    p = sub.add_parser('rollback')
    p.add_argument('id', nargs='?', default='--last')
    p.add_argument('--last', action='store_true', help='the latest install that is not rolled back yet')
    p.add_argument('--state', default='.ninq')
    p = sub.add_parser('crash')
    p.add_argument('--out', required=True)
    p.add_argument('--stdin')
    p.add_argument('--toy', action='store_true', help="epson: names in PROGRAM ARGS mean the toy driver's files")
    p.add_argument('--swap', action='append', default=[])
    p.add_argument('--state', default='.ninq')
    p.add_argument('program', nargs=argparse.REMAINDER)
    p = sub.add_parser('serve')
    p.add_argument('--state', default='.ninq')
    p.add_argument('--toy', action='store_true')
    p.add_argument('--swap', action='append', default=[])
    p.add_argument('--allow', action='append', default=[], choices=ABILITIES)
    p.add_argument('--allow-write', action='append', default=[])
    p = sub.add_parser('toy')
    p.add_argument('--state', default='.ninq')
    p = sub.add_parser('ui', help='the workbench in a browser')
    p.add_argument('--state', default='.ninq')
    p.add_argument('--toy', action='store_true', help='build the toy Epson driver too (for the presets that use epson: names)')
    p.add_argument('--swap', action='append', default=[], metavar='NAME=PATH')
    p.add_argument('--allow', action='append', default=[], choices=ABILITIES)
    p.add_argument('--allow-read', action='append', default=[], metavar='PATH')
    p.add_argument('--allow-write', action='append', default=[], metavar='PATH')
    p.add_argument('--agent', choices=['anthropic', 'mock'], default='anthropic', help='mock: an offline agent that runs the code you give it')
    p.add_argument('--model', default=None, help='the model for the agent (default: $NINQ_MODEL or claude-sonnet-5-5)')
    p.add_argument('--seed', choices=['all', 'start', 'none'], default='all', help='workspaces to make from the presets on the first start')
    p.add_argument('--host', default='127.0.0.1')
    p.add_argument('--port', type=int, default=8765)
    p.add_argument('--verbose', action='store_true')
    p.add_argument('--budget', type=float, default=1.0, metavar='SECONDS', help='how long a request works on tiles before the rest are sent as they finish (default 1)')
    p.add_argument('--no-watch', action='store_true', help='do not work tiles out again when a file they read changes on disk')
    args = parser.parse_args(argv)
    from binqlib.errors import BinqError
    try:
        if args.command in ('run', 'plan', 'params'):
            return child(args) if is_child else run_child(args, argv)
        if args.command == 'live': return live(args)
        if args.command == 'watch': return watch(args, argv)
        if args.command == 'layer': return layer(args)
        if args.command == 'rollback': return rollback(args)
        if args.command == 'crash':
            from ninqlib.debug import record_crash
            program = [a for a in args.program if a != '--']
            swaps = swaps_of(args)
            if any(a.startswith('epson:') for a in program):
                import ninqlib.host  # noqa: F401  (Epson names with versions)
                from binqlib import epson
                program = [str(epson.resolve(a, swaps)) if a.startswith('epson:') else a for a in program]
            print(json.dumps(record_crash(program, args.out, args.stdin), indent=2))
            return 0
        if args.command == 'serve':
            from ninqlib.mcp import serve
            return serve(args)
        if args.command == 'ui': return ui(args)
        if args.command == 'toy':
            from ninqlib import toy
            print(json.dumps({v: {k: str(p) for k, p in fs.items()} for v, fs in toy.build(args.state).items()}, indent=2))
            return 0
    except BinqError as exc:
        print(f'{exc}' + (f' {exc.hint}' if exc.hint else ''), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
