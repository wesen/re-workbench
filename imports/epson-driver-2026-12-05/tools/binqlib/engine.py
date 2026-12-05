"""Run a plan made by the JavaScript side."""
from __future__ import annotations

import hashlib
import itertools
import json
import random
import struct
from pathlib import Path

from . import VERSION, docs, epson
from .errors import BinqError, closest
from .explore import Explorer
from .flow import Flow, analyze, describe_call, short
from .macho import MachFile, name_matches, split_name
from .match import Matcher
from .prove import exhaustive_equal, np_eval, z3_equal
from .values import E, TRUE, const, leaf, make, mask, rewrite, signed, strip, text, walk

OPS = {}
BASES = ['stated', 'observed', 'tested', 'static', 'proved']


def op(name):
    def keep(fn):
        OPS[name] = fn
        return fn
    return keep


class Unknown:
    """Something that could not be worked out."""

    def __init__(self, why):
        self.why = why

    def json(self):
        return {'unknown': self.why}


class CV:
    """A value from compiled code, with what is needed to explain it."""

    def __init__(self, e, ctx):
        self.e, self.ctx = e, ctx

    def constant(self):
        e = strip(self.e) if not self.e.is_const else self.e
        if e.is_const: return e.value if e.w == 64 and self.e.w == 64 else e.value & mask(min(e.w, self.e.w))
        if e.op == 'phi':
            options = {CV(o, self.ctx).constant() for o in self.ctx.phi_options(e) if o is not e}
            if len(options) == 1 and not isinstance(next(iter(options)), Unknown): return next(iter(options))
        return Unknown(text(self.e, self.ctx))

    def string(self):
        c = self.constant()
        s = self.ctx.binary.string_at(c) if isinstance(c, int) else None
        return s if s is not None else Unknown(text(self.e, self.ctx))

    def text(self):
        return text(self.e, self.ctx)

    def json(self):
        c = self.constant()
        if isinstance(c, Unknown): return c.json()
        s = self.string() if self.e.w == 64 else None
        return s if isinstance(s, str) else c


class Fn:
    def __init__(self, binary, address):
        self.binary, self.address = binary, address

    @property
    def name(self): return self.binary.function_names.get(self.address, f'sub_{self.address:x}')

    @property
    def flow(self) -> Flow: return analyze(self.binary, self.address)

    def json(self): return {'name': self.name, 'address': hex(self.address)}


class Hit:
    """One match: an event and its holes."""

    def __init__(self, fn, event, holes, name=None):
        self.fn, self.event, self.holes, self.renamed = fn, event, holes, name

    @property
    def name(self):
        e = self.event
        if self.renamed: return self.renamed
        if e.kind != 'call': return e.kind
        return (e.name + (f' [{e.text}]' if e.text else '')) if e.name else describe_call(self.fn.flow, e)

    def prop(self, name):
        if name in self.holes: return CV(self.holes[name], self.fn.flow)
        if name == 'name': return self.name
        if name == 'short': return short(self.name)
        if name == 'address': return hex(self.event.addr)
        if name == 'offset': return self.event.addr - self.fn.address
        if name == 'function': return self.fn.name
        if name == 'slot' and self.event.kind == 'call': return (self.event.vcall() or (None, None))[1]
        if name == 'value' and self.event.value is not None: return CV(self.event.value, self.fn.flow)
        have = list(self.holes) + ['name', 'short', 'address', 'offset', 'function']
        raise BinqError(f"The match has no '{name}'", 'It has: ' + ', '.join(have))

    def json(self):
        return {'name': self.name, 'address': hex(self.event.addr), **{k: v for k, v in self.holes.items() and
                                                                         ((k, CV(h, self.fn.flow).json()) for k, h in self.holes.items())}}


class Cls:
    def __init__(self, binary, name): self.binary, self.name = binary, name


class VTable:
    def __init__(self, binary, name):
        self.binary, self.name = binary, name
        self.address = binary.symbol(f'vtable for {name}') + 16

    def slot(self, offset):
        at = self.address + offset
        if at in self.binary.pointer_imports: return self.binary.pointer_imports[at]
        target = self.binary.u64(at)
        name = self.binary.code_name(target)
        return name if name else Unknown(f'{target:#x} is not a known function')


class Data:
    def __init__(self, binary, address): self.binary, self.address = binary, address


class Summary:
    def __init__(self, fn, effect, inputs, assume, limits, strict=False):
        self.fn, self.effect, self.inputs, self.assume, self.limits, self.strict = fn, effect, inputs, assume, limits, strict

    def explore(self, known=None):
        x = Explorer(self.fn.binary, self.fn.address, self.effect, self.inputs, self.assume, known, self.limits).run()
        return x

    def outcome(self, x, kind, value):
        if kind == 'throws': return 'throws'
        if kind == 'cut': return Unknown(value)
        if kind == 'value':
            if value.op == 'ite': value = strip(value)
            if value.is_const:
                s = x.binary.string_at(value.value) if value.w == 64 else None
                if self.effect.get('float'): return struct.unpack('<d', value.value.to_bytes(8, 'little'))[0] if value.w == 64 else struct.unpack('<f', value.value.to_bytes(4, 'little'))[0]
                n = signed(value.value, value.w) if self.effect.get('signed') else value.value
                return s if s is not None else n
            return Unknown(text(value, x))
        return kind


class Formula:
    def __init__(self, bits, body):
        self.bits, self.body = bits, body


class Evidence:
    def __init__(self):
        self.files, self.assumptions, self.warnings, self.basis = {}, {}, [], 'static'
        self.unchecked = {}         # unchecked calls that the answer relies on -> text
        self.volatile = False       # might come out differently next time

    def merge(self, other):
        self.files.update(other.files)
        self.assumptions.update(other.assumptions)
        self.unchecked.update(other.unchecked)
        self.volatile |= other.volatile
        for w in other.warnings:
            if w not in self.warnings: self.warnings.append(w)
        self.lower(other.basis)

    def lower(self, basis):
        if BASES.index(basis) < BASES.index(self.basis): self.basis = basis


ASSUMPTIONS = {
    'A1': 'Calls keep the registers that the platform rules say they keep',
    'A2': 'A call writes only to stack variables whose address was given away',
    'A3': "A function's code lies between its symbol and the next function",
    'A4': 'Read-only data does not change while running',
    'A5': 'Paths after a thrown error are not followed',
    'A6': 'Functions known to never return never return',
    'A7': 'An input keeps its value while the function runs',
    'A8': 'The object really has the class whose method table was used',
    'A9': 'The same call with the same arguments gives the same answer in both functions',
    'A10': 'The values given with assume hold',
    'A11': 'A call does not write through a const pointer',
    'A12': 'A call given the address of a plain number writes only that number, and only during that call',
    'A13': 'An index stays inside its array',
    'A14': 'A call given the address of a variable changes only that variable; an address given to a call is the start of a variable',
}
CODE = ('A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A11', 'A12', 'A13', 'A14')


READS = ('bin.open', 'doc.open', 'doc.list', 'stream.read', 'oracle.color', 'oracle.engine')      # operations that read a file


class Cancelled(BaseException):
    """Newer work made this answer unneeded (a bench moved on). A BaseException, so tiles don't report it as an error."""


class Engine:
    def __init__(self, host):
        self.host = host          # permissions and live callbacks
        self.files, self.memo, self.stack = {}, {}, []
        self.hashes = {}
        self.strict = False         # turn answers that rely on unchecked calls into 'unknown'
        self.bound = {}
        self.check = None           # called before each node is worked out; may raise Cancelled

    # --- running -----------------------------------------------------------------------
    def run(self, plan):
        self.nodes = plan['nodes']
        self.keys = {}
        self.stack = [Evidence()]
        value = self.value(plan['root'])
        return self.json(value), self.stack[0]

    def key(self, i):
        """Identity of a node's plan. Nodes inside lambdas have no fixed identity."""
        if i not in self.keys:
            n = self.nodes[i]
            if n['op'] in ('bound', 'sym.input'):
                self.keys[i] = None
            else:
                parts = {k: self._key(v) for k, v in n['args'].items()}
                self.keys[i] = None if any(p is None for p in parts.values()) else hashlib.sha256(
                    json.dumps([n['op'], parts], sort_keys=True).encode()).hexdigest()
        return self.keys[i]

    def _key(self, a):
        k = a['k']
        if k == 'ref': return self.key(a['id'])
        if k == 'live': return None
        if k in ('arr', 'obj'):
            items = a['v'] if k == 'arr' else list(a['v'].values())
            inner = [self._key(x) for x in items]
            return None if any(i is None for i in inner) else [k, inner if k == 'arr' else dict(zip(a['v'], inner))]
        if k == 'lambda':
            return self._lambda_key(a)
        return [k, a.get('v')]

    def _lambda_key(self, a):
        """A lambda is closed if it uses only its own stand-in."""
        free = set()

        def walk_(x, table):
            k = x['k']
            if k == 'ref':
                n = self.nodes[x['id']]
                if n['op'] == 'bound':
                    if n['args']['id']['v'] != a['id']: free.add(x['id'])
                    return ['bound', 0 if n['args']['id']['v'] == a['id'] else n['args']['id']['v']]
                return [n['op'], {m: walk_(y, table) for m, y in n['args'].items()}]
            if k == 'arr': return [walk_(y, table) for y in x['v']]
            if k == 'obj': return {m: walk_(y, table) for m, y in x['v'].items()}
            if k == 'lambda': return ['lambda', walk_(x['body'], table)]
            if k == 'live':
                free.add('live')
                return ['live']
            return [k, x.get('v')]
        shape = walk_(a['body'], None)
        return None if free - self._own_inner(a) else ['lambda', shape]

    def _own_inner(self, a):
        """Stand-ins that belong to lambdas nested inside this one."""
        ids, out = set(), set()

        def collect(x):
            if x['k'] == 'lambda':
                ids.add(x['id'])
                collect(x['body'])
            elif x['k'] == 'ref':
                for y in self.nodes[x['id']]['args'].values(): collect(y)
            elif x['k'] == 'arr':
                for y in x['v']: collect(y)
            elif x['k'] == 'obj':
                for y in x['v'].values(): collect(y)
        collect(a['body'])
        for i, n in enumerate(self.nodes):
            if n['op'] == 'bound' and n['args']['id']['v'] in ids: out.add(i)
        return out

    def sources(self):
        """What the current plan reads from disk: {name in the plan: SHA-256}.

        A file that is already open counts as it was when it was opened.
        """
        out = {}
        for n in self.nodes:
            if n['op'] not in READS: continue
            if n['op'].startswith('oracle.'):
                path = Path(epson.FILES['NativeEngine'])
                out['oracle'] = self.sha_of(path) if path.is_file() else 'missing'
                continue
            a = n['args']['path']
            if a['k'] != 'lit': raise BinqError('This plan chooses a file while it runs, so it has no fingerprint')
            path = self.host.may_read(epson.resolve(a['v'], self.host.swaps))
            if n['op'] == 'doc.list':
                glob = n['args']['glob']
                if glob['k'] != 'lit': raise BinqError('This plan chooses a file while it runs, so it has no fingerprint')
                names = sorted(str(p.relative_to(path)) for p in path.glob(glob['v']) if p.is_file() and self.host.can_read(p))
                out[f"{a['v']}/{glob['v']}"] = hashlib.sha256(json.dumps(names).encode()).hexdigest()
                continue
            if not path.is_file(): raise BinqError(f'{path} does not exist')
            out[a['v']] = self.files[path].sha256 if path in self.files else self.sha_of(path)
        return out

    def sha_of(self, path):
        info = path.stat()
        key = (path, info.st_ino, info.st_size, info.st_mtime_ns)
        if key not in self.hashes: self.hashes[key] = hashlib.sha256(path.read_bytes()).hexdigest()
        return self.hashes[key]

    def fingerprint(self, plan):
        """A short code for a question and every file it reads, or None if it has none."""
        self.nodes, self.keys = plan['nodes'], {}
        key = self._key(plan['root'])
        if key is None: return None
        return hashlib.sha256(json.dumps([VERSION, key, sorted(self.sources().items()), self.strict]).encode()).hexdigest()

    def node(self, i):
        n = self.nodes[i]
        key = self.key(i)
        if self.check is not None: self.check()
        if key is not None and (key, self.strict) in self.memo:
            value, evidence = self.memo[key, self.strict]
            self.stack[-1].merge(evidence)
            return value
        if n['op'] == 'bound':
            return self.bound[n['args']['id']['v']]
        if n['op'] not in OPS:
            raise BinqError(f"The engine has no operation '{n['op']}'")
        self.stack.append(Evidence())
        try:
            value = OPS[n['op']](self, n['args'])
        finally:
            evidence = self.stack.pop()
        self.stack[-1].merge(evidence)
        if key is not None: self.memo[key, self.strict] = (value, evidence)
        return value

    def value(self, a):
        k = a['k']
        if k == 'ref': return self.node(a['id'])
        if k == 'lit':
            v = a['v']
            if isinstance(v, dict) and '$big' in v: return int(v['$big'])
            if isinstance(v, dict) and '$bytes' in v: return bytes.fromhex(v['$bytes'])
            return v
        if k == 'arr': return [self.value(x) for x in a['v']]
        if k == 'obj': return {m: self.value(x) for m, x in a['v'].items()}
        if k == 'pattern': return self.pattern(a['v'])
        return a

    def pattern(self, p):
        if isinstance(p, dict):
            if '$big' in p: return int(p['$big'])
            return {k: self.pattern(v) for k, v in p.items()}
        if isinstance(p, list): return [self.pattern(x) for x in p]
        return p

    def apply(self, fn, item):
        """Run a recorded or live lambda on one item."""
        if fn['k'] == 'live':
            self.stack[-1].lower('static')
            return self.host.call_live(fn['id'], self.json(item))
        old = self.bound.get(fn['id'])
        self.bound[fn['id']] = item
        try:
            return self.value(fn['body'])
        finally:
            if old is None: self.bound.pop(fn['id'], None)
            else: self.bound[fn['id']] = old

    # --- evidence ------------------------------------------------------------------------
    @property
    def evidence(self): return self.stack[-1]

    def uses(self, binary, *assumptions):
        f = binary.file
        self.evidence.files[f'{f.path}#{binary.arch}'] = {'path': str(f.path), 'arch': binary.arch, 'sha256': f.sha256}
        self.assume(*assumptions)

    def assume(self, *names):
        for n in names: self.evidence.assumptions[n] = ASSUMPTIONS[n]

    def rely(self, value, *used, strict=False):
        """An answer that relies on these unchecked calls. In strict mode it becomes unknown."""
        calls = sorted(set().union(*used), key=lambda c: (c[0], c[2]))
        if not calls: return value
        texts = list(dict.fromkeys(call_text(c) for c in calls))
        self.evidence.unchecked.update((t, t) for t in texts)
        if self.strict or strict:
            why = 'it relies on ' + (texts[0] if len(texts) == 1 else f'{len(texts)} calls that were not checked, such as {texts[0]}')
            return verdict('unknown', why=why, not_checked=texts) if is_verdict(value) else Unknown(why)
        return {**value, 'not_checked': texts} if is_verdict(value) else value

    def flow(self, fn):
        self.uses(fn.binary, *CODE)
        f = fn.flow
        for w in f.incomplete:
            if f'{short(fn.name)}: {w}' not in self.evidence.warnings: self.evidence.warnings.append(f'{short(fn.name)}: {w}')
        return f

    # --- output --------------------------------------------------------------------------------
    def json(self, v):
        if isinstance(v, (CV, Fn, Hit, Unknown)): return v.json()
        if isinstance(v, dict): return {str(k): self.json(x) for k, x in v.items()}
        if isinstance(v, (list, tuple)): return [self.json(x) for x in v]
        if isinstance(v, Data): return {'address': hex(v.address)}
        if isinstance(v, (docs.Doc, docs.Text)): return self.json(v.value())
        if isinstance(v, bytes): return v.hex()
        if v is None or isinstance(v, (bool, int, float, str)): return v
        if hasattr(v, 'isoformat'): return v.isoformat()
        if isinstance(v, E): return text(v)
        raise BinqError(f'A {type(v).__name__} has no printed form', 'Ask it for something, for example .info()')


def call_text(c):
    where, name, arg, assumption, why = c
    return f"the call to {short(name) if name else 'an unnamed function'} at {where:#x}, argument {arg} ({assumption}: {why})"


def verdict(answer, basis=None, **more):
    return {'answer': answer, **({'basis': basis} if basis else {}), **{k: v for k, v in more.items() if v is not None}}


def need_rows(value):
    if isinstance(value, Unknown): raise BinqError(f'Expected rows, but this is unknown: {value.why}')
    if not isinstance(value, list): raise BinqError(f'Expected rows, found {type(value).__name__}')
    return value


# --- program files ---------------------------------------------------------------------------
@op('bin.open')
def _(g, a):
    path = g.host.may_read(epson.resolve(g.value(a['path']), g.host.swaps))
    if path not in g.files:
        if not path.is_file(): raise BinqError(f'{path} does not exist')
        from .elf import open_program
        g.files[path] = open_program(path)
    return g.files[path]


def binary(g, a, key='of'):
    b = g.value(a[key])
    if isinstance(b, MachFile):
        if len(b.slices) != 1:
            raise BinqError('Choose a processor first:', ' or '.join(f".arch('{x}')" for x in b.slices))
        b = b.arch()
    return b


@op('bin.arch')
def _(g, a):
    b = g.value(a['of'])
    return b.arch(g.value(a['name'])) if isinstance(b, MachFile) else b


@op('bin.archs')
def _(g, a):
    b = g.value(a['of'])
    return list(b.slices if isinstance(b, MachFile) else b.file.slices)


@op('bin.info')
def _(g, a):
    b = binary(g, a)
    g.uses(b)
    return {'path': str(b.file.path), 'arch': b.arch, 'sha256': b.file.sha256, 'functions': len(b.functions)}


@op('bin.sha256')
def _(g, a):
    b = g.value(a['of'])
    return b.sha256 if isinstance(b, MachFile) else b.file.sha256


def get_fn(g, b, name):
    g.uses(b, 'A3')
    found = b.find_functions(name)
    if len(found) > 1 and len({b.function_names[f] for f in found}) == 1:
        g.evidence.warnings.append(f"{len(found)} copies of '{b.function_names[found[0]]}'; the largest was used")
        return Fn(b, max(found, key=lambda f: b.function_end(f) - f))
    return Fn(b, b.function(name))


@op('bin.fn')
def _(g, a): return get_fn(g, binary(g, a), g.value(a['name']))


@op('bin.fns')
def _(g, a):
    b = binary(g, a)
    g.uses(b, 'A3')
    return [Fn(b, f) for f in b.find_functions(g.value(a['glob']))]


@op('bin.cls')
def _(g, a): return Cls(binary(g, a), g.value(a['name']))


@op('bin.at')
def _(g, a):
    import bisect
    b, where = binary(g, a), g.value(a['address'])
    where = int(where, 0) if isinstance(where, str) else where
    i = bisect.bisect_right(b.functions, where) - 1
    if i < 0 or where >= b.text_end: raise BinqError(f'{where:#x} is not inside a function')
    g.uses(b, 'A3')
    return Fn(b, b.functions[i])


@op('bin.has')
def _(g, a):
    b, name = binary(g, a), g.value(a['name'])
    g.uses(b)
    return any(name_matches(name, n) or n == name for n in b.names.values())


def glob_rows(g, names, glob):
    import fnmatch
    glob = glob or '*'
    return sorted({n for n in names if fnmatch.fnmatchcase(n, glob) or name_matches(glob, n)})


@op('bin.symbols')
def _(g, a):
    b = binary(g, a)
    g.uses(b)
    return glob_rows(g, b.names.values(), g.value(a['glob']))


@op('bin.imports')
def _(g, a):
    b = binary(g, a)
    g.uses(b)
    return glob_rows(g, set(b.stubs.values()) | set(b.pointer_imports.values()), g.value(a['glob']))


@op('bin.exports')
def _(g, a):
    from .macho import demangle
    b = binary(g, a)
    g.uses(b)
    raw = [s.name for s in b.image.exported_symbols]
    names = [n[1:] if n.startswith('_') and not r.startswith('__Z') else n for r, n in zip(raw, demangle(raw))]
    return glob_rows(g, names, g.value(a['glob']))


@op('bin.strings')
def _(g, a):
    import fnmatch
    b, glob = binary(g, a), g.value(a['glob']) or '*'
    g.uses(b)
    return sorted({s for _, s in b.all_strings() if fnmatch.fnmatchcase(s, glob)})


@op('bin.data')
def _(g, a):
    b, where = binary(g, a), g.value(a['where'])
    g.uses(b, 'A4')
    return Data(b, b.symbol(where) if isinstance(where, str) and not where.startswith('0x') else int(where, 0) if isinstance(where, str) else where)


# --- classes -------------------------------------------------------------------------------------
@op('cls.fn')
def _(g, a):
    c = g.value(a['of'])
    return get_fn(g, c.binary, f"{c.name}::{g.value(a['name'])}")


@op('cls.fns')
def _(g, a):
    c = g.value(a['of'])
    g.uses(c.binary, 'A3')
    found = [Fn(c.binary, f) for f in c.binary.find_functions(f"{c.name}::{g.value(a['glob'])}")]
    if not found:
        near = closest(c.name, {split_name(n)[0].rpartition('::')[0] for n in c.binary.function_names.values()})
        raise BinqError(f"No method of '{c.name}' matches '{g.value(a['glob'])}'", 'Closest classes: ' + ', '.join(near) if near else None)
    return found


@op('cls.vtable')
def _(g, a):
    c = g.value(a['of'])
    g.uses(c.binary, 'A4')
    return VTable(c.binary, c.name)


@op('vtable.slot')
def _(g, a): return g.value(a['of']).slot(g.value(a['offset']))


@op('vtable.address')
def _(g, a): return hex(g.value(a['of']).address)


@op('vtable.entries')
def _(g, a):
    t = g.value(a['of'])
    return [{'slot': 8 * i, 'name': t.slot(8 * i)} for i in range(g.value(a['count']) or 0)]


# --- functions -------------------------------------------------------------------------------------
@op('fn.info')
def _(g, a):
    f = g.value(a['of'])
    flow = g.flow(f)
    return g.rely({'name': f.name, 'address': hex(f.address), 'size': flow.end - flow.start, 'blocks': len(flow.blocks), 'complete': not flow.incomplete}, flow.shape_used)


@op('fn.strings')
def _(g, a):
    flow = g.flow(g.value(a['of']))
    found = [e for e in flow.events if e.kind == 'string']
    return g.rely(list(dict.fromkeys(e.text for e in found)), flow.shape_used, *(e.used for e in found))


def hits(g, fn, pattern):
    flow = g.flow(fn)
    return [Hit(fn, ev, holes) for ev, holes in Matcher(flow).find(pattern, flow.events)]


def relied(flow, p):
    """The unchecked calls that the answer to 'what matches here?' relies on."""
    out = set(flow.shape_used)

    def visit(p):
        if p['e'] == 'seq': visit(p['a']), visit(p['b'])
        elif p['e'] == 'either': [visit(q) for q in p['of']]
        else:
            values = p.get('args', ())
            if p['e'] in ('call', 'vcall') and all(v['p'] == 'any' for v in values): return
            kind = {'store': 'store', 'ret': 'ret'}.get(p['e'], 'call')
            for e in flow.events:
                if e.kind == kind and not (p['e'] == 'call' and (e.name is None or not name_matches(p['name'], e.name))): out.update(e.used)
    visit(p)
    return out


@op('fn.calls')
def _(g, a):
    fn, p = g.value(a['of']), g.value(a['pattern'])
    if p: return g.rely(hits(g, fn, p), relied(fn.flow, p))
    flow = g.flow(fn)
    return g.rely([Hit(fn, e, {}) for e in flow.events if e.kind == 'call'], flow.shape_used)


@op('fn.find')
def _(g, a):
    fn, p = g.value(a['of']), g.value(a['pattern'])
    return g.rely(hits(g, fn, p), relied(fn.flow, p))


def pattern_names(p):
    return [p['name']] if p['e'] == 'call' else [n for q in p.get('of', []) for n in pattern_names(q)]


def hidden_calls(flow):
    """Calls whose target is not known by name."""
    return [e for e in flow.events if e.kind == 'call' and e.name is None]


@op('fn.never')
def _(g, a):
    fn, p = g.value(a['of']), g.value(a['pattern'])
    found = hits(g, fn, p)
    flow = fn.flow
    used = relied(flow, p)
    if found: return g.rely(verdict('no', 'static', example=found[0].json()), used)
    if flow.incomplete: return verdict('unknown', why=f'part of the function could not be followed: {flow.incomplete[0]}')
    if p['e'] in ('call', 'either') and (n := len(hidden_calls(flow))):
        return verdict('unknown', why=f"{n} call{'s go' if n > 1 else ' goes'} through pointers that could not be resolved")
    return g.rely(verdict('yes', 'static'), used)


@op('fn.neverNamed')
def _(g, a):
    fn, p = g.value(a['of']), g.value(a['pattern'])
    found = hits(g, fn, p)
    used = relied(fn.flow, p)
    if found: return g.rely(verdict('no', 'static', example=found[0].json()), used)
    if fn.flow.incomplete: return verdict('unknown', why=fn.flow.incomplete[0])
    return g.rely(verdict('yes', 'static', how='no visible name matches'), used)


@op('fn.always')
def _(g, a):
    fn, p = g.value(a['of']), g.value(a['pattern'])
    found = hits(g, fn, p)
    flow = fn.flow
    used = relied(flow, p)
    if not found: return g.rely(verdict('no', 'static', why='it never happens'), used)
    if flow.incomplete: return verdict('unknown', why=flow.incomplete[0])
    blocks = {h.event.block for h in found}
    seen, todo = set(), [flow.start] if flow.start not in blocks else []
    while todo:
        b = todo.pop()
        if b in seen: continue
        seen.add(b)
        todo += [t for t in flow.blocks[b].succs if t not in blocks]
    ends = [e for e in flow.events if (e.kind == 'ret' or e.tail) and e.block in seen]
    return g.rely(verdict('no', 'static', why=f'a path returns at {ends[0].addr:#x} without it') if ends else verdict('yes', 'static'), used)


@op('fn.branches')
def _(g, a):
    flow = g.flow(g.value(a['of']))
    found = [e for e in flow.events if e.kind == 'branch']
    return g.rely([{'address': hex(e.addr), 'condition': text(e.value, flow)} for e in found], flow.shape_used, *(e.used for e in found))


@op('fn.steps')
def _(g, a):
    fn = g.value(a['of'])
    flow = g.flow(fn)
    return [{'address': hex(i.address), 'offset': i.address - fn.address, 'text': f'{i.mnemonic} {i.op_str}'.strip()}
            for b in sorted(flow.blocks) for i in flow.blocks[b].insns]


@op('fn.summarize')
def _(g, a):
    fn = g.value(a['of'])
    g.uses(fn.binary, *CODE)
    assume = [(p, n) for p, n in g.value(a['assume'])]
    if assume: g.assume('A10')
    inputs = g.value(a['inputs'])
    return Summary(fn, g.value(a['effect']), inputs, assume, g.value(a['limits']), g.strict)


# --- matches ----------------------------------------------------------------------------------------
def guards(g, hit):
    flow = g.flow(hit.fn)
    used = set(flow.shape_used).union(*(flow.branches[b].used for b, _ in flow.guard_edges(hit.event.block) if b in flow.branches))
    return flow, flow.guard_conditions(hit.event.block), used


@op('match.guard')
def _(g, a):
    flow, found, used = guards(g, g.value(a['of']))
    return g.rely([text(c, flow) for c in found], used)


@op('rows.guard')
def _(g, a):
    out, all_used = [], set()
    for h in need_rows(g.value(a['of'])):
        flow, found, used = guards(g, h)
        out.append({'name': h.name, 'conditions': [text(c, flow) for c in found]})
        all_used |= used
    return g.rely(out, all_used)


@op('match.guardedBy')
def _(g, a):
    hit, p = g.value(a['of']), g.value(a['pattern'])
    flow, found, used = guards(g, hit)
    if flow.incomplete: return verdict('unknown', why=flow.incomplete[0])
    m = Matcher(flow)
    for c in found:
        if m.value(p, c, {}): return g.rely(verdict('yes', 'static'), used)
    return verdict('unknown', why='no single required condition matches', conditions=[text(c, flow) for c in found])


@op('match.arg')
def _(g, a):
    hit = g.value(a['of'])
    return g.rely(CV(hit.event.args[g.value(a['n'])], hit.fn.flow), hit.event.used)


@op('matches.resolve')
def _(g, a):
    table = g.value(a['vtable'])
    g.assume('A8')
    out = []
    for h in need_rows(g.value(a['of'])):
        v = h.event.vcall() if h.event.kind == 'call' else None
        name = None
        if v is not None and v[0].op == 'reg' and v[0].args[0] == 'arg0':
            found = table.slot(v[1])
            name = None if isinstance(found, Unknown) else found
        out.append(Hit(h.fn, h.event, h.holes, name))
    return out


@op('matches.after')
def _(g, a):
    out, used, p = [], set(), g.value(a['pattern'])
    for h in need_rows(g.value(a['of'])):
        before = hits(g, h.fn, p)
        used |= relied(h.fn.flow, p)
        if any(h.fn.flow.before(b.event, h.event) for b in before): out.append(h)
    return g.rely(out, used)


# --- summaries -----------------------------------------------------------------------------------------
def outcomes(g, s, known):
    x = s.explore(known)
    for name in known:
        if name not in s.inputs:
            raise BinqError(f"The summary has no input '{name}'", 'It has: ' + ', '.join(s.inputs))
    if x.later_inputs: g.assume('A7')
    out = []
    for facts, kind, value, path in x.outcomes:
        o = s.outcome(x, kind, value)
        o = o.json() if isinstance(o, Unknown) else o
        if o not in out: out.append(o)
    if x.cut: g.evidence.warnings.append(f'{short(s.fn.name)}: {x.cut[0]}')
    if x.timed_out: g.evidence.volatile = True
    result = out[0] if len(out) == 1 else {'either': out}
    return g.rely(result, x.used(), strict=s.strict), x


@op('summary.over')
def _(g, a):
    s, domain = g.value(a['of']), g.value(a['domain'])
    if not isinstance(domain, dict): raise BinqError('over() needs values for each input', 'For example: over({menu: [0, 1, 2]})')
    names = list(domain)
    out, used = [], set()
    for combo in itertools.product(*(domain[n] if isinstance(domain[n], list) else [domain[n]] for n in names)):
        known = dict(zip(names, combo))
        result, x = outcomes(g, s, known)
        used |= x.used_inputs
        out.append({**known, 'output': result})
    missing = [n for n in names if n not in used]
    if missing: used |= s.explore().depends_on()
    out = [{**r, 'output': r['output'].json()} if isinstance(r['output'], Unknown) else r for r in out]
    for n in missing:
        if n not in used:
            raise BinqError(f"The input '{n}' is never read", "Check its pattern. The function reads: " + '; '.join(leaves_read(s))[:300])
    return out


def leaves_read(s):
    x = s.explore()
    return sorted({text(e, x) for e in x.named if e.op in ('load', 'out', 'reg')})[:8]


@op('summary.output')
def _(g, a): return outcomes(g, g.value(a['of']), {})[0]


@op('summary.paths')
def _(g, a):
    s = g.value(a['of'])
    x = s.explore()
    if x.later_inputs: g.assume('A7')
    if x.cut: g.evidence.warnings.append(f'{short(s.fn.name)}: {x.cut[0]}')
    out = []
    for facts, kind, value, path in x.outcomes:
        o = s.outcome(x, kind, value)
        out.append({'when': [text(f, x) for f in facts], 'output': o.why if isinstance(o, Unknown) and kind == 'value' else o})
    if x.timed_out: g.evidence.volatile = True
    return g.rely(out, x.used(), strict=s.strict)


KINDS = {'value': 0, 'throws': 1, 'not written': 2, 'not reached': 3, 'reached': 4}


def as_expression(x, rename, w):
    """(tag, value) expressions for an exploration. Paths do not overlap."""
    fix = lambda e: rewrite(e, rename)
    tag, value = const(15, 8), const(0, w)
    for facts, kind, v, _ in x.outcomes:
        when = TRUE
        for f in facts: when = make('and', 1, when, fix(f))
        tag = make('ite', 8, when, const(KINDS[kind], 8), tag)
        if kind == 'value':
            value = make('ite', w, when, make('zext', w, fix(v)), value)
    return tag, value


def leaf_namer(x, order):
    """Give leftover leaves names that can be compared between functions."""
    def rename(e):
        if e.op in ('load', 'out', 'result', 'reg', 'unknown', 'stack0', 'import'):
            key = (e.op, e.w, text(e, x))
            same = order.setdefault(key, {})
            n = same.setdefault(e, len(same))
            return leaf('input', e.w, f'{text(e, x)}#{n}')
        return None
    return rename


def compare(g, xa, xb, wa, wb, bits=None):
    """Compare two (explorer, effect) sides or an explorer with a formula."""
    for x in (xa, xb):
        if x.timed_out: g.evidence.volatile = True
        if x.cut: return verdict('unknown', why=x.cut[0])
    w = max(wa, wb)
    ta, va = as_expression(xa, leaf_namer(xa, {}), w)
    tb, vb = as_expression(xb, leaf_namer(xb, {}), w)
    return decide(g, ta, va, tb, vb, bits or {})


def decide(g, ta, va, tb, vb, bits):
    used = {x for e in (ta, va, tb, vb) for x in walk(e) if x.op == 'input'}
    leftovers = [x for x in used if x.w != 64 or '#' in x.args[0]]
    if leftovers: g.assume('A9')
    if ta is tb and va is vb: return verdict('yes', 'static', how='same structure')
    goal = make('and', 1, make('eq', 1, ta, tb), make('or', 1, make('not', 1, make('eq', 1, ta, const(0, 8))), make('eq', 1, va, vb)))
    names = {x: bits[x.args[0]] for x in used if x.args[0] in bits}
    if names and len(names) == len(used):
        found = exhaustive_equal(goal, TRUE, names)
        if found:
            answer, example, n = found
            if answer == 'yes': return verdict('yes', 'proved', how=f'all {n} inputs')
            return verdict('no', 'proved', example=show(example, ta, va, tb, vb))
    extra = [make('ult', 1, x, const(1 << n)) for x, n in names.items() if n < 64]
    answer, more = z3_equal(goal, TRUE, extra)
    if answer == 'yes': return verdict('yes', 'proved', how='Z3 solver')
    if answer == 'unknown':
        g.evidence.volatile = True          # perhaps only for lack of time
        return verdict('unknown', why=more)
    if leftovers: return verdict('unknown', why='they may differ in values that are not inputs: ' + ', '.join(sorted(x.args[0].split('#')[0] for x in leftovers))[:200])
    return verdict('no', 'proved', example=show(more, ta, va, tb, vb))


def show(example, ta, va, tb, vb):
    back = {v: k for k, v in KINDS.items()}

    def at(e): 
        r = rewrite(e, lambda x: const(example.get(x, 0), x.w) if x.op == 'input' else None)
        return r.value if r.is_const else None
    side = lambda t, v: at(v) if at(t) == 0 else back.get(at(t), 'no path')
    return {'input': {x.args[0]: n for x, n in example.items()}, 'first': side(ta, va), 'second': side(tb, vb)}


def width(s):
    e = s.effect
    if e.get('deref'): return 64
    return 64


@op('summary.equals')
def _(g, a):
    s, other = g.value(a['of']), g.value(a['other'])
    x = s.explore()
    if x.later_inputs: g.assume('A7')
    if isinstance(other, Formula):
        if x.cut: return verdict('unknown', why=x.cut[0])
        if x.timed_out: g.evidence.volatile = True
        ta, va = as_expression(x, leaf_namer(x, {}), 64)
        return g.rely(decide(g, ta, va, const(0, 8), other.body, other.bits), x.used(), strict=s.strict)
    if not isinstance(other, Summary): raise BinqError('equals() needs another summary or a formula')
    y = other.explore()
    return g.rely(compare(g, x, y, 64, 64, {n: max(x.input_bits.get(n, 0), y.input_bits.get(n, 0)) for n in set(x.input_bits) | set(y.input_bits)}), x.used(), y.used(),
                  strict=s.strict or other.strict)


# --- formulas -----------------------------------------------------------------------------------------------
@op('sym.input')
def _(g, a): return leaf('input', 64, g.value(a['name']))


@op('sym.fn')
def _(g, a):
    body = g.value(a['body'])
    if not isinstance(body, E): body = const(int(body))
    return Formula(g.value(a['bits']), body)


def formula_at(f, env):
    r = rewrite(f.body, lambda e: const(env[e.args[0]]) if e.op == 'input' else None)
    return r.value


@op('formula.over')
def _(g, a):
    f, domain = g.value(a['of']), g.value(a['domain'])
    names = list(domain)
    return [{**dict(zip(names, c)), 'output': formula_at(f, dict(zip(names, c)))} for c in itertools.product(*(domain[n] for n in names))]


@op('formula.equals')
def _(g, a):
    f, other = g.value(a['of']), g.value(a['other'])
    if isinstance(other, Summary):
        x = other.explore()
        if x.cut: return verdict('unknown', why=x.cut[0])
        if x.timed_out: g.evidence.volatile = True
        tb, vb = as_expression(x, leaf_namer(x, {}), 64)
        return g.rely(decide(g, const(0, 8), f.body, tb, vb, f.bits), x.used(), strict=other.strict)
    if isinstance(other, Formula):
        return decide(g, const(0, 8), f.body, const(0, 8), other.body, {**f.bits, **other.bits})
    raise BinqError('equals() needs a summary or another formula')


@op('formula.against')
def _(g, a): return g.value(a['of']), g.value(a['oracle'])


@op('comparison.samples')
def _(g, a):
    f, o = g.value(a['of'])
    n, seeds = g.value(a['n']), g.value(a['seeds'])
    (name, bits), = f.bits.items()
    wrong, total, example = 0, 0, None
    g.evidence.lower('tested')
    for seed in seeds:
        sample = random.Random(seed).sample(range(1 << bits), n)
        answers = o.ask(sample)
        for c in sample:
            total += 1
            ours = formula_at(f, {name: c})
            if ours != answers[c]:
                wrong += 1
                example = example or {name: c, 'formula': ours, 'epson': answers[c]}
    return verdict('yes' if wrong == 0 else 'no', 'tested', tested=total, mismatches=wrong, example=example)


@op('oracle.color')
def _(g, a):
    g.host.need('oracle')
    g.evidence.lower('tested')
    return epson.Color(g.value(a['mode']), g.value(a['options']))


@op('oracle.engine')
def _(g, a):
    g.host.need('oracle')
    g.evidence.lower('observed')
    return epson.Engine(g.value(a['command']), g.value(a['options']))


@op('oracle.ask')
def _(g, a):
    o, x = g.value(a['of']), g.value(a['input'])
    if isinstance(o, epson.Engine): return o.ask()
    colors = x if isinstance(x, list) else [x]
    answers = o.ask(colors)
    return [{'rgb': c, 'output': answers[c]} for c in colors]


@op('oracle.samples')
def _(g, a):
    o = g.value(a['of'])
    sample = random.Random(g.value(a['seed']) or 1).sample(range(1 << 24), g.value(a['n']))
    answers = o.ask(sample)
    return [{'rgb': c, 'output': answers[c]} for c in sample]


@op('oracle.image')
def _(g, a): return g.value(a['of']).image(g.value(a['options']) or {})


# --- tables ------------------------------------------------------------------------------------------------------
SIZES = {'u8': 1, 'i8': 1, 'u16': 2, 'i16': 2, 'u32': 4, 'i32': 4, 'u64': 8, 'i64': 8, 'ptr': 8, 'cstr': 8, 'cfstr': 8, 'fn': 8}


def type_size(t):
    if t['t'] in ('pad', 'bytes'): return t['n']
    if t['t'] == 'struct': return sum(type_size(f) for _, f in t['fields'])
    if t['t'] == 'array': return t['n'] * type_size(t['of'])
    return SIZES[t['t']]


def read_type(b, at, t):
    k = t['t']
    if k == 'struct':
        out = {}
        for name, f in t['fields']:
            if f['t'] != 'pad': out[name] = read_type(b, at, f)
            at += type_size(f)
        return out
    if k == 'array': return [read_type(b, at + i * type_size(t['of']), t['of']) for i in range(t['n'])]
    if k == 'bytes': return b.read(at, t['n'])
    if k in ('ptr', 'cstr', 'cfstr', 'fn'):
        if at in b.pointer_imports: return b.pointer_imports[at]
        p = b.u64(at)
        if k == 'ptr': return p
        if p == 0: return None
        if k == 'fn': return b.code_name(p) or Unknown(f'{p:#x}')
        s = b.string_at(p)
        return s if s is not None else Unknown(f'{p:#x} is not text')
    n = int.from_bytes(b.read(at, SIZES[k]), 'little')
    return signed(n, SIZES[k] * 8) if k[0] == 'i' else n


@op('data.array')
def _(g, a):
    d, t = g.value(a['of']), g.value(a['type'])
    size, count, nbytes = type_size(t), g.value(a['count']), g.value(a['bytes'])
    if nbytes is not None:
        if nbytes % size: raise BinqError(f'{nbytes} bytes is not a whole number of {size}-byte rows')
        count = nbytes // size
    if count is not None: return [read_type(d.binary, d.address + i * size, t) for i in range(count)]
    if a['until']['k'] == 'lit': raise BinqError('array() needs {count}, {bytes} or {until}')
    out = []
    for i in range(100000):
        row = read_type(d.binary, d.address + i * size, t)
        if g.apply(a['until'], row): return out
        out.append(row)
    raise BinqError('array() did not find its end')


@op('data.read')
def _(g, a):
    d = g.value(a['of'])
    return read_type(d.binary, d.address, g.value(a['type']))


@op('data.address')
def _(g, a): return hex(g.value(a['of']).address)


@op('data.offset')
def _(g, a):
    d = g.value(a['of'])
    return Data(d.binary, d.address + g.value(a['n']))


# --- settings files -----------------------------------------------------------------------------------------------
@op('doc.open')
def _(g, a):
    path = g.host.may_read(epson.resolve(g.value(a['path']), g.host.swaps))
    if not path.is_file(): raise BinqError(f'{path} does not exist')
    d = docs.load(path, g.value(a['format']))
    g.evidence.files[str(path)] = {'path': str(path), 'sha256': d.sha}
    return d


@op('doc.list')
def _(g, a):
    path = g.host.may_read(epson.resolve(g.value(a['path']), g.host.swaps))
    return sorted(str(p.relative_to(path)) for p in path.glob(g.value(a['glob'])) if p.is_file() and g.host.can_read(p))


@op('doc.at')
def _(g, a): return g.value(a['of']).at([plain(k) for k in g.value(a['keys'])])


@op('doc.keys')
def _(g, a): return g.value(a['of']).keys()


@op('doc.rows')
def _(g, a): return g.value(a['of']).rows()


@op('doc.value')
def _(g, a): return g.value(a['of']).value(plain(g.value(a['name'])))


@op('doc.has')
def _(g, a): return g.value(a['of']).has(g.value(a['key']))


@op('doc.sha256')
def _(g, a): return g.value(a['of']).sha


@op('doc.same')
def _(g, a): return g.value(a['of']).sha == g.value(a['other']).sha


@op('ppd.choices')
def _(g, a): return g.value(a['of']).choices(g.value(a['option']))


@op('ppd.constraints')
def _(g, a): return g.value(a['of']).constraints()


@op('text.has')
def _(g, a): return g.value(a['of']).has(g.value(a['regex']))


@op('text.capture')
def _(g, a): return g.value(a['of']).capture(g.value(a['regex']))


@op('text.all')
def _(g, a): return g.value(a['of']).all(g.value(a['regex']))


@op('text.between')
def _(g, a): return g.value(a['of']).between(g.value(a['from']), g.value(a['to']))


# --- values ----------------------------------------------------------------------------------------------------------
def plain(v):
    """A code value as a number or text, when it is one."""
    if isinstance(v, CV):
        c = v.constant()
        if isinstance(c, Unknown): return c
        s = v.string() if v.e.w == 64 else None
        return s if isinstance(s, str) else c
    return v


def prop(g, of, name):
    if isinstance(of, Unknown): return of
    if isinstance(of, Hit): return of.prop(name)
    if isinstance(of, Fn):
        if name in ('name', 'address'): return of.json()[name]
        raise BinqError(f"A function has no column '{name}'")
    if isinstance(of, dict):
        if name in of: return of[name]
        near = closest(str(name), [str(k) for k in of])
        raise BinqError(f"There is no '{name}' here", ('Did you mean ' + ' or '.join(near) + '?') if near else 'It has: ' + ', '.join(map(str, of)))
    if isinstance(of, docs.Doc): return of.at([name]).content
    raise BinqError(f"'{name}' can't be read from {type(of).__name__}")


@op('value.prop')
def _(g, a): return prop(g, g.value(a['of']), g.value(a['name']))


@op('value.rows')
def _(g, a):
    v = g.value(a['of'])
    if isinstance(v, docs.Doc): return v.rows()
    return v if isinstance(v, list) else [{'key': k, 'value': x} for k, x in v.items()]


def unary(name):
    def keep(fn):
        @op('value.' + name)
        def run(g, a):
            of = g.value(a['of'])
            if isinstance(of, Unknown): return of
            return fn(of, *[plain(x) for x in g.value(a['args'])])
        return run
    return keep


@unary('constant')
def _(of): return of.constant() if isinstance(of, CV) else of


@unary('number')
def _(of):
    of = plain(of)
    return int(of, 0) if isinstance(of, str) else of


@unary('string')
def _(of): return of.string() if isinstance(of, CV) else str(of)


@unary('text')
def _(of): return of.text() if isinstance(of, CV) else of.json() if hasattr(of, 'json') else str(of)


@unary('toText')
def _(of): return str(plain(of)) if not isinstance(plain(of), bool) else str(plain(of)).lower()


@unary('hex')
def _(of):
    c = plain(of)
    return c if isinstance(c, Unknown) else hex(c)


def e_of(x):
    return x if isinstance(x, E) else const(int(x))


def binary_op(name, python, symbolic=None):
    @op('value.' + name)
    def run(g, a):
        x, y = plain(g.value(a['of'])), plain(g.value(a['args'])[0])
        if isinstance(x, E) or isinstance(y, E):
            if symbolic is None: raise BinqError(f"'{name}' can't be used in a formula")
            return symbolic(e_of(x), e_of(y))
        for z in (x, y):
            if isinstance(z, Unknown): return z
        try:
            return python(x, y)
        except (TypeError, ZeroDivisionError) as exc:
            raise BinqError(f"{json.dumps(g.json(x))[:60]}.{name}({json.dumps(g.json(y))[:60]}) can't be computed: {exc}")


M = lambda name: (lambda x, y: make(name, 64, x, y))
B = lambda c: make('zext', 64, c)
binary_op('eq', lambda x, y: x == y, lambda x, y: B(make('eq', 1, x, y)))
binary_op('ne', lambda x, y: x != y, lambda x, y: B(make('not', 1, make('eq', 1, x, y))))
binary_op('lt', lambda x, y: x < y, lambda x, y: B(make('ult', 1, x, y)))
binary_op('ge', lambda x, y: x >= y, lambda x, y: B(make('not', 1, make('ult', 1, x, y))))
binary_op('gt', lambda x, y: x > y, lambda x, y: B(make('ult', 1, y, x)))
binary_op('le', lambda x, y: x <= y, lambda x, y: B(make('not', 1, make('ult', 1, y, x))))
binary_op('add', lambda x, y: x + y, M('add'))
binary_op('sub', lambda x, y: x - y, M('sub'))
binary_op('mul', lambda x, y: x * y, M('mul'))
binary_op('div', lambda x, y: x // y, M('udiv'))
binary_op('mod', lambda x, y: x % y, lambda x, y: make('sub', 64, x, make('mul', 64, make('udiv', 64, x, y), y)))
binary_op('and', lambda x, y: (x and y) if isinstance(x, bool) else x & y, M('and'))
binary_op('or', lambda x, y: (x or y) if isinstance(x, bool) else x | y, M('or'))
binary_op('xor', lambda x, y: x ^ y, M('xor'))
binary_op('shl', lambda x, y: x << y, M('shl'))
binary_op('shr', lambda x, y: x >> y, M('lshr'))
binary_op('startsWith', lambda x, y: x.startswith(y))
binary_op('endsWith', lambda x, y: x.endswith(y))
binary_op('includes', lambda x, y: y in x)
binary_op('concat', lambda x, y: x + y)


@unary('not')
def _(of): return not plain(of)


@unary('size')
def _(of): return len(of)


@unary('at')
def _(of, k):
    try: return of[k]
    except (KeyError, IndexError): raise BinqError(f'There is no {k!r} here')


@unary('slice')
def _(of, *k): return plain(of)[slice(*k)]


@unary('keys')
def _(of): return list(of)


@unary('values')
def _(of): return list(of.values())


@unary('if')
def _(of, yes, no): return yes if plain(of) else no


@op('value.is')
def _(g, a):
    of = g.value(a['of'])
    return bool(Matcher(of.ctx).value(g.value(a['pattern']), of.e, {})) if isinstance(of, CV) else False


@op('value.hole')
def _(g, a):
    of = g.value(a['of'])
    found = Matcher(of.ctx).value(g.value(a['pattern']), of.e, {}) if isinstance(of, CV) else []
    return CV(found[0][g.value(a['hole'])], of.ctx) if found else Unknown('the pattern does not match')


# --- rows ------------------------------------------------------------------------------------------------------------
def get_key(g, key, row):
    if key is None or (isinstance(key, dict) and key.get('k') == 'lit' and key['v'] is None): return plain(row)
    fields = key['v']
    if 'name' in fields: return plain(prop(g, row, g.value(fields['name'])))
    return plain(g.apply(fields['fn'], row))


def canon(g, x): return json.dumps(g.json(x), sort_keys=True)


@op('rows.map')
def _(g, a): return [g.apply(a['fn'], r) for r in need_rows(g.value(a['of']))]


def truth(g, fn, row):
    v = plain(g.apply(fn, row))
    if isinstance(v, Unknown): raise BinqError(f'A condition could not be decided: {v.why}')
    return v


@op('rows.where')
def _(g, a): return [r for r in need_rows(g.value(a['of'])) if truth(g, a['fn'], r)]


@op('rows.any')
def _(g, a): return any(truth(g, a['fn'], r) for r in need_rows(g.value(a['of'])))


@op('rows.every')
def _(g, a): return all(truth(g, a['fn'], r) for r in need_rows(g.value(a['of'])))


@op('rows.flatMap')
def _(g, a): return [x for r in need_rows(g.value(a['of'])) for x in need_rows(g.apply(a['fn'], r))]


@op('rows.sort')
def _(g, a):
    rows = need_rows(g.value(a['of']))
    key = lambda r: (lambda k: (isinstance(k, str), k) if not isinstance(k, Unknown) else (True, k.why))(get_key(g, a['key'], r))
    return sorted(rows, key=key)


@op('rows.unique')
def _(g, a):
    out, seen = [], set()
    for r in need_rows(g.value(a['of'])):
        k = canon(g, r)
        if k not in seen:
            seen.add(k)
            out.append(r)
    return out


@op('rows.concat')
def _(g, a): return need_rows(g.value(a['of'])) + need_rows(g.value(a['other']))


@op('rows.limit')
def _(g, a): return need_rows(g.value(a['of']))[:g.value(a['n'])]


@op('rows.keyBy')
def _(g, a):
    out = {}
    for r in need_rows(g.value(a['of'])):
        k = get_key(g, a['key'], r)
        if isinstance(k, Unknown): raise BinqError(f'keyBy() found an unknown key: {k.why}')
        if k in out: raise BinqError(f"keyBy() found two rows for '{k}'")
        out[k] = r if a['value']['k'] == 'lit' else get_key(g, a['value'], r)
    return out


@op('rows.join')
def _(g, a):
    left, right = need_rows(g.value(a['of'])), need_rows(g.value(a['other']))
    lk, rk = g.value(a['left']), g.value(a['right'])
    if not lk: raise BinqError('join() needs {on: column}')
    table = {}
    for r in right: table.setdefault(plain(prop(g, r, rk)), []).append(r)
    cols = lambda r: r if isinstance(r, dict) else g.json(r)
    return [{**cols(l), **{k: v for k, v in cols(r).items() if k != rk}} for l in left for r in table.get(plain(prop(g, l, lk)), [])]


def exactly(g, rows, n, what):
    if len(rows) != n: raise BinqError(f"Expected {n} {what}, found {len(rows)}" + (': ' + json.dumps(g.json(rows[:5]))[:300] if rows else ''))


@op('rows.one')
def _(g, a):
    rows = need_rows(g.value(a['of']))
    exactly(g, rows, 1, 'row')
    return rows[0]


@op('rows.first')
def _(g, a):
    rows = need_rows(g.value(a['of']))
    if not rows: raise BinqError('Expected at least 1 row, found 0')
    return rows[0]


@op('rows.last')
def _(g, a):
    rows = need_rows(g.value(a['of']))
    if not rows: raise BinqError('Expected at least 1 row, found 0')
    return rows[-1]


@op('rows.at')
def _(g, a):
    rows, n = need_rows(g.value(a['of'])), g.value(a['n'])
    if not -len(rows) <= n < len(rows): raise BinqError(f'There is no row {n}; there are {len(rows)}')
    return rows[n]


@op('rows.count')
def _(g, a): return len(need_rows(g.value(a['of'])))


@op('rows.pick')
def _(g, a):
    name = g.value(a['name'])
    return [prop(g, r, name) for r in need_rows(g.value(a['of']))]


@op('rows.includes')
def _(g, a):
    x = canon(g, g.value(a['x']))
    return any(canon(g, r) == x for r in need_rows(g.value(a['of'])))


@op('rows.text')
def _(g, a): return g.value(a['sep']).join(str(plain(r)) for r in need_rows(g.value(a['of'])))


# --- checks and claims --------------------------------------------------------------------------------------------------
def differs(got, want, path=''):
    """The first difference between two JSON values, or None."""
    if isinstance(got, dict) and isinstance(want, dict):
        for k in want:
            if k not in got: return f"{path or 'the result'} has no '{k}'"
            if d := differs(got[k], want[k], f'{path}.{k}' if path else k): return d
        extra = [k for k in got if k not in want]
        return f"{path or 'the result'} also has '{extra[0]}'" if extra else None
    if isinstance(got, list) and isinstance(want, list):
        for i, (x, y) in enumerate(zip(got, want)):
            if d := differs(x, y, f'{path}[{i}]'): return d
        return f"{path or 'the result'} has {len(got)} rows, expected {len(want)}" if len(got) != len(want) else None
    if isinstance(got, bool) != isinstance(want, bool) or got != want:
        return f"{path or 'the result'} is {json.dumps(got)[:200]}, expected {json.dumps(want)[:200]}"
    return None


@op('strict')
def _(g, a):
    old, g.strict = g.strict, True
    try: value = g.value(a['of'])
    finally: g.strict = old
    if isinstance(value, (MachFile, Cls, VTable, Data, Formula, Fn)) or type(value).__name__ == 'Binary':
        raise BinqError('strict() comes after the question', "For example: fn.calls('f').strict()")
    return value


@op('expect')
def _(g, a):
    value = g.value(a['of'])
    d = differs(g.json(value), g.json(g.value(a['wanted'])))
    if d: raise BinqError('Not as expected: ' + d)
    return value


@op('facts')
def _(g, a): return g.value(a['of'])


@op('why')
def _(g, a):
    value = g.value(a['of'])
    e = g.evidence
    return {'value': value, 'basis': value['basis'] if isinstance(value, dict) and value.get('basis') in BASES else e.basis, 'files': list(e.files.values()),
            'assumptions': sorted(e.assumptions, key=lambda x: int(x[1:])), 'not_checked': list(e.unchecked), 'warnings': list(e.warnings)}


def is_verdict(v): return isinstance(v, dict) and v.get('answer') in ('yes', 'no', 'unknown')


@op('claim')
def _(g, a):
    steps, outs = a['steps']['v'], []
    for raw in steps:
        s = raw['v']
        name = g.value(s['name'])
        if 'basis' in s:
            outs.append({'step': name, 'answer': 'yes', 'basis': g.value(s['basis']), 'evidence': g.value(s['evidence'])})
            continue
        g.stack.append(Evidence())
        try:
            value = g.value(s['of'])
            js = g.json(value)
            checks = g.value(s['checks'])
            if is_verdict(value):
                want = g.json(g.value(s['expect'])) if checks else 'yes'
                answer = value['answer'] if want == 'yes' else 'unknown' if value['answer'] == 'unknown' else 'yes' if value['answer'] == want else 'no'
                out = {'step': name, 'answer': answer, **({'basis': value['basis']} if 'basis' in value else {})}
                for k in ('how', 'why', 'example', 'not_checked'):
                    if k in value: out[k] = g.json(value[k])
            elif has_unknown(js):
                out = {'step': name, 'answer': 'unknown', 'value': js}
            elif checks:
                d = differs(js, g.json(g.value(s['expect'])))
                out = {'step': name, 'answer': 'no' if d else 'yes', 'basis': g.evidence.basis, 'value': js, **({'why': d} if d else {})}
            elif isinstance(js, bool):
                out = {'step': name, 'answer': 'yes' if js else 'no', 'basis': g.evidence.basis}
            else:
                out = {'step': name, 'answer': 'yes', 'basis': g.evidence.basis, 'value': js, 'note': 'shown, not checked'}
            if g.evidence.unchecked and 'not_checked' not in out: out['not_checked'] = list(g.evidence.unchecked)
        except BinqError as exc:
            g.evidence.volatile = True
            out = {'step': name, 'answer': 'unknown', 'why': str(exc)}
        finally:
            evidence = g.stack.pop()
        g.evidence.merge(evidence)
        outs.append(out)
    answers = [s['answer'] for s in outs]
    answer = 'no' if 'no' in answers else 'unknown' if 'unknown' in answers or not outs else 'yes'
    bases = [s['basis'] for s in outs if 'basis' in s]
    return {'claim': g.value(a['name']), 'answer': answer, **({'strength': min(bases, key=BASES.index)} if bases and answer == 'yes' else {}),
            'steps': outs, 'missing': g.value(a['missing'])}


def has_unknown(v):
    if isinstance(v, dict): return 'unknown' in v or any(has_unknown(x) for x in v.values())
    return isinstance(v, list) and any(has_unknown(x) for x in v)


@op('suite')
def _(g, a):
    claims = g.value(a['claims'])
    return {'suite': g.value(a['name']), 'answers': {k: sum(c['answer'] == k for c in claims) for k in ('yes', 'no', 'unknown')}, 'claims': claims}


# --- print jobs ----------------------------------------------------------------------------------------------------------------
class Job:
    def __init__(self, data): self.data = data

    def commands(self):
        """ESC/P-R commands: one ESC, a class letter, a length, a four-letter name."""
        out, pos, data = [], 0, self.data
        while (at := data.find(b'\x1b', pos)) >= 0:
            head = data[at:at + 10]
            if len(head) == 10 and head[1:2].isalpha() and head[1:2].islower() and head[6:10].isalnum() and (size := int.from_bytes(head[2:6], 'little')) < 1 << 24 \
                    and at + 10 + size <= len(data):
                out.append({'name': f'{head[1:2].decode()}-{head[6:10].decode()}', 'offset': at, 'size': 10 + size})
                pos = at + 10 + size
            else:
                pos = at + 1
        return out

    def find(self, name):
        found = [c for c in self.commands() if c['name'] == name]
        if len(found) != 1: raise BinqError(f"Expected one '{name}' command, found {len(found)}")
        return found[0]

    def raster(self):
        return b''.join(self.data[c['offset']:c['offset'] + c['size']] for c in self.commands() if c['name'].startswith('d-'))


@op('stream.read')
def _(g, a):
    path = g.host.may_read(epson.resolve(g.value(a['path']), g.host.swaps))
    return Job(path.read_bytes())


@op('stream.commands')
def _(g, a): return g.value(a['of']).commands()


def bytes_of(g, a): return g.value(a)


@op('stream.insert')
def _(g, a):
    job, c = g.value(a['of']), None
    c = job.find(g.value(a['name']))
    at = c['offset'] + (c['size'] if g.value(a['where']) == 'after' else 0)
    out = Job(job.data[:at] + bytes_of(g, a['bytes']) + job.data[at:])
    out.original = getattr(job, 'original', job)
    return out


@op('stream.replace')
def _(g, a):
    job = g.value(a['of'])
    c = job.find(g.value(a['name']))
    out = Job(job.data[:c['offset']] + bytes_of(g, a['bytes']) + job.data[c['offset'] + c['size']:])
    out.original = getattr(job, 'original', job)
    return out


@op('stream.preserve')
def _(g, a):
    job, what = g.value(a['of']), g.value(a['what'])
    if what != 'raster': raise BinqError("preserve() knows only 'raster'")
    before = getattr(job, 'original', job)
    if before.raster() != job.raster(): raise BinqError('The picture bytes changed')
    return job


@op('stream.get')
def _(g, a):
    job = g.value(a['of'])
    c = job.find(g.value(a['name']))
    return job.data[c['offset']:c['offset'] + c['size']].hex()


@op('stream.sha256')
def _(g, a): return hashlib.sha256(g.value(a['of']).data).hexdigest()
