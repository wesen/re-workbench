"""Run one script in QuickJS. Every ability it has comes from here."""
from __future__ import annotations

import hashlib
import json
import time
import traceback
from pathlib import Path

import quickjs

from . import epson
from .engine import Engine, Job
from .errors import BinqError

PRELUDE = Path(__file__).with_name('js') / 'prelude.js'
OFFSET = 100000
MEMORY = 256 * 1024 * 1024


class Host:
    def __init__(self, script=None, params=None, allow=(), read=(), write=(), out=print, list_params=False, swaps=None, plan_only=False, strict=False, cache=None):
        self.script = Path(script).resolve() if script else None
        self.params, self.allow, self.out = dict(params or {}), set(allow), out
        self.swaps = {name: Path(path).resolve() for name, path in (swaps or {}).items()}
        for name in self.swaps:
            if name not in epson.FILES: raise BinqError(f"No Epson file is called '{name}'", 'Known: ' + ', '.join(epson.FILES))
        self.read_roots = [Path(p).resolve() for p in [*epson.READ_ROOTS, *read, *self.swaps.values()]]
        self.write_roots = [Path(p).resolve() for p in write]
        self.reports, self.declared, self.logs, self.evidence = [], [], [], []
        self.notes = []          # for the person, about the reports
        self.earlier = {}        # unchecked calls behind values that the script took out with run()
        self.list_params, self.plan_only = list_params, plan_only
        self.engine = Engine(self)
        self.engine.strict = strict
        self.cache, self.saved, self.asked = cache, 0, 0         # answers from earlier runs; how many we used; how many questions there were

    # --- permissions -------------------------------------------------------------------
    def can_read(self, path):
        real = Path(path).resolve()
        return any(real.is_relative_to(r) for r in self.read_roots)

    def may_read(self, path):
        real = Path(path).resolve()
        if not self.can_read(real): raise BinqError(f'Reading {path} is not allowed.', f'Use --allow-read {path}')
        return real

    def may_write(self, path):
        path = Path(path)
        real = path.resolve()
        if not any(real.is_relative_to(r) for r in self.write_roots): raise BinqError(f'Writing {path} is not allowed.', f'Use --allow-write {path.parent}')
        return real

    def need(self, ability):
        if ability not in self.allow: raise BinqError(f"'{ability}' is not allowed.", f'Use --allow {ability}')

    # --- the one door between JavaScript and Python -----------------------------------------
    def door(self, text):
        try:
            request = json.loads(text)
            value = getattr(self, 'do_' + request['do'])(request)
            return json.dumps({'ok': True, 'value': big(value)})
        except BinqError as exc:
            return json.dumps({'ok': False, 'error': str(exc), 'hint': exc.hint})
        except RecursionError:
            return json.dumps({'ok': False, 'error': 'This is nested too deeply'})
        except Exception as exc:            # a bug in binq, not in the script
            where = traceback.extract_tb(exc.__traceback__)[-1]
            return json.dumps({'ok': False, 'error': f'binq problem: {type(exc).__name__}: {exc} ({Path(where.filename).name}:{where.lineno})'})

    def call_live(self, index, item):
        reply = json.loads(self.live(index, json.dumps(big(item))))
        if not reply['ok']: raise BinqError('In a live lambda: ' + reply['error'])
        return small(reply['value'])

    def do_run(self, r):
        value = self.work_out(r)
        self.earlier.update(self.evidence[-1].unchecked)
        return value

    def work_out(self, r):
        if self.plan_only: raise BinqError('This script needs a result before it is finished, so its plan cannot be shown without running it.')
        # a live lambda may run another plan while this one is running
        outer = {k: getattr(self.engine, k, None) for k in ('nodes', 'keys', 'stack', 'bound')}
        self.engine.bound = {}
        try:
            value, evidence = self.answer(r['plan'])
            self.last_keys = {k for k in (self.engine.keys or {}).values() if k}     # the memo entries this answer used
        finally:
            for k, v in outer.items(): setattr(self.engine, k, v)
        self.evidence.append(evidence)
        return value

    def answer(self, plan):
        """(value, evidence) for a plan, perhaps saved by an earlier run."""
        from .engine import Evidence
        self.asked += 1
        found = self.cache.key(self, plan) if self.cache else None
        if found is not None:
            record = self.cache.get(found[0])
            if record is not None:
                self.saved += 1
                evidence = Evidence()
                for name, v in record['evidence'].items(): setattr(evidence, name, v)
                return record['value'], evidence
        value, evidence = self.engine.run(plan)
        if found is not None and evidence.basis != 'tested' and not evidence.volatile and self.unchanged(plan, found[1], evidence):
            self.cache.put(found[0], value, evidence)
        return value, evidence

    def unchanged(self, plan, files, evidence):
        """Do the files still have the contents that the key stands for, and did the engine see exactly those?"""
        self.engine.nodes, self.engine.keys = plan['nodes'], {}
        try: now = self.engine.sources()
        except (BinqError, OSError): return False
        return now == files and all(f['sha256'] in files.values() for f in evidence.files.values())

    def do_fingerprint(self, r):
        outer = {k: getattr(self.engine, k, None) for k in ('nodes', 'keys')}
        try:
            found = self.engine.fingerprint(r['plan'])
        finally:
            for k, v in outer.items(): setattr(self.engine, k, v)
        if found is None: raise BinqError('A plan with a live lambda has no fingerprint')
        return found

    def do_report(self, r):
        if self.plan_only:
            self.reports.append(r['plan'])
            self.out('\n'.join(outline(r['plan'])))
            return None
        value = self.work_out(r)
        self.reports.append(value)
        self.out(json.dumps(value, indent=2, ensure_ascii=False))
        own = self.evidence[-1].unchecked
        for line in own: self.notes.append(f'Report {len(self.reports)} relies on {line}')
        for line in self.earlier:           # plain JavaScript values don't say where they came from
            if line not in own: self.notes.append(f'Report {len(self.reports)} may rely on {line}')
        return None

    def do_log(self, r):
        self.logs.append(r['text'])
        return None

    def do_param(self, r):
        kind, name, options = r['kind'], r['name'], r.get('options') or {}
        self.declared.append({'name': name, 'kind': kind, **options})
        value = self.params.get(name, options.get('value'))
        if value is None and kind == 'choice': value = options['choices'][0]
        if value is None:
            if self.list_params: return ''
            raise BinqError(f"The parameter '{name}' needs a value.", f'Use --param {name}=...')
        if isinstance(value, str) and kind in ('slider', 'toggle', 'choice'):
            try: value = int(value, 16) if kind == 'slider' and value.lower().startswith('0x') else json.loads(value)
            except ValueError: pass
        if kind == 'slider':
            if isinstance(value, bool) or not isinstance(value, (int, float)): raise BinqError(f'{name} = {value!r} is not a number.')
            low, high = options.get('min', value), options.get('max', value)
            if not low <= value <= high: raise BinqError(f'{name} = {value} is outside {low}..{high}.')
            step = options.get('step')
            if step and abs(round((value - low) / step) * step - (value - low)) > 1e-9: raise BinqError(f'{name} = {value} is not a step of {step} from {low}.')
        elif kind == 'choice' and value not in options['choices']:
            raise BinqError(f"{name} = {value} isn't one of {', '.join(map(str, options['choices']))}.")
        elif kind == 'toggle' and not isinstance(value, bool):
            raise BinqError(f'{name} must be true or false.')
        elif kind == 'file':
            return str(value)
        return value

    def do_require(self, r):
        if self.script is None: raise BinqError('require() needs a script file')
        root = self.script.parent
        base = Path(r['from']).parent if r.get('from') else root
        path = (base / r['path']).resolve()
        if path.suffix != '.js': path = path.with_name(path.name + '.js')
        if not path.is_relative_to(root): raise BinqError(f"require('{r['path']}') is outside the script's folder")
        if not path.is_file(): raise BinqError(f"require('{r['path']}') was not found", f'Looked for {path}')
        return {'path': str(path), 'text': path.read_text()}

    def do_write(self, r):
        if self.plan_only: raise BinqError('Nothing is written while showing a plan.')
        path = self.may_write(r['path'])
        self.engine.nodes, self.engine.keys = r['plan']['nodes'], {}
        from .engine import Evidence
        self.engine.stack = [Evidence()]
        job = self.engine.value(r['plan']['root'])
        if not isinstance(job, Job): raise BinqError('Only a print job can be written')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(job.data)
        return {'path': str(path), 'bytes': len(job.data), 'sha256': hashlib.sha256(job.data).hexdigest()}

    def do_session(self, r):
        from . import printer
        what = r['what']
        if self.plan_only: raise BinqError('The printer is not used while showing a plan.')
        if what == 'sleep':
            time.sleep(min(10, max(0, r['seconds'])))
            return None
        if what == 'check':
            path = self.may_read(epson.resolve(r['path']))
            return {'path': str(path), 'bytes': path.stat().st_size, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
        self.need('print' if what in ('print', 'cancel') else 'printer-status')
        if what == 'print': r = {**r, 'path': str(self.may_read(epson.resolve(r['path'])))}
        return printer.act(r)

    # --- running -----------------------------------------------------------------------------
    def context(self):
        js = quickjs.Context()
        js.set_memory_limit(MEMORY)
        js.set_max_stack_size(8 * 1024 * 1024)
        js.add_callable('__host', self.door)
        js.eval(PRELUDE.read_text())
        self.live = js.get('__live')
        js.eval('delete globalThis.__live')
        return js

    def execute(self, source, name='script.js'):
        """Run source. Returns None, or an error message for the person."""
        js = self.context()
        # every piece of code is called '<input>' by QuickJS, so the script starts far below binq's own lines
        wrapper = '\n' * OFFSET + '(async () => {' + source + '\n})().then(() => { globalThis.__done = "ok" }, e => { globalThis.__done = "error"; globalThis.__error = String(e && e.message || e); globalThis.__stack = String(e && e.stack || "") })'
        try:
            js.eval(wrapper)
        except quickjs.JSException as exc:
            line = first_line(str(exc))
            return f"{str(exc).splitlines()[0]}" + (f'\n  at {name}:{line}' if line else '')
        while js.execute_pending_job(): pass
        done = js.get('__done')
        if done == 'ok': return None
        if done != 'error': return f'{name}: the script waits for something that never happens'
        line = first_line(js.get('__stack') or '')
        return js.get('__error') + (f'\n  at {name}:{line}' if line else '')


def first_line(stack):
    """The script line in a QuickJS stack, or None if it can't be trusted.

    QuickJS does not record the line of a plain property lookup or operator, so
    an error raised by one of those would point at the wrong line.
    """
    import re
    before = None
    for frame in stack.splitlines():
        m = re.match(r'\s*at (?:(\S+) \()?<input>(?::(\d+))?', frame)
        if not m: continue
        line = int(m.group(2) or 0) - OFFSET
        if line > 0: return None if before in ('get', 'set', 'toPrimitive', 'iterator') else line
        before = m.group(1)
    return None


def outline(plan):
    """A plan as indented text. A part used twice is shown once."""
    lines, seen = [], set()

    def short(a):
        text = json.dumps(a['v'], ensure_ascii=False) if a['k'] in ('lit', 'pattern') else ''
        return text if len(text) <= 100 else text[:97] + '...'

    def show(label, a, depth):
        pad, k = '  ' * depth + (label + ': ' if label else ''), a['k']
        if k == 'ref':
            n = plan['nodes'][a['id']]
            again = a['id'] in seen and n['args']
            lines.append(f"{pad}{n['op']} #{a['id']}" + (' (see above)' if again else ''))
            if again: return
            seen.add(a['id'])
            for name, x in n['args'].items():
                if not (x['k'] == 'lit' and x['v'] is None): show(name, x, depth + 1)
        elif k in ('arr', 'obj'):
            items = list(enumerate(a['v'])) if k == 'arr' else list(a['v'].items())
            lines.append(pad + (('list' if items else '[]') if k == 'arr' else ('table' if items else '{}')))
            for name, x in items: show(str(name), x, depth + 1)
        elif k == 'lambda':
            lines.append(f"{pad}recorded lambda {a['id']}")
            show('', a['body'], depth + 1)
        elif k == 'live':
            lines.append(pad + 'live lambda')
        else:
            lines.append(pad + (short(a) or k))
    show('', plan['root'], 0)
    return lines


def big(v):
    if isinstance(v, bool): return v
    if isinstance(v, int) and abs(v) > 2 ** 53 - 1: return {'$big': str(v)}
    if isinstance(v, dict): return {k: big(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)): return [big(x) for x in v]
    return v


def small(v):
    if isinstance(v, dict):
        if set(v) == {'$big'}: return int(v['$big'])
        return {k: small(x) for k, x in v.items()}
    if isinstance(v, list): return [small(x) for x in v]
    if isinstance(v, float) and v.is_integer(): return int(v)
    return v
