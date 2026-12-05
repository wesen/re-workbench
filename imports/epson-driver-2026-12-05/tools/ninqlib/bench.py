"""Benches: workspace scripts, their UI state, and running them.

A workspace is one JavaScript file. Its bench is the ui.bench(title, tiles) call in it, and everything the UI
changes (tiles moved or docked, a selection, a parameter, a tile closed, a tile added) is written back into the
script: into the .state({...}) after the bench, or into its tiles. So the script alone says what the bench shows.

    layout     {split: 'row'|'col', sizes: [..], children: [..]}  or  {tabs: [ids], active: id}
    selection  {tileId: value}       what is picked in each tile (rows, addresses, ranges)
    params     {name: value}         values of param.*() controls
    closed     [ids]                 tiles that are not shown
    nav        {fn, address, back, forward}   the cursor synced tiles follow
    <slice>    the state of each ui.slice() the script declares

The state changes by actions ({type: 'nav/goto', …}) applied by reducers: js/store.js, which runs here (in a small
QuickJS context) and in the browser. A run remembers which paths of the state the script read; an action that
changes none of them doesn't run the script again.
"""
from __future__ import annotations

import copy
import hashlib
import json
import re
import threading
import time
from pathlib import Path

import quickjs

from binqlib.engine import Cancelled
from binqlib.errors import BinqError

from . import listing
from .host import JS, NinqHost

PRESETS = Path(__file__).with_name('presets')
NAME = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')


# --- script tooling (acorn, in a small JavaScript context of its own) -----------------------------------
class Tools:
    def __init__(self):
        self.lock = threading.Lock()
        js = quickjs.Context()
        for name in ('vendor/acorn.js', 'rewrite.js', 'store.js', 'shapes.js'):
            js.eval((JS / name).read_text())
        self.js = js

    def shapes(self, name, *args, key=None, value=None):
        """Call js/shapes.js: shapes('auto', value). With key, the value is kept in the context by key and args[0]
        is a path into it, so a big value crosses into JavaScript once for all its pages."""
        with self.lock:
            try:
                if key is None:
                    return json.loads(self.js.eval('__ninq_shapes.call')(name, json.dumps(args, default=str)))
                if not self.js.eval('__ninq_shapes.has')(key):
                    self.js.eval('__ninq_shapes.keep')(key, json.dumps(value, default=str))
                return json.loads(self.js.eval('__ninq_shapes.on')(key, name, json.dumps(args, default=str)))
            except quickjs.JSException as exc:
                raise BinqError(str(exc).splitlines()[0].removeprefix('Error: ')) from None

    def store(self, name, *args):
        """Call js/store.js: store('reduce', state, action, slices, ctx) and so on."""
        with self.lock:
            try:
                return json.loads(self.js.eval('__ninq_store.call')(name, json.dumps(args)))
            except quickjs.JSException as exc:
                raise BinqError(str(exc).splitlines()[0].removeprefix('Error: ')) from None

    def bench(self, source):
        with self.lock:
            try:
                return json.loads(self.js.eval('__ninq_tools.findBench')(source))
            except quickjs.JSException as exc:
                raise BinqError('The script does not parse: ' + str(exc).splitlines()[0]) from None

    def eval_body(self, code):
        with self.lock:
            try:
                return self.js.eval('__ninq_tools.evalBody')(code)
            except quickjs.JSException as exc:
                raise BinqError('The code does not parse: ' + str(exc).splitlines()[0]) from None

    def check(self, source):
        with self.lock:
            return self.js.eval('__ninq_tools.check')(source)


_tools = None


def tools():
    global _tools
    if _tools is None: _tools = Tools()
    return _tools


IDENT = re.compile(r'^[A-Za-z_$][A-Za-z0-9_$]*$')


def js_literal(v, indent=0, width=100):
    """Data as a JavaScript literal: short parts on one line, unquoted keys where they are names."""
    flat = _flat(v)
    if len(flat) + indent <= width: return flat
    pad, inner = ' ' * indent, ' ' * (indent + 2)
    if isinstance(v, dict):
        items = [f'{inner}{_key(k)}: {js_literal(x, indent + 2, width)}' for k, x in v.items()]
        return '{\n' + ',\n'.join(items) + f',\n{pad}}}'
    if isinstance(v, list):
        items = [f'{inner}{js_literal(x, indent + 2, width)}' for x in v]
        return '[\n' + ',\n'.join(items) + f',\n{pad}]'
    return flat


def _key(k):
    return k if IDENT.match(k) else json.dumps(k)


def _flat(v):
    if isinstance(v, dict): return '{ ' + ', '.join(f'{_key(k)}: {_flat(x)}' for k, x in v.items()) + ' }' if v else '{}'
    if isinstance(v, list): return '[' + ', '.join(_flat(x) for x in v) + ']'
    if isinstance(v, str): return "'" + v.replace('\\', '\\\\').replace("'", "\\'").replace('\n', '\\n') + "'"
    return json.dumps(v)


def read_state(source):
    info = tools().bench(source)
    if not info.get('found'): return {}, info
    return dict((info.get('state') or {}).get('value') or {}), info


def body(source, info=None):
    """The script without its .state({...}): what a run depends on besides the state."""
    info = info if info is not None else tools().bench(source)
    st = info.get('state') if info.get('found') else None
    if not st: return source
    a, b = source.rfind('.state(', 0, st['start']), st['end']      # the whole .state(…) call: with or without one, the same body
    while b < len(source) and source[b] in ' \t\r\n': b += 1
    if a < 0 or b >= len(source) or source[b] != ')': return source[:st['start']] + source[st['end']:]
    while a > 0 and source[a - 1] in ' \t\r\n': a -= 1
    return source[:a] + source[b + 1:]


def write_state(source, state):
    """The script with its bench's .state({...}) set to state (added after the bench if it has none)."""
    info = tools().bench(source)
    if not info.get('found'): raise BinqError('This workspace has no ui.bench(…) to keep its state in')
    clean = {k: v for k, v in state.items() if v not in (None, {}, [])}
    if info.get('state'):
        s, e = info['state']['start'], info['state']['end']
        indent = len(source[source.rfind('\n', 0, s) + 1:s]) - len(source[source.rfind('\n', 0, s) + 1:s].lstrip())
        return source[:s] + js_literal(clean, indent) + source[e:]
    end = info['chainEnd']
    return source[:end] + '\n  .state(' + js_literal(clean, 2) + ')' + source[end:]


def add_tile(source, tile_id, expr):
    """Declare `const id = expr` above the bench and add id to its tiles."""
    if not IDENT.match(tile_id): raise BinqError(f"A tile id is a name: '{tile_id}' isn't one")
    info = tools().bench(source)
    if not info.get('found'): raise BinqError('This workspace has no ui.bench(title, tiles)')
    if not info.get('tiles'): raise BinqError('The bench has no tiles object to add to: write ui.bench(title, { … })')
    if any(t['key'] == tile_id for t in info['tiles']['items']): raise BinqError(f"There is already a tile '{tile_id}'")
    items = info['tiles']['items']
    last = info['tiles'].get('lastEnd')            # the last entry, a ...spread included
    if info.get('form') == 'function':             # s => ({ … }): the tile goes into the object, where s is in scope
        if last:
            return source[:last] + f', {tile_id}: {expr.strip().rstrip(";")}' + source[last:]
        st, en = info['tiles']['start'], info['tiles']['end']
        return source[:st] + '{ ' + f'{tile_id}: {expr.strip().rstrip(";")}' + ' }' + source[en:]
    declared = tile_id in info.get('declared', [])
    if last:
        at = last
        source = source[:at] + f', {tile_id}' + source[at:]
    else:
        s, e = info['tiles']['start'], info['tiles']['end']
        source = source[:s] + '{ ' + tile_id + ' }' + source[e:]
    if not declared:
        at = info['statementStart']
        source = source[:at] + f'const {tile_id} = {expr.strip().rstrip(";")}\n' + source[at:]
    return source


def remove_tile(source, tile_id):
    info = tools().bench(source)
    items = (info.get('tiles') or {}).get('items') or []
    for i, t in enumerate(items):
        if t['key'] != tile_id: continue
        if len(items) == 1: return source[:t['start']] + source[t['end']:]
        if i + 1 < len(items): return source[:t['start']] + source[items[i + 1]['start']:]
        return source[:items[i - 1]['end']] + source[t['end']:]
    raise BinqError(f"The bench has no tile '{tile_id}'")


# --- layouts: js/store.js has the one implementation, shared with the browser ---------------------------
def leaves(node):
    return tools().store('leaves', node)


def default_layout(ids):
    return tools().store('defaultLayout', list(ids))


def normalize(node, ids, closed=()):
    """Keep only shown tiles that exist, each once; add tiles that aren't placed; fold empty groups and one-child splits."""
    return tools().store('normalize', node, list(ids), list(closed or []))


def dock(layout, tile, where, target=None, ids=None):
    """Move tile next to target ('left', 'right', 'top', 'bottom') or into its tabs ('tab'); without target, at the edge of the bench."""
    return tools().store('dock', layout, tile, where, target, list(ids) if ids is not None else None)


# --- workspaces --------------------------------------------------------------------------------------------
class Workspaces:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def path(self, name):
        if not NAME.match(name or ''): raise BinqError(f"A workspace name is letters, digits, '.', '_' and '-': '{name}' isn't one")
        return self.root / f'{name}.js'

    def list(self):
        out = []
        for p in sorted(self.root.glob('*.js')):
            if p.stem.endswith('.proposal'): continue                 # a proposal shows on its bench
            out.append({'name': p.stem, 'title': header(p.read_text())[0] or p.stem, 'modified': p.stat().st_mtime})
        return out

    def exists(self, name):
        return self.path(name).exists()

    def read(self, name):
        p = self.path(name)
        if not p.exists(): raise BinqError(f"There is no workspace '{name}'", 'Workspaces: ' + ', '.join(w['name'] for w in self.list()))
        return p.read_text()

    def write(self, name, source):
        p = self.path(name)
        tmp = p.with_suffix('.js.tmp')
        tmp.write_text(source)
        tmp.replace(p)

    def create(self, name, source=None, preset=None):
        if self.exists(name): raise BinqError(f"There is already a workspace '{name}'")
        if preset:
            source = preset_source(preset)
        if source is None:
            source = f"// {name}\nimport {{ ui }} from 'ninq/ui'\n\nconst notes = ui.note('Ask the agent, or edit this script.')\n\nexport default ui.bench('{name}', {{ notes }})\n"
        self.write(name, source)
        return name


def header(source):
    """The title and description in a script's first comment lines."""
    lines = []
    for line in source.splitlines():
        if not line.startswith('//'): break
        lines.append(line[2:].strip())
    title = lines[0] if lines else ''
    return title, ' '.join(l for l in lines[1:] if l).strip()


def presets():
    out = []
    for p in sorted(PRESETS.glob('*.js')):
        title, about = header(p.read_text())
        group = p.stem.split('-', 1)[0]
        out.append({'id': p.stem, 'title': title or p.stem, 'about': about, 'group': GROUPS.get(group, 'More')})
    return out


GROUPS = {'a': 'Start here', 'b': 'Reading code', 'c': 'Whole-binary questions', 'd': 'Types and data', 'e': 'Evidence and runs',
          'f': 'Versions and programs', 'g': 'Changes', 'h': 'The agent', 'i': 'Formats (ninq/fmt)', 'j': 'General-purpose widgets'}


def preset_source(pid):
    p = PRESETS / f'{pid}.js'
    if not p.exists(): raise BinqError(f"There is no preset '{pid}'", 'Presets: ' + ', '.join(x['id'] for x in presets()))
    return p.read_text()


# --- running a bench -------------------------------------------------------------------------------------------
class BenchHost(NinqHost):
    """A ninq host that knows its workspace: ui.* reads the state, and eval() can change the workspace."""

    def __init__(self, app, name, **kw):
        super().__init__(**kw)
        self.app, self.ws_name = app, name
        self.ui_selection, self.ui_state = {}, {}
        self.bench = None
        self.eval_value = None
        self.changed = []                   # what eval() changed: ('script'|'open'|'create', name)
        self.reads = set()                  # paths of the state the script read (params and selections; the JS side adds its own)
        self.slices, self.keys, self.effects, self.selectors, self.producers = {}, {}, [], [], []
        self.runner = None

    def do_param(self, r):
        self.reads.add(f"params.{r['name']}")
        return super().do_param(r)

    def do_ui_fixture(self, r):
        path = self.state / 'ui' / 'fixtures' / r['name']
        if any(ch in r['name'] for ch in '*?[') and path.parent.is_dir(): return str(path)      # a pattern, for src.glob()
        if not path.exists(): raise BinqError(f"No fixture '{r['name']}'", 'Fixtures: ' + ', '.join(sorted(p.name for p in (self.state / 'ui' / 'fixtures').glob('*'))))
        return str(path)

    # workspace.* (eval)
    def do_ws(self, r):
        app, name, op = self.app, self.ws_name, r['op']
        if op == 'name': return name
        if op == 'script': return app.workspaces.read(name)
        if op == 'state': return app.state_now(name)
        if op == 'layout': return app.state_now(name).get('layout')
        if op == 'history': return app.history(name).list(int(r.get('limit') or 30))
        if op == 'blame': return app.blame(name, r.get('paths') or None)
        if op == 'docs': return app.bench_docs(name)
        if op == 'tiles': return app.tile_summaries(name)
        if op == 'tile': return app.tile_value(name, r['id'])
        if op == 'run':
            result = app.run(name, force=True)
            return {'problem': result.get('problem'), 'errors': {k: t['error'] for k, t in result['tiles'].items() if t.get('error')}}
        if op == 'dispatch':
            out = app.dispatch(name, r['actions'], by='agent', nested=True, why=r.get('why'))
        elif op == 'restore':
            out = app.restore(name, int(r['n']), by='agent', nested=True)
        elif op == 'refresh':
            out = app.refresh_tiles(name, r.get('ids') or [], nested=True)
        elif op in ('undo', 'redo'):
            out = app.undo(name, by='agent', redo=op == 'redo', nested=True)
        else:
            out = app.mutate(name, r, actor='agent', nested=True)
        self.changed.append(('script', name))
        if isinstance(out, dict) and isinstance(out.get('state'), dict):         # what the eval reads next is the new state
            self.ui_state = dict(out['state'])
            self.params = dict(out['state'].get('params') or {})
            self.ui_selection = dict(out['state'].get('selection') or {})
        if 'state' in out: out = {k: v for k, v in out.items() if k in ('changed', 'rerun', 'reason', 'seq', 'history', 'op')}
        return out

    def do_wss(self, r):
        app, op = self.app, r['op']
        if op == 'list': return app.workspaces.list()
        if op == 'presets': return presets()
        if op == 'create':
            made = app.create(r['name'], preset=r.get('preset'), source=r.get('source'))
            if r.get('open', True): app.event('open', name=made, by='agent')
            self.changed.append(('create', made))
            return {'created': made, 'opened': bool(r.get('open', True))}
        if op == 'open':
            app.workspaces.read(r['name'])
            app.event('open', name=r['name'], by='agent')
            self.changed.append(('open', r['name']))
            return {'opened': r['name']}
        raise BinqError(f'workspaces.{op}() is not known')

    def do_apply_now(self, r):
        before = self.apply
        self.apply = True
        try:
            value = self.work_out({'plan': r['plan']})
            paths = {f.split('#')[0] for f in self.evidence[-1].files}
        finally:
            self.apply = before
        self.app.after_apply(self.ws_name, paths, by='agent', nested=True)
        self.changed.append(('applied', self.ws_name))
        return value

    def do_ui_tile_value(self, r):
        runner = getattr(self, 'runner', None)
        if runner is None or not runner.info: raise BinqError('s.tiles works in the tiles of a bench (s => tile), once the script has made them')
        return runner.value_now(r['id'])

    def do_ui_emit(self, r):
        return self.app.emit(self.ws_name, r['feed'], r['items'])

    def do_eval_result(self, r):
        if 'tile' in r:
            t = r['tile']
            if 'plan' in t: value = self.work_out({'plan': t['plan']})
            else: value = None
            self.eval_value = {'widget': t['kind'], 'value': value}
        elif 'plan' in r:
            self.eval_value = self.work_out({'plan': r['plan']})
        else:
            self.eval_value = r.get('value')
        return True


# One script runs at a time: hosts share module state (declared C types, fragment idioms, the current layer).
RUN = threading.RLock()


class Runner:
    """Runs one workspace's script, and works out its tiles.

    A run executes the script (quick: it only builds plans), then builds the tiles written as builders (s => tile)
    one by one, recording what each one read, and works out each tile's plan. A tile that is still being worked out
    when its time is up is left pending; the server's worker finishes it and sends it on. When an action changes only
    what some builders read, those tiles alone are built and worked out again (refresh); the script doesn't run.
    Newer work for the bench (gen) cancels older work between two nodes of a plan.
    """

    def __init__(self, app, name):
        self.app, self.name = app, name
        self.lock = RUN
        self.host = None
        self.stale = False
        self.last = None
        self.gen = 0                  # bumped by every request for this bench; older work stops when it sees it
        self.info = {}                # tile id → {builder, spec, reads, keys, tags}
        self.tiles = {}               # tile id → the tile as it was last worked out (status loading while pending)
        self.script_reads = set()
        self.context = None           # {'body', 'values'}: what the live JS context was built from
        self.computing = []           # tiles being worked out (to tell a cycle of s.tiles reads)

    def new_host(self):
        cfg = self.app.config
        h = BenchHost(self.app, self.name, script=self.app.workspaces.path(self.name), params={}, allow=cfg['allow'], read=cfg['read'],
                      write=cfg['write'], out=lambda text: None, swaps=cfg['swaps'], cache=None, state=cfg['state'],
                      actor={'id': 'wesen', 'kind': 'person'})
        h.runner = self
        return h

    def reset(self):
        h = self.host
        h.reports, h.declared, h.notes, h.report_evidence, h.logs = [], [], [], [], []
        h.evidence, h.earlier, h.bench, h.eval_value, h.changed = [], {}, None, None, []
        h.actions, h.kept, h.steps = [], {}, {}
        h.reads, h.slices, h.keys, h.effects, h.selectors, h.producers = set(), {}, {}, [], [], []
        h.docs = {}
        listing.IDIOMS.clear()

    def set_state(self, state):
        """The state ui.state(), ui.selected() and param.*() see, for the script and for builders."""
        h = self.host
        h.ui_state = dict(state)
        h.params = dict(state.get('params') or {})
        h.ui_selection = dict(state.get('selection') or {})
        try: h.js.eval('__ninq_reset_state()')
        except Exception: pass

    def execute(self, source, state, extra=None):
        if self.host is None or self.stale:
            self.host, self.stale = self.new_host(), False
        self.reset()
        h = self.host
        h.ui_state = dict(state)
        h.params = dict(state.get('params') or {})
        h.ui_selection = dict(state.get('selection') or {})
        self.context = None                       # a new JS context: the builders now belong to this run
        if extra is not None:
            inner = tools().eval_body(extra)
            code = source + '\n;__ninq_eval_result(await (async () => {\n' + inner + '\n})())\n'
        else:
            code = source
        start = time.time()
        check, h.engine.check = h.engine.check, None
        try:
            problem = h.execute(code, f'{self.name}.js')
        finally:
            h.engine.check = check
        if extra is not None and self.script_reads is not None:
            # an effect, a producer or eval() ran the script again in a new context: its builders are the same ones
            # if the script saw the same values (refresh() checks that), so tiles can still be built alone
            full = tools().store('withInitial', state, h.slices)
            self.context = {'body': body(source), 'values': {p: tools().store('get', full, p) for p in self.script_reads}}
        if problem and extra is not None:
            m = re.search(r'at \S+?:(\d+)$', problem)
            n = source.count('\n') + 2
            if m and int(m.group(1)) > n:
                problem = re.sub(r'at \S+?:(\d+)$', f'at eval:{int(m.group(1)) - n}', problem)
        return problem, time.time() - start

    # --- cancellation ---------------------------------------------------------------------------------------
    def bump(self):
        self.gen += 1
        return self.gen

    def watching(self, gen):
        """Work under gen: it stops (Cancelled) as soon as a newer request bumps the generation."""
        h = self.host

        def check():
            if self.gen != gen: raise Cancelled()
        h.engine.check = check if gen is not None else None

    # --- a run -------------------------------------------------------------------------------------------------
    def run(self, source, memory=None, budget=None, gen=None):
        """Run the script with its saved state (and the slices kept in memory) and work out its tiles: all of them,
        or those that fit in budget seconds (the rest are 'pending')."""
        saved, info = read_state(source)
        state = {**saved, **(memory or {})}
        with self.lock:
            problem, took = self.execute(source, state)
            h = self.host
            bench = h.bench or {'title': self.name, 'tiles': {}, 'state': {}}
            try:
                self.script_reads = set(json.loads(h.js.eval('__ninq_ui_reads()'))) | h.reads
            except Exception:
                self.script_reads = set(h.reads)
            full = tools().store('withInitial', state, h.slices)
            self.context = {'body': body(source, info), 'values': {p: tools().store('get', full, p) for p in self.script_reads}}
            self.info = {}
            for tid, t in (bench.get('tiles') or {}).items():
                builder = t['kind'] == 'builder'
                self.info[tid] = {'builder': builder, 'spec': None if builder else t, 'reads': set(), 'keys': set(), 'tags': []}
            self.tiles = {}
            self.set_state(full)
            pending = self.work(list(self.info), budget, gen)
            params = [{**p, 'value': h.params.get(p['name'], p.get('value'))} for p in h.declared]
            full['layout'] = normalize(full.get('layout'), list(self.info), full.get('closed') or [])
            out = {
                'name': self.name, 'title': bench.get('title') or self.name, 'script': source, 'problem': problem,
                'state': full, 'tiles': self.tiles, 'params': params, 'logs': list(h.logs),
                'notes': list(h.notes), 'ms': round(took * 1000), 'hasBench': bool(info.get('found')),
                'reads': sorted(self.script_reads), 'binds': sorted(self.binds()), 'slices': h.slices, 'keys': h.keys,
                'effects': list(h.effects), 'selectors': list(h.selectors), 'producers': list(h.producers),
                'ids': list(self.info), 'body': self.context['body'], 'look': (bench.get('options') or {}).get('look') or {},
                'pending': pending, 'gen': self.gen, 'docs': dict(getattr(h, 'docs', {}) or {}),
            }
            out['store'] = self.manifest(out)
            self.last = out
            return out

    def binds(self):
        out = set()
        for t in self.tiles.values():
            out.update(tools().store('binds', t.get('opts') or {}))
            if t.get('bound'): out.add(t['bound'])
            sync = (t.get('opts') or {}).get('sync')
            if sync: out.add('nav' if sync is True else sync)
        return out

    def manifest(self, out):
        """What runs where: the page only ever gets pure code (reducers, selectors) and data (templates)."""
        tiles = {}
        for tid, inf in self.info.items():
            t = self.tiles.get(tid) or {}
            tiles[tid] = {'built': 'builder (alone, when its reads change)' if inf['builder'] else 'by the script',
                          'computed': 'page (bound to the state)' if t.get('bound') else 'server',
                          'reads': sorted(inf['reads']), 'tags': inf['tags']}
        def documented(kind, name):                                       # only parts that carry a .doc() say so
            d = (out.get('docs', {}).get(kind) or {}).get(name)
            return {'doc': d} if d else {}
        return {
            'script': {'runs': 'server', 'reads': out['reads']},
            'slices': {k: {'runs': 'page + server', 'kind': 'cursor' if v.get('cursor') else 'feed' if v.get('feed') else 'slice',
                           'reducers': sorted(v.get('reducers') or {}), 'persist': v.get('persist', True), 'scope': v.get('scope', 'bench'),
                           **documented('slice', k)}
                       for k, v in out['slices'].items()},
            'selectors': {x['name']: {'runs': 'page + server', **documented('selector', x['name'])} for x in out['selectors']},
            'effects': {x: {'runs': 'server'} for x in out['effects']},
            'producers': {x: {'runs': 'server (worker)'} for x in out['producers']},
            'keys': {k: {'runs': 'page (recorded templates)'} for k in out['keys']},
            'tiles': tiles,
        }

    def work(self, ids, budget=None, gen=None):
        """Build and work out these tiles, and the tiles that read them (s.tiles.X) when their values change.
        Returns the ids left pending: out of time, or cancelled."""
        deadline = None if budget is None else time.time() + budget
        todo, pending = list(ids), []
        while todo:
            tid = todo.pop(0)
            if tid in pending or tid not in self.info: continue
            if (deadline is not None and time.time() > deadline) or (gen is not None and self.gen != gen):
                pending.append(tid)
                continue
            old = self.tiles.get(tid)
            try:
                self.watching(gen)
                self.compute(tid)
            except Cancelled:
                pending.append(tid)
                continue
            finally:
                self.host.engine.check = None
            new = self.tiles[tid]
            if old is None or old.get('hash') != new.get('hash'):          # its readers are out of date
                for other, inf in self.info.items():
                    if other != tid and other not in todo and tools().store('touches', [f'tiles.{tid}'], sorted(inf['reads'])):
                        todo.append(other)
        for tid in pending:
            t = self.tiles.get(tid)
            self.tiles[tid] = {**(t or self.skeleton(tid)), 'status': 'stale' if t and t.get('status') != 'loading' else 'loading'}
        return pending

    def skeleton(self, tid):
        spec = self.info[tid]['spec'] or {}
        opts = spec.get('opts') or {}
        return {'id': tid, 'kind': spec.get('kind', 'auto') if spec.get('kind') != 'builder' else 'auto', 'title': opts.get('title') or tid,
                'opts': opts, 'value': None, 'evidence': None, 'error': None, 'hash': None, 'status': 'loading', 'ms': 0}

    def build(self, tid):
        """A builder tile, built again with the state as it is now: its spec and what it read."""
        inf = self.info[tid]
        check, self.host.engine.check = self.host.engine.check, None       # builders and s.tiles work aren't cancelled
        try:
            out = json.loads(self.host.js.eval('__ninq_build')(tid))
        finally:
            self.host.engine.check = check
        inf['reads'] = compact(out.get('reads') or [])
        if 'error' in out:
            inf['spec'] = {'kind': 'auto', 'opts': {}, 'error': out['error']}
        else:
            inf['spec'] = out['tile']

    def compute(self, tid):
        if tid in self.computing:
            cycle = self.computing[self.computing.index(tid):] + [tid]
            raise BinqError('These tiles read each other: ' + ' → '.join(cycle))
        self.computing.append(tid)
        try:
            inf = self.info[tid]
            if inf['builder']: self.build(tid)
            spec = inf['spec']
            if spec.get('error'):
                t = {**self.skeleton(tid), 'status': 'done', 'error': spec['error'], 'value': None}
                t['hash'] = hashlib.sha1(spec['error'].encode()).hexdigest()[:16]
            else:
                t = self.evaluate(tid, spec)
            inf['keys'] |= getattr(self.host, 'last_keys', set()) if 'plan' in spec else set()
            inf['tags'] = t.get('tags', [])
            t['builder'] = inf['builder']
            if inf['builder']: t['reads'] = sorted(inf['reads'])
            self.tiles[tid] = t
        finally:
            self.computing.pop()

    def value_now(self, tid):
        """s.tiles.X in a builder: X's value, worked out now if it isn't yet."""
        if tid not in self.info: raise BinqError(f"s.tiles.{tid}: there is no tile '{tid}'", 'Tiles: ' + ', '.join(self.info))
        t = self.tiles.get(tid)
        if t is None or t.get('status') in ('loading', 'stale') or tid in self.computing:
            check, self.host.engine.check = self.host.engine.check, None
            try:
                self.compute(tid)
            finally:
                self.host.engine.check = check
            t = self.tiles[tid]
        if t.get('error'): raise BinqError(f"s.tiles.{tid} has no value: {t['error'].splitlines()[0]}")
        return t.get('value')

    def refresh(self, state, changed, budget=None, gen=None):
        """Only builder tiles whose reads changed are built and worked out again (and the tiles that read them)."""
        with self.lock:
            self.set_state(state)
            dirty = [tid for tid, inf in self.info.items() if inf['builder'] and tools().store('touches', changed, sorted(inf['reads']))]
            before = {tid: (self.tiles.get(tid) or {}).get('hash') for tid in self.info}
            pending = self.work(dirty, budget, gen)
            touched = [tid for tid in self.info if before[tid] != (self.tiles.get(tid) or {}).get('hash') or tid in pending]
            if self.last is not None:
                self.last = {**self.last, 'tiles': self.tiles, 'state': state, 'pending': pending, 'gen': self.gen, 'binds': sorted(self.binds())}
                self.last['store'] = self.manifest(self.last)
            return {'tiles': {tid: self.tiles[tid] for tid in touched}, 'rebuilt': dirty, 'pending': pending}

    def can_refresh(self, source, state):
        """Is the live JS context still this script, with the values its own reads saw?"""
        if self.host is None or self.stale or self.context is None or self.last is None: return False
        if self.context['body'] != body(source): return False
        return all(tools().store('get', state, p) == v for p, v in self.context['values'].items())

    def finish(self, ids, gen, emit):
        """The worker: work out pending tiles under gen, sending each one when it is done."""
        with self.lock:
            if self.gen != gen or self.last is None: return
            for tid in ids:
                if self.gen != gen: return
                before = {t: (self.tiles.get(t) or {}).get('hash') for t in self.info}
                left = self.work([tid], None, gen)
                done = {t: self.tiles[t] for t in self.info if before[t] != (self.tiles.get(t) or {}).get('hash') and t not in left}
                if done: emit(done)
                if left: return
            if self.last is not None:
                self.last = {**self.last, 'tiles': self.tiles, 'pending': [t for t, x in self.tiles.items() if x.get('status') in ('loading', 'stale')]}

    def prefetch(self, state, changed, gen):
        """Warm the memo for a state the page may ask for next (a hovered call). Nothing of this run is kept."""
        with self.lock:
            if self.gen != gen or self.last is None: return
            live = dict(self.host.ui_state)
            saved = (dict(self.tiles), {k: dict(v, reads=set(v['reads']), keys=set(v['keys'])) for k, v in self.info.items()})
            try:
                self.set_state(state)
                dirty = [tid for tid, inf in self.info.items() if inf['builder'] and tools().store('touches', changed, sorted(inf['reads']))]
                self.work(dirty, None, gen)
            except BinqError:
                pass
            finally:
                self.tiles, self.info = saved
                self.set_state(live)

    def evaluate(self, tid, t):
        h = self.host
        opts = t.get('opts') or {}
        out = {'id': tid, 'kind': t['kind'], 'title': opts.get('title') or tid, 'opts': opts, 'value': None, 'evidence': None, 'error': None, 'status': 'done'}
        started = time.time()
        files = set()
        if t.get('context'):
            try: out['context'] = h.work_out({'plan': t['context']})
            except Exception: out['context'] = None
        try:
            if 'bound' in t:
                out['bound'] = t['bound']             # drawn by the page from the state
                if out['kind'] == 'auto': out['kind'] = 'table'
            elif t['kind'] == 'controls':
                out['value'] = [{**p, 'value': h.params.get(p['name'], p.get('value'))} for p in h.declared]
            elif t['kind'] == 'tray':
                items = []
                for plan in t.get('plans') or []:
                    try:
                        items.append({'value': h.work_out({'plan': plan})})
                        files.update(h.evidence[-1].files)
                    except BinqError as exc:
                        items.append({'error': str(exc)})
                out['value'] = items
            elif t['kind'] == 'gallery' and 'tiles' in t:          # tiles in miniature: each worked out on its own
                items = []
                for i, sub in enumerate(t['tiles']):
                    one = self.evaluate(f'{tid}[{i}]', sub)
                    files.update(one.get('paths') or [])
                    items.append({k: one.get(k) for k in ('title', 'kind', 'opts', 'value', 'error', 'evidence', 'context')})
                out['value'] = items
            elif 'value' in t:                         # worked out in the script already (ninq/fmt decodes there)
                out['value'] = t['value']
                files.update(t.get('files') or [])
                if t.get('issues') is not None:
                    out['evidence'] = {'basis': 'decoded', 'issues': t['issues'], 'files': sorted({Path(f).name for f in t.get('files') or []})}
            elif 'plan' in t:
                out['value'] = h.work_out({'plan': t['plan']})
                ev = h.evidence[-1] if h.evidence else None
                if ev is not None:
                    files.update(ev.files)
                    out['evidence'] = {'basis': ev.basis, 'assumes': dict(sorted(ev.assumptions.items())),
                                       'files': sorted({Path(f.split('#')[0]).name for f in ev.files}), 'unchecked': sorted(ev.unchecked)[:5],
                                       'volatile': ev.volatile}
        except BinqError as exc:
            out['error'] = str(exc)
        except Exception as exc:  # a tile failing must not take the bench down
            out['error'] = f'{type(exc).__name__}: {exc}'
        out['ms'] = round((time.time() - started) * 1000)
        if out['kind'] == 'auto': out['kind'] = auto_kind(out['value'])
        # tags: the files it read (a change to one invalidates it), and what the widget says it provides
        out['paths'] = sorted({f.split('#')[0] for f in files})
        out['tags'] = sorted({f'file:{Path(x).name}' for x in out['paths']} | set(opts.get('provides') or []))
        what = json.dumps([out['kind'], out['opts'], out['value'], out['error'], out.get('context'), out['evidence']], sort_keys=True, default=str)
        out['hash'] = hashlib.sha1(what.encode()).hexdigest()[:16]       # the page redraws a tile only when this changes
        return out

    def effect(self, source, state, action):
        """Run the effect the script declared for action.type: the actions it returns (with nodes worked out)."""
        with self.lock:
            problem, _ = self.execute(source, state, extra=f'return __ninq_effect({json.dumps(action)})')
            if problem: raise BinqError(f"The effect for {action.get('type')} failed: {problem}")
            out = self.host.eval_value
            return out if isinstance(out, list) else []

    def produce(self, source, state, feed):
        """Run a feed's producer (ui.producer) on this host; emit() dispatches into the feed as it goes."""
        with self.lock:
            problem, _ = self.execute(source, state, extra=f'return __ninq_produce({json.dumps(feed)})')
            return problem

    def eval(self, source, code, memory=None):
        state, _ = read_state(source)
        state = {**state, **(memory or {})}
        with self.lock:
            problem, took = self.execute(source, state, extra=code)
            h = self.host                         # (apply() inside the code may mark the runner stale; this host stays ours)
            if problem and h.eval_value is None and 'eval:' not in (problem or ''):
                # the workspace script failed before the code ran: run the code alone
                problem2, took = self.execute("import { ui } from 'ninq/ui'\n", {}, extra=code)
                h = self.host
                if problem2: return {'error': problem2, 'scriptProblem': problem, 'logs': list(h.logs)}
                return {'value': h.eval_value, 'logs': list(h.logs), 'note': 'The workspace script failed, so this ran without it: ' + problem,
                        'changed': h.changed, 'ms': round(took * 1000)}
            if problem: return {'error': problem, 'logs': list(h.logs), 'changed': h.changed}
            ev = h.evidence[-1] if h.evidence else None
            return {'value': h.eval_value, 'logs': list(h.logs), 'changed': h.changed, 'ms': round(took * 1000),
                    'evidence': {'basis': ev.basis, 'assumes': sorted(ev.assumptions)} if ev else None}

    def apply(self, source, tile_id, index=None, memory=None):
        """Apply a tray's changes. Returns (results, paths of the files the changes touched)."""
        state, _ = read_state(source)
        state = {**state, **(memory or {})}
        with self.lock:
            problem, _ = self.execute(source, state)
            if problem: raise BinqError(problem)
            t = (self.host.bench or {}).get('tiles', {}).get(tile_id)
            if not t or t['kind'] != 'tray': raise BinqError(f"'{tile_id}' is not a tray")
            plans = t.get('plans') or []
            if index is not None: plans = [plans[index]]
            h = self.host
            h.apply = True
            results, paths = [], set()
            try:
                for plan in plans:
                    try:
                        results.append({'value': h.work_out({'plan': plan})})
                        paths.update(f.split('#')[0] for f in h.evidence[-1].files)
                    except BinqError as exc: results.append({'error': str(exc)})
            finally:
                h.apply = False
            return results, paths

    def forget(self, paths=(), keys=()):
        """Drop what this host remembers about these files (and these memo entries): they will be read again."""
        h = self.host
        if h is None: return
        eng = h.engine
        paths, keys = set(map(str, paths)), set(keys)
        eng.memo = {k: v for k, v in eng.memo.items()
                    if k[0] not in keys and not any(f.split('#')[0] in paths for f in getattr(v[1], 'files', {}))}
        for p in list(eng.files):
            if str(p) in paths: del eng.files[p]

    def invalidate(self):
        self.stale = True                         # a clean host: the next run starts from nothing
        self.last = None


def compact(reads, most=8):
    """What a builder read, shortened: another tile's value counts as a whole (it changes as one), and many parts
    of one thing (rows of a list) are that thing."""
    out = set()
    for r in reads:
        parts = r.split('.')
        out.add('.'.join(parts[:2]) if parts[0] == 'tiles' else r)
    while True:
        by = {}
        for r in out:
            if '.' in r: by.setdefault(r.rsplit('.', 1)[0], []).append(r)
        big = {k: v for k, v in by.items() if len(v) > most}
        if not big: return out
        for k, v in big.items(): out = (out - set(v)) | {k}


def sample(value, depth=0):
    """Enough of a value to tell its shape: the first items of lists, the keys of objects."""
    if depth > 4: return None
    if isinstance(value, list): return [sample(x, depth + 1) for x in value[:50]]
    if isinstance(value, dict): return {k: sample(v, depth + 1) for k, v in list(value.items())[:200]}
    return value


def auto_kind(value):
    """The widget a value is shown with when the script says ui.auto() or gives a bare value (js/shapes.js decides)."""
    return tools().shapes('auto', sample(value))
