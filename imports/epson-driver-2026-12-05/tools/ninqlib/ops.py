"""ninq's operations, added to binq's engine.

Every operation receives (g, a): the engine and the node's arguments, as in
binqlib/engine.py. Importing this module registers them.
"""
from __future__ import annotations

from collections import deque

from binqlib import engine as E
from binqlib.engine import (BASES, CV, OPS, Fn, Hit, Unknown, binary, get_fn, hits, is_verdict, op, pattern_names, plain, relied,
                            verdict)
from binqlib.errors import BinqError
from binqlib.macho import MachFile, name_matches, split_name

from . import index as X
from . import layer as L
from . import listing

E.ASSUMPTIONS['B4'] = 'The annotations this answer used are true'


# --- opening binaries: names and types from the annotation layer ------------------------------------------
_arch = MachFile.arch


def _arch_with_layer(self, name=None):
    b = _arch(self, name)
    if 'layer-applied' not in b.notes:
        b.notes['layer-applied'] = True
        L.apply_to(b)
    return b


MachFile.arch = _arch_with_layer
from binqlib.elf import ElfFile  # noqa: E402
_elf_arch = ElfFile.arch


def _elf_arch_with_layer(self, name=None):
    b = _elf_arch(self, name)
    if 'layer-applied' not in b.notes:
        b.notes['layer-applied'] = True
        L.apply_to(b)
    return b


ElfFile.arch = _elf_arch_with_layer
_uses = E.Engine.uses


def _uses_with_layer(self, binary, *assumptions):
    _uses(self, binary, *assumptions)
    layer = binary.notes.get('layer')
    if layer is not None and layer.changes:
        who = ', '.join(layer.authors())
        self.evidence.assumptions['B4'] = f"{E.ASSUMPTIONS['B4']}: {len(layer.changes)} in {layer.path.name}, by {who}"


E.Engine.uses = _uses_with_layer


# --- a function the layer renamed can still be found by the file's own name -------------------------------------
from binqlib.macho import Binary as _Binary  # noqa: E402

_find_functions = _Binary.find_functions


def _find_functions_too(self, pattern):
    found = _find_functions(self, pattern)
    if found or not self.notes.get('renamed'): return found
    return sorted(a for a, (old, new, _) in self.notes['renamed'].items() if old and name_matches(pattern, old))


_Binary.find_functions = _find_functions_too


# --- more columns on functions and matches ------------------------------------------------------------------
_prop = E.prop


def _prop_more(g, of, name):
    if isinstance(of, Fn):
        if name == 'size': return of.binary.function_end(of.address) - of.address
        if name == 'short': return split_name(of.name)[0].split('::')[-1]
        if name == 'binary': return of.binary.file.path.name
        if name == 'class': return split_name(of.name)[0].rpartition('::')[0] or None
    if isinstance(of, Hit) and name in ('caller', 'fn'):
        return of.fn
    if isinstance(of, dict) and isinstance(of.get(name), int) and name in ('at', 'address') and not isinstance(of.get(name), bool):
        return hex(of[name])
    return _prop(g, of, name)


E.prop = _prop_more


# --- operators --------------------------------------------------------------------------------------------------
# Addresses are shown as hex text ('0x1383'); compared with a number, they count as the number.
def _addresses_as_numbers(name):
    original = E.OPS['value.' + name]
    is_address = lambda x: isinstance(x, str) and x.startswith('0x') and all(c in '0123456789abcdef' for c in x[2:].lower()) and len(x) > 2

    def run(g, a):
        x, y = plain(g.value(a['of'])), plain(g.value(a['args'])[0])
        if is_address(x) and isinstance(y, int) and not isinstance(y, bool) or is_address(y) and isinstance(x, int) and not isinstance(x, bool):
            x, y = (int(x, 16) if is_address(x) else x), (int(y, 16) if is_address(y) else y)
            return {'eq': x == y, 'ne': x != y, 'lt': x < y, 'le': x <= y, 'gt': x > y, 'ge': x >= y, 'sub': x - y}[name]
        return original(g, a)
    E.OPS['value.' + name] = run


for _name in ('eq', 'ne', 'lt', 'le', 'gt', 'ge', 'sub'):
    _addresses_as_numbers(_name)

def truthy(x):
    x = plain(x)
    if isinstance(x, Unknown): return x
    return bool(x) and x != '' and x is not None


@op('param')
def _(g, a): return g.value(a['value'])


@op('value.plus')
def _(g, a):
    x, y = plain(g.value(a['of'])), plain(g.value(a['args'])[0])
    for z in (x, y):
        if isinstance(z, Unknown): return z
    if isinstance(x, str) or isinstance(y, str):
        return js_text(x) + js_text(y)
    if isinstance(x, E.E) or isinstance(y, E.E):
        return OPS['value.add'](g, a)
    return x + y


def js_text(x):
    if isinstance(x, bool): return 'true' if x else 'false'
    if x is None: return 'null'
    return str(x)


@op('value.logic')
def _(g, a):
    how, x = g.value(a['op']), g.value(a['of'])
    t = truthy(x)
    if isinstance(t, Unknown): return t
    if how == '&&': return g.value(a['other']) if t else plain(x)
    if how == '||': return plain(x) if t else g.value(a['other'])
    return g.value(a['other']) if plain(x) is None else plain(x)


@op('value.choose')
def _(g, a):
    """t ? yes : no, where only the chosen side is worked out (it may be an action)."""
    t = truthy(g.value(a['of']))
    if isinstance(t, Unknown): return t
    return g.value(a['yes'] if t else a['no'])


# --- the whole binary ----------------------------------------------------------------------------------------------
def fn_of(g, a, key='of'):
    f = g.value(a[key])
    if isinstance(f, Fn): return f
    raise BinqError(f'Expected a function, found {type(f).__name__}')


def matching_targets(idx, name):
    """Index keys (readable names) that a pattern name matches."""
    return [t for t in idx.by_target if isinstance(t, str) and name_matches(name, t)]


@op('bin.calls')
def _(g, a):
    b = binary(g, a)
    g.uses(b, *E.CODE)
    p = g.value(a['pattern'])
    idx = X.build(b)
    names = pattern_names(p) if p['e'] in ('call', 'either') else []
    if names and '*' not in names:
        candidates = sorted({s.fn for n in names for t in matching_targets(idx, n) for s in idx.by_target[t]})
    else:
        candidates = list(b.functions)
        g.evidence.warnings.append('this pattern has no callee name, so every function was read')
    out, used = [], set()
    for start in candidates:
        fn = Fn(b, start)
        found = hits(g, fn, p)
        if found:
            out += found
            used |= relied(fn.flow, p)
    return g.rely(out, used)


@op('fn.callers')
def _(g, a):
    fn = fn_of(g, a)
    g.uses(fn.binary)
    idx = X.build(fn.binary)
    sites = idx.callers(name=fn.name, address=fn.address)
    return [{'fn': fn.binary.function_names.get(s.fn, f'sub_{s.fn:x}'), 'at': hex(s.at), 'kind': s.kind} for s in sites]


@op('fn.callees')
def _(g, a):
    fn = fn_of(g, a)
    g.uses(fn.binary)
    idx = X.build(fn.binary)
    return [{'name': s.name or (hex(s.target) if s.target is not None else 'through a pointer'), 'at': hex(s.at), 'kind': s.kind}
            for s in idx.callees(fn.address)]


@op('bin.refs')
def _(g, a):
    b = binary(g, a)
    g.uses(b)
    target = g.value(a['target'])
    idx = X.build(b)
    if 'address' in target:
        wanted = {int(target['address'])}
    elif 'symbol' in target:
        wanted = {b.symbol(target['symbol'])}
    else:
        wanted = {at for at, s in b.all_strings() if s == target['text']}
        if not wanted: raise BinqError(f"No string {target['text']!r} in {b.file.path.name}")
    out = []
    for address in sorted(wanted):
        for fn, at in idx.referrers(address):
            out.append({'fn': b.function_names.get(fn, f'sub_{fn:x}'), 'at': hex(at), 'to': hex(address), 'kind': 'code'})
    return out


def graph_of(g, a):
    """Edges of the call graph: a binary, or a project (see project.py)."""
    target = g.value(a['of'])
    from .project import Project
    if isinstance(target, Project):
        return target.graph(g)
    b = target if not isinstance(target, MachFile) else binary(g, a)
    g.uses(b)
    idx = X.build(b)
    nodes = {f: b.function_names.get(f, f'sub_{f:x}') for f in b.functions}
    by_name = {n: f for f, n in nodes.items()}
    edges = {}
    for f, sites in idx.calls.items():
        for s in sites:
            if s.target in nodes: edges.setdefault(f, []).append((s.target, s.at, 'direct'))
            elif s.name in by_name:          # a call through the PLT to a function this file defines (shared objects)
                edges.setdefault(f, []).append((by_name[s.name], s.at, 'direct'))
    return {('', f): n for f, n in nodes.items()}, {('', f): [(('', t), at, kind) for t, at, kind in es] for f, es in edges.items()}, {('', f): b for f in nodes}


def selects(g, sel, key, name, binary_):
    if sel is None: return True
    if 'name' in sel:
        want = sel['name']
        import re
        m = re.match(r'^([^:]+):(?!:)(.+)$', want)              # 'file:name' (but not 'Class::method')
        if m:
            bname, want = m.groups()
            if binary_.file.path.name != bname: return False
        return name_matches(want, name)
    found = g.apply(sel['fn'], Fn(binary_, key[1]))
    return truthy(found) is True


@op('graph.paths')
def _(g, a):
    nodes, edges, owner = graph_of(g, a)
    start, end = g.value(a['from']), g.value(a['to'])
    limit, depth = g.value(a['max']), g.value(a['depth'])
    sources = [k for k in nodes if selects(g, start, k, nodes[k], owner[k])]
    targets = {k for k in nodes if selects(g, end, k, nodes[k], owner[k])}
    label = lambda k: (f'{owner[k].file.path.name}:' if k[0] else '') + nodes[k]
    out = []
    # steps that aren't plain calls say how they were found: [import], [link] (a pointer from dlsym), [virtual]
    step = lambda k, kind: label(k) + (f' [{kind}]' if kind not in ('direct', None) else '')
    for s in sources:
        queue, seen = deque([(s, [(s, None)])]), {s}
        while queue and len(out) < limit:
            k, path = queue.popleft()
            if k in targets and len(path) > 1:
                out.append([step(x, kind) for x, kind in path])
                continue
            if len(path) > depth: continue
            for t, at, kind in edges.get(k, []):
                if t not in seen:
                    seen.add(t)
                    queue.append((t, path + [(t, kind)]))
        if len(out) >= limit: break
    return out


@op('graph.edges')
def _(g, a):
    nodes, edges, owner = graph_of(g, a)
    return [{'from': nodes[f], 'to': nodes[t], 'at': hex(at), 'kind': kind} for f, es in edges.items() for t, at, kind in es]


_never = OPS['fn.never']


@op('fn.never')
def _(g, a):
    through = g.value(a['through']) if 'through' in a else None
    if not through: return _never(g, a)
    if through is True: through = 'callees'
    if through != 'callees': raise BinqError(f"never(…, {{through: {through!r}}}) isn't known.", "Use {through: true} (or 'callees')")
    fn, p = fn_of(g, a), g.value(a['pattern'])
    b = fn.binary
    g.uses(b, *E.CODE)
    names = pattern_names(p)
    seen, todo, pointers, checked = {fn.address}, [fn.address], [], 0
    by_name = {n: f for f, n in b.function_names.items()}
    while todo:
        f = todo.pop()
        checked += 1
        flow = g.flow(Fn(b, f))                  # only code that can run (a patched 'ret' ends the function)
        for e in flow.events:
            if e.kind != 'call': continue
            target = e.target.value if e.target is not None and e.target.is_const else None
            label = e.name or ''
            if not e.name and target is None:
                pointers.append(e.addr)
                continue
            if any(name_matches(n, label) for n in names):
                where = b.function_names.get(f, f'sub_{f:x}')
                return verdict('no', 'static', why=f'{where} calls {label} at {e.addr:#x}', checked=f'{checked} functions')
            if target not in b.function_names and label in by_name: target = by_name[label]   # through the PLT, to this file
            if target in b.function_names and target not in seen:
                seen.add(target)
                todo.append(target)
    if pointers:
        shown = ', '.join(hex(x) for x in pointers[:4]) + ('…' if len(pointers) > 4 else '')
        what = 'a call through a pointer was' if len(pointers) == 1 else f'{len(pointers)} calls through pointers were'
        return verdict('unknown', why=f'{what} not followed: {shown}', checked=f'{checked} functions',
                       next='a project can follow pointers fetched by name (project(...).callgraph())')
    return verdict('yes', 'static', checked=f'{checked} functions')


# --- listings -------------------------------------------------------------------------------------------------------
def listing_of(g, fn, level):
    if level not in ('asm', 'llil', 'mlil', 'hlil'): raise BinqError(f"No IL level {level!r}", "Levels: 'asm', 'llil', 'mlil', 'hlil'")
    layer = fn.binary.notes.get('layer')
    if level == 'asm': return listing.asm(fn.binary, fn.address)
    from . import binja
    if binja.wanted():
        from .ops_evidence import static_base
        g.uses(fn.binary)
        g.evidence.assumptions['BN'] = "Binary Ninja's analysis of this function (its ILs) is right"
        return binja.listing(fn.binary.file.path, fn.address, level, static_base(fn.binary))
    flow = g.flow(fn)
    if level == 'llil': return listing.llil(flow, layer)
    if level == 'mlil': return listing.mlil(flow, layer)
    return listing.hlil(flow, layer)


@op('fn.il')
def _(g, a):
    return listing_of(g, fn_of(g, a), g.value(a['level']))


@op('match.il')
def _(g, a):
    hit = g.value(a['of'])
    if not isinstance(hit, Hit): raise BinqError('il() on a match needs one match', 'Use .one() or .first() first')
    rows = listing_of(g, hit.fn, g.value(a['level']))
    here = [r for r in rows if r['address'] == hex(hit.event.addr)]
    return here or [r for r in rows if int(r['address'], 16) <= hit.event.addr][-1:]


# --- annotations --------------------------------------------------------------------------------------------------------
def targets_of(g, target):
    """[(binary, function address, address, value text)] for what an annotation is about."""
    out = []
    items = target if isinstance(target, list) else [target]
    for x in items:
        if isinstance(x, MachFile): x = x.arch()          # one processor version, or binq says to choose
        if isinstance(x, Hit):
            out.append((x.fn.binary, x.fn.address, x.event.addr, None))
        elif isinstance(x, Fn):
            out.append((x.binary, x.address, None, None))
        elif isinstance(x, CV):
            flow = x.ctx
            out.append((flow.binary, flow.start, None, E.text(x.e, flow)))
        elif hasattr(x, 'functions') and hasattr(x, 'file'):
            out.append((x, None, None, None))
        else:
            raise BinqError(f"A {type(x).__name__} can't be annotated", 'Annotate a function, a match, or a value from one')
    return out


def change_records(g, a):
    kind = g.value(a['kind'])
    target = g.value(a['target'])
    meta = g.value(a['meta']) or {}
    data = {k: g.json(g.value(v)) for k, v in a.items() if k not in ('kind', 'target', 'meta')}
    out = []
    for b, fn, at, expr in targets_of(g, target):
        c = {'kind': kind, 'fn': fn, 'at': at, **({'expr': expr} if expr else {}), **data,
             'by': meta.get('by') or g.host.actor.get('id'), **{k: meta[k] for k in ('why', 'confidence', 'basis') if k in meta}}
        if kind == 'types':
            from .ctypes_c import TYPES
            TYPES.declare(c['c'])          # usable in this run, written or not
        out.append((b, c))
    return out


def describe(b, c):
    where = c.get('at') if c.get('at') is not None else c.get('fn')
    return {'change': c['kind'], 'binary': b.file.path.name, **({'at': hex(where)} if isinstance(where, int) else {}),
            **{k: c[k] for k in ('name', 'text', 'type', 'color', 'expr', 'by', 'why', 'confidence', 'basis') if c.get(k) is not None},
            **({'rows': len(c['rows'])} if isinstance(c.get('rows'), list) else {})}


@op('annotate')
def _(g, a):
    g.evidence.volatile = True
    records = change_records(g, a)
    if g.host.plan_only: return [describe(b, c) for b, c in records]
    if getattr(g.host, 'capture', None) is not None:          # inside edit(): the session decides
        g.host.capture += records
        return [{**describe(b, c), 'status': 'proposed'} for b, c in records]
    if not g.host.apply:
        g.host.actions.append(('would add', len(records)))
        return [{**describe(b, c), 'status': 'proposed'} for b, c in records]
    g.host.need('write-db')
    done = []
    by_layer = {}
    for b, c in records: by_layer.setdefault(g.host.layers.of(b), []).append((b, c))
    for layer, items in by_layer.items():
        step = layer.add([c for _, c in items], str(g.host.script.name if g.host.script else 'script'), step=g.host.steps.get(layer.path))
        g.host.steps[layer.path] = step
        done += [{**describe(b, c), 'status': 'written', 'step': step} for b, c in items]
    g.host.actions.append(('written', len(done)))
    return done


@op('layer.list')
def _(g, a):
    b = binary(g, a)
    layer = g.host.layers.of(b)
    return [{k: (hex(v) if k in ('fn', 'at') and isinstance(v, int) else v) for k, v in c.items() if v is not None} for c in layer.changes]


# --- gates and explanations ------------------------------------------------------------------------------------------------
def standing(g, value):
    """(answer, basis, missing) for anything that can be asked yes or no."""
    v = value
    if isinstance(v, dict) and 'claim' in v and 'answer' in v:
        return v['answer'], v.get('strength'), v.get('missing') or []
    if is_verdict(v):
        return v['answer'], v.get('basis'), []
    if isinstance(v, dict) and 'value' in v and is_verdict(v['value']):        # .why()
        return v['value']['answer'], v['value'].get('basis') or v.get('basis'), []
    p = plain(v)
    if isinstance(p, Unknown): return 'unknown', None, []
    if isinstance(p, bool): return ('yes' if p else 'no'), g.evidence.basis, []
    raise BinqError('requires() needs a yes/no answer, a verdict or a claim.', f'This is {type(p).__name__}: {str(p)[:60]}')


def gate_check(g, answer_arg, at_least, missing):
    g.stack.append(E.Evidence())
    try:
        value = g.value(answer_arg)
        answer, basis, gaps = standing(g, g.json(value) if not isinstance(value, (CV, bool)) else value)
    finally:
        inner = g.stack.pop()
        g.evidence.merge(inner)
    if answer != 'yes': return f'requires: the answer is {answer}'
    if at_least and (basis is None or BASES.index(basis) < BASES.index(at_least)): return f'requires: the basis is {basis}, not at least {at_least}'
    if missing == 'none' and gaps: return f"requires: {len(gaps)} missing step{'s' if len(gaps) > 1 else ''}: {gaps[0]}"
    return None


@op('requires')
def _(g, a):
    why = gate_check(g, a['answer'], g.value(a['atLeast']), g.value(a['missing']))
    if why:
        g.evidence.volatile = True
        g.host.actions.append(('blocked', 1))
        return {**about_action(g, a['of']), 'status': 'blocked', 'why': why}
    return g.value(a['of'])


def about_action(g, arg):
    """Name and path of the action a gate holds back, without working it out."""
    if arg.get('k') != 'ref': return {}
    n = g.nodes[arg['id']]
    args = n['args']
    lit = lambda k: args[k]['v'] if k in args and args[k]['k'] == 'lit' else None
    if n['op'] == 'emit': return {'action': f"emit.{lit('format')}", 'path': lit('path')}
    if n['op'] in ('patch', 'install'): return {'action': n['op'], **({'path': lit('path')} if lit('path') else {})}
    if n['op'] == 'annotate': return {'action': lit('kind')}
    return {'action': n['op']}


@op('explain')
def _(g, a):
    """How a question was answered: the operations that ran, and what the index or the analysis did."""
    before = len(g.evidence.warnings)
    value = g.value(a['of'])
    lines = []
    for n in g.nodes:
        if n['op'] in ('bin.calls', 'fn.find', 'fn.calls', 'bin.fns', 'cls.fns', 'fn.callers', 'bin.refs'):
            lines.append(n['op'])
    return {'value': value, 'operations': lines, 'warnings': g.evidence.warnings[before:]}


# the rest lives in their own modules
from . import ops_actions, ops_evidence, ops_types, ops_ui  # noqa: E402,F401
