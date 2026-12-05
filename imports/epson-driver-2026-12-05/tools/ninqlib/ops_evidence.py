"""Evidence from runs (crash reports), where values come from, comparisons and projects."""
from __future__ import annotations

import difflib
import hashlib
import json
from pathlib import Path

from binqlib import engine as E
from binqlib import epson
from binqlib.engine import CV, Fn, Hit, Unknown, binary, hits, op, verdict
from binqlib.errors import BinqError
from binqlib.flow import short
from binqlib.macho import MachFile, split_name
from binqlib.values import strip, text, walk

from . import index as X
from . import listing
from .index import disassembler
from .project import Project, member_offset, open_project


# --- crash reports (.ips, as macOS writes them; `ninq crash` writes the same shape on Linux) ----------------------
class Crash:
    def __init__(self, path):
        self.path = Path(path)
        with open(path) as f:
            first = f.readline()
            self.header = json.loads(first)
            rest = f.read().strip()
        self.body = json.loads(rest) if rest else self.header
        self.bound = {}           # image index -> binary

    @property
    def images(self): return self.body.get('usedImages', [])

    def thread(self, which):
        threads = self.body.get('threads', [])
        if which == 'crashed':
            i = self.body.get('faultingThread')
            if i is None: i = next((n for n, t in enumerate(threads) if t.get('triggered')), 0)
            return Thread(self, i, threads[i])
        if isinstance(which, int): return Thread(self, which, threads[which])
        raise BinqError(f"thread({which!r}): use 'crashed' or a number")


class Thread:
    def __init__(self, crash, number, data):
        self.crash, self.number, self.data = crash, number, data

    def frames(self):
        return [Frame(self, n, f) for n, f in enumerate(self.data.get('frames', []))]


class Frame:
    def __init__(self, thread, index, data):
        self.thread, self.index, self.data = thread, index, data
        crash = thread.crash
        self.image = crash.images[data['imageIndex']] if data.get('imageIndex') is not None and data['imageIndex'] < len(crash.images) else {}
        self.binary = crash.bound.get(data.get('imageIndex'))
        self.reported = None
        self.call = None
        self.fn = None
        if self.binary is not None:
            self.reported = static_base(self.binary) + data['imageOffset']
            self.call = self.reported if index == 0 else call_before(self.binary, self.reported)
            start = X.containing(self.binary, self.call)
            self.fn = Fn(self.binary, start) if start is not None else None

    def insn(self):
        if self.binary is None: return None
        md = disassembler(self.binary.arch)
        i = next(md.disasm(self.binary.read(self.call, 16), self.call), None)
        return f'{i.mnemonic} {i.op_str}'.strip() if i else None

    def json(self):
        out = {'n': self.index, 'image': self.image.get('name', '?')}
        if self.binary is None:
            out['fn'] = self.data.get('symbol')
            return out
        out['fn'] = self.fn.name if self.fn else None
        out['call'] = hex(self.call)
        if self.index: out['returnAddress'] = hex(self.reported)
        out['insn'] = self.insn()
        return out

    def prop(self, name):
        if name in ('index', 'n'): return self.index
        if name == 'image': return self.image.get('name', '?')
        if name == 'fn': return self.fn.name if self.fn else self.data.get('symbol')
        if name == 'function': return self.fn
        if name == 'call': return hex(self.call) if self.call is not None else None
        if name == 'pc': return hex(self.call) if self.call is not None else None
        if name == 'returnAddress': return hex(self.reported) if self.reported is not None and self.index else None
        if name == 'insn': return self.insn()
        if name == 'inPackage': return self.binary is not None
        if name == 'hlil':
            if self.fn is None: return None
            rows = listing.hlil(self.fn.flow, self.binary.notes.get('layer'))
            return next((r['text'].strip() for r in rows if r['address'] == hex(self.call)), None)
        raise BinqError(f"A frame has no '{name}'", 'It has: n, image, fn, function, call, returnAddress, insn, hlil, inPackage')


def static_base(b):
    """Where the file's first byte is mapped before the program is moved: __TEXT for Mach-O, the first LOAD segment for ELF."""
    if getattr(b, 'format', None) == 'elf':
        return min((s.virtual_address - s.file_offset for s in b.image.segments if str(s.type).endswith('LOAD')), default=0)
    return next(s.virtual_address for s in b.image.segments if s.file_offset == 0 and s.file_size)


def call_before(b, ret):
    """The call instruction whose return address is `ret`."""
    if b.arch == 'arm64': return ret - 4
    md = disassembler(b.arch)
    start = X.containing(b, ret - 1)
    if start is None: return ret - 1
    at = start
    for i in md.disasm(b.read(start, ret - start), start):
        if i.address + i.size == ret: return i.address
        at = i.address + i.size
    return ret - 1


def uuid_of(b):
    try:
        if getattr(b, 'format', None) == 'elf':
            for note in b.image.notes:
                if str(note.type).endswith('BUILD_ID'): return bytes(note.description).hex()
            return None
        if b.image.has_uuid: return ''.join(f'{x:02x}' for x in b.image.uuid.uuid)
    except Exception:
        return None
    return None


@op('crash.open')
def _(g, a):
    path = g.host.may_read(epson.resolve(g.value(a['path']), g.host.swaps))
    if not Path(path).is_file(): raise BinqError(f'{path} does not exist')
    g.evidence.lower('observed')
    return Crash(path)


@op('crash.bind')
def _(g, a):
    crash = g.value(a['of'])
    target = g.value(a['target'])
    bins = target.binaries() if isinstance(target, Project) else None
    if bins is None:
        files = target if isinstance(target, list) else [target]
        bins = []
        for t in files:
            if isinstance(t, MachFile):
                for i, img in enumerate(crash.images):
                    if img.get('name') == t.path.name and img.get('arch') in t.slices: bins.append((t.path.name, t.arch(img['arch'])))
            else:
                bins.append((t.file.path.name, t))
    crash.bound = {}
    for i, img in enumerate(crash.images):
        for label, b in [(lb, b) for lb, b in bins]:
            if img.get('name') != b.file.path.name: continue
            want, have = (img.get('uuid') or '').replace('-', '').lower(), uuid_of(b)
            if want and have and want != have:
                raise BinqError(f"The report's {img.get('name')} is another build (UUID {img.get('uuid')}, this file has {have})")
            if img.get('arch') and img['arch'] != b.arch:
                raise BinqError(f"The report ran {img.get('name')} as {img['arch']}, but this binary is {b.arch}", f".arch('{img['arch']}')")
            if img.get('sha256') and img['sha256'] != b.file.sha256:
                raise BinqError(f"The report's {img.get('name')} is another build (by SHA-256)")
            crash.bound[i] = b
            g.uses(b)
    if not crash.bound: raise BinqError('No image in the report matches these binaries', 'The report has: ' + ', '.join(i.get('name', '?') for i in crash.images))
    g.evidence.lower('observed')
    return crash


@op('crash.exception')
def _(g, a):
    crash = g.value(a['of'])
    g.evidence.lower('observed')
    exc = crash.body.get('exception', {})
    return {k: exc[k] for k in ('type', 'signal', 'subtype', 'codes', 'address') if k in exc}


@op('crash.thread')
def _(g, a):
    return g.value(a['of']).thread(g.value(a['which']))


@op('thread.frames')
def _(g, a):
    g.evidence.lower('observed')
    return g.value(a['of']).frames()


@op('thread.frame')
def _(g, a):
    frames = g.value(a['of']).frames()
    n = g.value(a['n'])
    if not 0 <= n < len(frames): raise BinqError(f'The thread has {len(frames)} frames')
    return frames[n]


@op('thread.regs')
def _(g, a):
    g.evidence.lower('observed')
    state = g.value(a['of']).data.get('threadState', {})
    out = {}
    if 'x' in state:
        out.update({f'x{i}': r.get('value', 0) for i, r in enumerate(state['x'])})
    for k, v in state.items():
        if k != 'x' and isinstance(v, dict) and 'value' in v: out[k] = v['value']
    return out


def frame_hit(g, frame, p=None):
    if frame.fn is None: raise BinqError(f'Frame {frame.index} is not in a binary that ninq has')
    found = [h for h in (hits(g, frame.fn, p) if p else [Hit(frame.fn, e, {}) for e in frame.fn.flow.events if e.kind == 'call'])
             if h.event.addr == frame.call]
    if not found: raise BinqError(f'Frame {frame.index}: nothing at {frame.call:#x} matches')
    return found[0]


@op('frame.match')
def _(g, a):
    return frame_hit(g, g.value(a['of']), g.value(a['pattern']))


@op('frame.arg')
def _(g, a):
    hit = frame_hit(g, g.value(a['of']))
    n = g.value(a['n'])
    return CV(hit.event.args[n], hit.fn.flow)


_prop = E.prop


def _prop_frames(g, of, name):
    if isinstance(of, Frame): return of.prop(name)
    if isinstance(of, Hit) and name == 'target': return target_of(g, of)
    return _prop(g, of, name)


E.prop = _prop_frames
_json = E.Engine.json


def _json_more(self, v):
    if isinstance(v, (Frame, Crash, Thread, Project)):
        if isinstance(v, Frame): return v.json()
        if isinstance(v, Project): return [{'name': label, 'path': str(b.file.path), 'arch': b.arch} for label, b in v.binaries()]
        return {'report': str(v.path) if isinstance(v, Crash) else v.number}
    return _json(self, v)


E.Engine.json = _json_more


# --- where a value comes from ------------------------------------------------------------------------------------
def class_of(name):
    return split_name(name)[0].rpartition('::')[0]


def holders(cls):
    """(struct, member offset) for each declared struct with a member that points to a `cls`."""
    import re
    from .ctypes_c import TYPES
    want = re.compile(rf'(?:struct\s+)?{re.escape(cls.split("::")[-1])}\s*\*$')
    out = []
    for name in list(TYPES.structs):
        try: layout = TYPES.layout(name)
        except BinqError: continue
        out += [(name, m.offset) for m in layout.members if m.kind == 'ptr' and want.search(m.type)]
    return out


def through(e):
    """(k, n) for an address 'load(arg0 + k) + n': member n of the object that member k points to."""
    e = strip(e)
    base, n = e, 0
    if e.op == 'add' and len(e.args) == 2:
        x, y = e.args
        if y.is_const: base, n = strip(x), y.value
        elif x.is_const: base, n = strip(y), x.value
    if base.op == 'load':
        k = member_offset(base.args[0])
        if k is not None: return k, n
    return None


def writers(g, b, cls, offset):
    """Stores to member `offset` of a `cls`: in cls's own methods, and (with declared types) through pointers to a cls
    held by other classes."""
    out = []
    for start, name in sorted(b.function_names.items()):
        if class_of(name) != cls: continue
        flow = Fn(b, start).flow
        for e in flow.events:
            if e.kind == 'store' and member_offset(e.ptr) == offset:
                out.append((name, e.addr, flow, e.value))
    for holder, k in holders(cls):
        g.evidence.assumptions['T2'] = 'Declared C types match the program: a member declared as a pointer to a class points to one'
        for start, name in sorted(b.function_names.items()):
            if class_of(name) != holder: continue
            flow = Fn(b, start).flow
            for e in flow.events:
                if e.kind == 'store' and through(e.ptr) == (k, offset):
                    out.append((name, e.addr, flow, e.value))
    return out


def origin_steps(g, cv, depth):
    flow, e = cv.ctx, strip(cv.e)
    b = flow.binary
    steps = [{'step': 'value', 'fn': flow.name, 'value': text(e, flow)}]
    todo = [(flow, e, 0)]
    while todo:
        flow, e, d = todo.pop(0)
        if d >= depth: continue
        b = flow.binary
        if e.is_const:
            steps.append({'step': 'constant', 'fn': flow.name, 'value': e.value})
            continue
        if e.op == 'phi':
            for x in (flow.phi_options(e) or []):
                if x is not e: todo.append((flow, strip(x), d))
            continue
        if e.op == 'result':
            call = flow.calls.get(e.args[0])
            target = call.target if call is not None else None
            if target is not None and target.is_const and target.value in b.function_names:
                callee = Fn(b, target.value).flow
                rets = [r for r in callee.events if r.kind == 'ret' and r.value is not None]
                for r in rets[:3]:
                    steps.append({'step': 'returns', 'fn': callee.name, 'at': hex(r.addr), 'value': text(r.value, callee)})
                    todo.append((callee, strip(r.value), d + 1))
            elif call is not None:
                steps.append({'step': 'outside', 'fn': short(call.name or '?'), 'value': f"the result of {short(call.name or 'a call')}, whose code is not in this file"})
        elif e.op == 'load':
            offset = member_offset(e.args[0])
            cls = class_of(flow.name)
            if offset is not None and cls:
                for name, at, wflow, value in writers(g, b, cls, offset):
                    steps.append({'step': 'written by', 'fn': name, 'at': hex(at), 'member': f'{cls}+{offset:#x}', 'value': text(value, wflow)})
                    todo.append((wflow, strip(value), d + 1))
            else:
                inner = strip(e.args[0])
                if inner.op in ('load', 'result'): todo.append((flow, inner, d))
        elif e.op == 'input' and e.args[0].startswith('arg'):
            n = int(e.args[0][3:])
            idx = X.build(b)
            for s in idx.callers(name=flow.name, address=flow.start)[:5]:
                caller = Fn(b, s.fn).flow
                call = caller.calls.get(s.at)
                if call is not None and call.args and n < len(call.args):
                    steps.append({'step': 'passed by', 'fn': caller.name, 'at': hex(s.at), 'value': text(call.args[n], caller)})
                    todo.append((caller, strip(call.args[n]), d + 1))
    g.evidence.assumptions['T1'] = "In a class's methods, the first argument is that class's object (this)"
    return steps


@op('value.origin')
def _(g, a):
    cv = g.value(a['of'])
    if not isinstance(cv, CV): raise BinqError('origin() needs a value from code, such as a hole of a match')
    g.uses(cv.ctx.binary, *E.CODE)
    return origin_steps(g, cv, g.value(a['depth']))


@op('value.canBe')
def _(g, a):
    cv, x = g.value(a['of']), g.value(a['x'])
    if not isinstance(cv, CV): raise BinqError('canBe() needs a value from code')
    steps = origin_steps(g, cv, 4)
    outside = [s for s in steps if s['step'] == 'outside']
    written = [s for s in steps if s['step'] == 'written by']
    hit = next((s for s in steps if s['step'] == 'constant' and s['value'] == x), None)
    if hit:
        g.evidence.assumptions['P1'] = 'A path found in the code can run'
        return verdict('yes', 'static', how=f"{short(hit['fn'])} can give {x}", path=[s for s in steps if s['step'] != 'outside'])
    if outside:
        return verdict('unknown', why=f"it can come from {outside[0]['value']}", next='observe it at run time (debug)')
    if written and all(s['value'].lstrip('-').isdigit() for s in written):
        values = {int(s['value']) for s in written}
        return verdict('yes' if x in values else 'no', 'static', how=f'every write stores one of {sorted(values)}')
    return verdict('unknown', why='not every write could be followed')


# --- comparing two binaries -------------------------------------------------------------------------------------------
def features(b, f, idx):
    md = disassembler(b.arch)
    end = b.function_end(f)
    mnems = [i.mnemonic for i in md.disasm(b.read(f, end - f), f) if i.id]
    calls = {original_name(b, s.name) for s in idx.callees(f) if s.name}
    strings = set()
    for at, address in idx.refs.get(f, []):
        s = b.string_at(address)
        if s: strings.add(s)
    grams = {f'{x} {y}' for x, y in zip(mnems, mnems[1:])}
    return {'hash': hashlib.sha256(' '.join(mnems).encode()).hexdigest(), 'calls': calls, 'strings': strings, 'grams': grams}


def original_name(b, name):
    """The file's own name for a function the layer renamed (comparisons pair by the file's names)."""
    back = b.notes.get('original names')
    if back is None:
        back = b.notes['original names'] = {new: old for old, new, _ in b.notes.get('renamed', {}).values() if old}
    return back.get(name, name)


def similarity(x, y):
    def j(p, q): return len(p & q) / len(p | q) if p | q else 1.0
    return round(0.5 * j(x['grams'], y['grams']) + 0.3 * j(x['calls'], y['calls']) + 0.2 * j(x['strings'], y['strings']), 2)


class Comparison(list):
    def __init__(self, rows, a, b):
        super().__init__(rows)
        self.a, self.b = a, b


@op('bin.compare')
def _(g, a):
    x, y = binary(g, a), binary(g, a, 'other')
    g.uses(x), g.uses(y)
    ix, iy = X.build(x), X.build(y)
    fx = {f: features(x, f, ix) for f in x.functions}
    fy = {f: features(y, f, iy) for f in y.functions}
    by_name_y = {original_name(y, n): f for f, n in y.function_names.items()}
    pairs, left, right = [], set(fx), set(fy)
    for f in sorted(fx):
        other = by_name_y.get(original_name(x, x.function_names.get(f)))
        if other in right:
            pairs.append((f, other, 'name'))
            left.discard(f), right.discard(other)
    by_hash = {}
    for f in right: by_hash.setdefault(fy[f]['hash'], []).append(f)
    for f in sorted(left):
        found = [o for o in by_hash.get(fx[f]['hash'], []) if o in right]
        if found:
            pairs.append((f, found[0], 'hash'))
            left.discard(f), right.discard(found[0])
    for f in sorted(left):
        best = max(right, key=lambda o: similarity(fx[f], fy[o]), default=None)
        if best is not None and similarity(fx[f], fy[best]) >= 0.6:
            pairs.append((f, best, 'similarity'))
            left.discard(f), right.discard(best)
    rows = []
    for f, o, how in pairs:
        p, q = fx[f], fy[o]
        same = p['hash'] == q['hash'] and p['calls'] == q['calls'] and p['strings'] == q['strings']
        rows.append({'status': 'same' if same else 'changed', 'fn': y.function_names.get(o), 'a': x.function_names.get(f), 'b': y.function_names.get(o),
                     'matched': how, 'similarity': 1.0 if same else similarity(p, q),
                     'delta': {'calls': {'added': sorted(q['calls'] - p['calls']), 'removed': sorted(p['calls'] - q['calls'])},
                               'strings': {'added': sorted(q['strings'] - p['strings']), 'removed': sorted(p['strings'] - q['strings'])}}})
    rows += [{'status': 'removed', 'fn': x.function_names.get(f), 'a': x.function_names.get(f), 'b': None} for f in sorted(left)]
    rows += [{'status': 'added', 'fn': y.function_names.get(f), 'a': None, 'b': y.function_names.get(f)} for f in sorted(right)]
    return Comparison(rows, x, y)


@op('compare.counts')
def _(g, a):
    rows = g.value(a['of'])
    out = {k: 0 for k in ('same', 'changed', 'added', 'removed')}
    for r in rows: out[r['status']] += 1
    return out


@op('compare.fn')
def _(g, a):
    rows, name = g.value(a['of']), g.value(a['name'])
    if not isinstance(rows, Comparison): raise BinqError('fn() works on the result of compare()')
    from binqlib.macho import name_matches
    row = next((r for r in rows if r.get('b') and name_matches(name, r['b']) or r.get('a') and name_matches(name, r['a'])), None)
    if row is None: raise BinqError(f'No function matches {name!r} in the comparison')

    def lines(b, n):
        if n is None: return []
        f = b.function(n.split('(')[0]) if n else None
        return [r['text'] for r in listing.hlil(Fn(b, f).flow, b.notes.get('layer'))]
    before, after = lines(rows.a, row['a']), lines(rows.b, row['b'])
    diff = [l for l in difflib.unified_diff(before, after, lineterm='', n=1) if not l.startswith(('---', '+++'))]
    return {'fn': row['fn'], 'status': row['status'], 'diff': diff}


# --- projects ------------------------------------------------------------------------------------------------------------
@op('project.open')
def _(g, a):
    return open_project(g, g.value(a['spec']))


@op('project.arch')
def _(g, a):
    p = g.value(a['of'])
    return Project(p.files, g.value(a['name']))


@op('project.bin')
def _(g, a):
    return g.value(a['of']).bin(g.value(a['name']))


@op('project.binaries')
def _(g, a):
    return [{'name': label, 'file': b.file.path.name, 'arch': b.arch, 'functions': len(b.functions)} for label, b in g.value(a['of']).binaries()]


@op('project.links')
def _(g, a):
    p = g.value(a['of'])
    g.evidence.assumptions['L1'] = 'A call through a member that holds a pointer fetched by name goes to the export with that name'
    return [{'binary': b.file.path.name, 'member': f'{cls}+{off:#x}', 'name': name, 'resolved': name in p.exports()}
            for (b, cls, off), name in p.name_links().items()]


@op('match.target')
def _(g, a):
    return target_of(g, g.value(a['of']))


def target_of(g, hit):
    if isinstance(hit, list) and len(hit) == 1: hit = hit[0]
    if not isinstance(hit, Hit) or hit.event.kind != 'call': raise BinqError('target() needs one call match')
    b, e = hit.fn.binary, hit.event
    if e.name:
        return verdict('yes', 'static', fn=e.name, binary=b.file.path.name)
    project = b.notes.get('project')
    if project is None:
        return verdict('unknown', why='a call through a pointer; open the binaries as a project so links by name can be followed')
    found = project.link_of(b, hit.fn.address, e)
    if not found: return verdict('unknown', why='a call through a pointer that no link names')
    ob, address, name = found
    g.evidence.assumptions['L1'] = 'A call through a member that holds a pointer fetched by name goes to the export with that name'
    if ob is None: return verdict('unknown', why=f"the pointer is fetched by the name {name!r}, which no binary in the project exports")
    return verdict('yes', 'static', fn=name, binary=ob.file.path.name, address=hex(address), assumptions=['L1'])
