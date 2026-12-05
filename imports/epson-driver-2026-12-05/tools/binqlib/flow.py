"""Whole-function analysis: blocks, merged values, events, guards, jump tables."""
from __future__ import annotations

from .errors import BinqError
from .lifters import lifter
from .state import CONVENTIONS, State
from .values import E, const, extract, leaf, make, resize, rewrite, stack_offset, strip, text, walk

NORETURN = {'__assert_fail', '__fortify_fail', 'pthread_exit', 'siglongjmp', 'abort', 'exit', '_exit', '__cxa_throw', '__cxa_rethrow', '__stack_chk_fail', '_Unwind_Resume', '__assert_rtn', 'objc_exception_throw',
            'std::terminate()', 'std::__throw_length_error(char const*)', 'std::__1::__throw_length_error(char const*)', '__clang_call_terminate',
            '__cxa_bad_cast', '__cxa_call_unexpected', 'longjmp', '__cxa_throw_bad_array_new_length'}


class Event:
    __slots__ = ('kind', 'addr', 'block', 'order', 'key', 'name', 'target', 'args', 'state', 'value', 'ptr', 'w', 'tail', 'text', 'used')

    def __init__(self, kind, addr, block, **more):
        self.kind, self.addr, self.block = kind, addr, block
        for n in ('order', 'key', 'name', 'target', 'args', 'state', 'value', 'ptr', 'w', 'text'):
            setattr(self, n, more.get(n))
        self.tail = more.get('tail', False)
        self.used = more.get('used', frozenset())        # unchecked calls that its values rely on

    def vcall(self):
        """(object, slot) for a call through a method table."""
        t = self.target
        if self.name is None and t is not None and t.op == 'load' and t.w == 64:
            table, slot = split_add(t.args[0])
            if table.op == 'load' and table.w == 64:
                return table.args[0], slot
        return None


def split_add(e):
    if e.op == 'add' and e.args[1].is_const:
        return e.args[0], e.args[1].value
    return e, 0


def call_name(binary, target):
    if target.is_const:
        return binary.code_name(target.value)
    if target.op == 'import':
        return target.args[0]
    return None


def selector(binary, state):
    """Objective-C method name, if this is a message send."""
    value = state.arguments()[1]
    return binary.string_at(value.value) if value.is_const else None


def never_returns(binary, address, depth=3):
    """Does this function have no way to return?"""
    cache = binary.notes.setdefault('noreturn', {})
    if address in cache:
        return cache[address]
    name = binary.code_name(address)
    if name in NORETURN:
        cache[address] = True
        return True
    if address in binary.stubs or depth == 0 or address not in binary.function_names:
        return False
    cache[address] = False        # in case it calls itself
    lift, start, end = lifter(binary.arch), address, binary.function_end(address)
    data = binary.read(start, end - start)
    todo, seen, returns = [start], set(), False
    while todo and not returns:
        pc = todo.pop()
        while start <= pc < end and pc not in seen:
            seen.add(pc)
            insn = lift.decode(data[pc - start:pc - start + 16], pc)
            if insn is None:
                returns = True
                break
            kind, target = lift.flow(insn)
            nxt = pc + insn.size
            if kind == 'next' or kind == 'icall': pc = nxt
            elif kind == 'call':
                if never_returns(binary, target, depth - 1): break
                pc = nxt
            elif kind == 'jump':
                if start <= target < end: pc = target
                else:
                    returns = not never_returns(binary, target, depth - 1)
                    break
            elif kind == 'branch':
                if start <= target < end: todo.append(target)
                else: returns = True
                pc = nxt
            elif kind == 'stop': break
            else:
                returns = True
                break
        if returns: break
    cache[address] = not returns
    return not returns


class Block:
    __slots__ = ('start', 'insns', 'end_kind', 'succs', 'preds', 'target')

    def __init__(self, start):
        self.start, self.insns, self.end_kind, self.succs, self.preds, self.target = start, [], None, [], [], None


class Flow:
    """Analysis of one function. `incomplete` lists what could not be followed."""

    MAX_INSNS = 60000

    def __init__(self, binary, address, trust=True):
        self.binary, self.start, self.trust = binary, address, trust
        self.end = binary.function_end(address)
        self.lift, self.conv = lifter(binary.arch), CONVENTIONS[binary.arch]
        self.name = binary.function_names.get(address, f'sub_{address:x}')
        self.incomplete, self.cases = [], {}
        self.bounds = frozenset()
        self._decode_cache = {}
        self._run()

    # --- control flow -----------------------------------------------------------
    def decode(self, pc):
        if pc not in self._decode_cache:
            size = min(16, self.end - pc)
            self._decode_cache[pc] = self.lift.decode(self.binary.read(pc, size), pc)
        return self._decode_cache[pc]

    def inside(self, pc):
        return self.start <= pc < self.end

    def _blocks(self):
        starts, todo, ends = {self.start}, [self.start], {}
        visited = set()
        while todo:
            pc = todo.pop()
            while pc not in visited:
                if len(visited) > self.MAX_INSNS:
                    raise BinqError(f'{self.name} is too large to analyze')
                insn = self.decode(pc) if self.inside(pc) else None
                if insn is None:
                    self.incomplete.append(f'code at {pc:#x} could not be read')
                    break
                visited.add(pc)
                kind, target = self.lift.flow(insn)
                nxt, out = pc + insn.size, None
                if kind == 'branch': out = [target, nxt]
                elif kind == 'jump': out = [target]
                elif kind in ('ret', 'stop'): out = []
                elif kind == 'ijump': out = sorted(self.cases.get(pc, (None, {}))[1])
                elif kind == 'call' and never_returns(self.binary, target): out = []
                if out is not None:
                    ends[pc] = (kind, [t for t in out if self.inside(t)], target)
                    for t in out:
                        if self.inside(t) and t not in starts:
                            starts.add(t)
                        if self.inside(t): todo.append(t)
                    break
                pc = nxt
        blocks = {}
        for s in sorted(starts):
            if s not in visited: continue
            b, pc = Block(s), s
            while True:
                insn = self.decode(pc)
                b.insns.append(insn)
                if pc in ends:
                    b.end_kind, b.succs, b.target = ends[pc]
                    break
                pc += insn.size
                if pc in starts or pc not in visited:
                    b.end_kind, b.succs = 'next', [pc] if pc in starts else []
                    break
            blocks[s] = b
        for b in blocks.values():
            b.succs = [t for t in b.succs if t in blocks]        # the rest could not be read, which is already noted
            for t in dict.fromkeys(b.succs):
                blocks[t].preds.append(b.start)
        self.blocks = blocks
        self.order = self._rpo()

    def _rpo(self):
        seen, out, stack = {self.start}, [], [(self.start, iter(self.blocks[self.start].succs))]
        while stack:
            b, it = stack[-1]
            for t in it:
                if t not in seen:
                    seen.add(t)
                    stack.append((t, iter(self.blocks[t].succs)))
                    break
            else:
                out.append(b)
                stack.pop()
        return out[::-1]

    # --- values -------------------------------------------------------------------
    def _run(self):
        for _ in range(12):
            self._blocks()
            for _ in range(4):
                self._values()
                taken = frozenset(self._taken)
                if taken == self.bounds: break
                self.bounds = taken
            if not self._jump_tables(): break
        self._events()
        for b in self.blocks.values():
            if b.end_kind == 'ijump' and not b.succs and not self.cases.get(b.insns[-1].address):
                ev = [e for e in self.events if e.block == b.start and e.tail]
                if not ev: self.incomplete.append(f'the jump at {b.insns[-1].address:#x} could not be resolved')

    def _values(self):
        self.phis = set()
        for attempt in range(4):
            self._fixpoint()
            trivial = {p for p in self.phis if self._trivial(p)}
            if not trivial: break
            # start again already knowing the real phis, so that short-lived
            # differences do not create false ones
            keep, self.phis = self.phis - trivial, set()
            self.phis |= keep
            if attempt == 3: self._fixpoint()

    def _fixpoint(self):
        self.outs, self.ins = {}, {}
        self._taken = set()
        pending, position = set(self.order[:1]), {b: i for i, b in enumerate(self.order)}
        rounds = 0
        while pending:
            rounds += 1
            if rounds > 60 * len(self.order) + 500:
                raise BinqError(f'{self.name}: values did not settle')
            b = min(pending, key=position.get)
            pending.discard(b)
            state = self._enter(b)
            self.ins[b] = state.copy()
            self._block(b, state)
            old = self.outs.get(b)
            if old is None or not self._same(old, state):
                self.outs[b] = state
                pending.update(self.blocks[b].succs)

    @staticmethod
    def _same(a, b):
        return (a.mem is b.mem and a.local is b.local and a.regs == b.regs and a.stack == b.stack and a.regions == b.regions and a.flags == b.flags
                and a.escaped == b.escaped and a.heap == b.heap and a.doubts == b.doubts and a.fresh == b.fresh and a.rewritten == b.rewritten
                and a.used == b.used and a.returned == b.returned)

    def _enter(self, b):
        if b == self.start:
            first = State(self.conv, self.binary, self.bounds)
            first.trust = self.trust
            if not self.blocks[b].preds: return first
            states = [first] + [self.outs[p] for p in self.blocks[b].preds if p in self.outs]
        else:
            states = [self.outs[p] for p in self.blocks[b].preds if p in self.outs]
        if len(states) == 1: 
            s = states[0].copy()
            s.namer = None
            return s
        return self._merge(b, states)

    def _merge(self, b, states):
        s = states[0].copy()
        s.escaped = frozenset().union(*(x.escaped for x in states))
        s.bounds = self.bounds
        for part in ('doubts', 'rewritten', 'used', 'returned'): setattr(s, part, frozenset().union(*(getattr(x, part) for x in states)))
        s.doubts = frozenset(d for d in s.doubts if d[0] not in s.escaped)
        edges = sorted({p for x in states for r in x.fresh for p in r})
        s.fresh = ()
        for a, z in zip(edges, edges[1:]):
            if all(x.is_fresh(a, z) for x in states): s.refresh(a, z)

        def join(loc, values, w):
            first = values[0]
            if (b, loc) not in self.phis and all(v is first for v in values):
                return first
            self.phis.add((b, loc))
            for v in values:
                if loc[0] != 'r' or loc[1] not in (self.conv.sp, 'x29', 'rbp'): s.give_away(v)
            return leaf('phi', w, b, loc)

        regs = {}
        for r in set().union(*(x.regs for x in states)):
            values = [x.get(r, 128 if r[0] == 'v' or r.startswith('xmm') else 64) for x in states]
            regs[r] = join(('r', r), values, values[0].w)
        s.regs = regs
        edges = sorted({p for x in states for o, v in x.stack.items() for p in (o, o + v.w // 8)}
                       | {p for x in states for r in x.regions for p in r[:2]})
        whole = {}
        for x in states:
            for o, v in x.stack.items(): whole.setdefault(o, set()).add(v.w // 8)
        stack, regions, i = {}, [], 0
        spans = []
        while i < len(edges) - 1:
            off = edges[i]
            sizes = whole.get(off, ())
            end = edges[i + 1]
            if len(sizes) == 1:
                size = next(iter(sizes))
                # keep whole slots whole when no state cuts them differently
                if all(not (o < off + size and off < o + v.w // 8) or (o == off and v.w // 8 == size) for x in states for o, v in x.stack.items()):
                    end = off + size
            spans.append((off, end))
            while i < len(edges) - 1 and edges[i] < end: i += 1
        for off, end in spans:
            size = end - off
            if any(any(o < end and off < o + v.w // 8 for o, v in x.stack.items()) for x in states):
                stack[off] = join(('s', off, size), [x.load_stack(off, size * 8) for x in states], size * 8)
            else:
                found = [next((r[2:] for r in x.regions if r[0] < end and off < r[1]), None) for x in states]
                if any(found):
                    loc = ('g', off, size)
                    if (b, loc) not in self.phis and all(f == found[0] for f in found):
                        regions.append((off, end) + found[0])
                    else:
                        self.phis.add((b, loc))
                        regions.append((off, end, b, 'phi', off))
        s.stack, s.regions = stack, tuple(sorted(regions, key=lambda r: r[0]))
        if (b, ('m',)) in self.phis or any(x.mem is not s.mem for x in states):
            self.phis.add((b, ('m',)))
            s.mem = leaf('mem', 0, 'phi', b)
        if (b, ('l',)) in self.phis or any(x.local is not s.local for x in states):
            self.phis.add((b, ('l',)))
            s.local = leaf('mem', 0, 'phi', b)
        s.heap = {a: v for a, v in s.heap.items() if all(x.heap.get(a) is v for x in states)}
        if any(x.flags != s.flags for x in states) or (b, ('f',)) in self.phis:
            self.phis.add((b, ('f',)))
            s.flags = ('unknown', b)
        return s

    def _inputs(self, b, loc):
        states = [self.outs[p] for p in self.blocks[b].preds if p in self.outs]
        if b == self.start:
            states = [State(self.conv, self.binary, self.bounds)] + states          # at the entry nothing has been given away
        if loc[0] == 'r':
            w = 128 if loc[1][0] == 'v' or loc[1].startswith('xmm') else 64
            return [x.get(loc[1], w) for x in states]
        if loc[0] == 's':
            return [x.load_stack(loc[1], loc[2] * 8) for x in states]
        if loc[0] == 'm':
            return [x.mem for x in states]
        if loc[0] == 'l':
            return [x.local for x in states]
        return None

    def _trivial(self, phi):
        b, loc = phi
        values = self._inputs(b, loc)
        if values is None: return False
        me = leaf('mem', 0, 'phi', b) if loc[0] in 'ml' else leaf('phi', values[0].w, b, loc)
        return len({v for v in values if v is not me}) <= 1

    def phi_options(self, e):
        """The values a phi may stand for (first level)."""
        b, loc = e.args
        out = []
        for v in self._inputs(b, loc):
            if v is not e and v not in out: out.append(v)
        return out

    # --- one block --------------------------------------------------------------------
    def _block(self, b, s, emit=None):
        block = self.blocks[b]
        for insn in block.insns:
            s.addr, s.last = insn.address, frozenset()
            kind, target = self.lift.flow(insn)
            if kind == 'next':
                stores = self.lift.step(insn, s)
                if emit:
                    for ptr, value, w in stores:
                        if stack_offset(ptr) is None:
                            emit(Event('store', insn.address, b, ptr=ptr, value=value, w=w, used=s.used))
                    self._note_text(insn, s, b, emit)
            elif kind in ('call', 'icall'):
                where = const(target) if kind == 'call' else self.lift.target(insn, s)
                self._call(insn, where, s, b, emit)
            elif kind == 'jump' and not self.inside(target):
                self._call(insn, const(target), s, b, emit, tail=True)
            elif kind == 'ijump' and not block.succs:
                where = self.lift.target(insn, s)
                if not self._looks_like_table(where):
                    self._call(insn, where, s, b, emit, tail=True)
            elif kind == 'branch' and emit:
                value = self.lift.branch_condition(insn, s)
                emit(Event('branch', insn.address, b, value=value, used=s.used))
            elif kind == 'ret' and emit:
                emit(Event('ret', insn.address, b, value=s.get(self.conv.ret), state=s.copy(), used=s.used))
            if kind == 'branch' and target is not None and not self.inside(target) and emit:
                self.incomplete.append(f'a branch at {insn.address:#x} leaves the function')

    def _looks_like_table(self, where):
        if where.op == 'load' and where.args[0].op == 'load': return False
        return any(x.op == 'load' and any(y.is_const and self.binary.section_at(y.value) in ('__text', '__const') for y in walk(x.args[0]))
                   for x in walk(where))

    def _call(self, insn, where, s, b, emit, tail=False):
        key = insn.address
        name = call_name(self.binary, where)
        label = None
        if name and name.startswith('objc_msgSend'):
            label = selector(self.binary, s)
        for i, value in enumerate(s.arguments()):
            off = stack_offset(value)
            if off is not None: self._taken.add(off)
        if emit:
            args = s.arguments()
            emit(Event('call', insn.address, b, key=key, name=name, target=where, args=args, state=s.copy(), tail=tail, text=label, used=s.used))
        s.after_call(key, name, where)

    def _note_text(self, insn, s, b, emit):
        for op in insn.operands[:2]:
            if op.type == 1:
                if self.binary.arch == 'arm64':
                    from .lift_arm64 import reg_name
                    reg, w = reg_name(insn, op.reg)
                else:
                    place = self.lift.place(insn, op.reg)
                    reg = place[0] if place else None
                value = s.regs.get(reg) if reg else None
                if value is not None and value.is_const and value.w == 64:
                    string = self.binary.string_at(value.value)
                    if string is not None:
                        emit(Event('string', insn.address, b, text=string, value=value, used=s.last))
                break

    def _events(self):
        self.events, self.calls = [], {}
        counter = [0]

        def emit(e):
            e.order = counter[0]
            counter[0] += 1
            self.events.append(e)
            if e.kind == 'call': self.calls[e.key] = e
        for b in self.order:
            if b in self.ins:
                s = self.ins[b].copy()
                self._block(b, s, emit)
        self.branches = {e.block: e for e in self.events if e.kind == 'branch'}
        # unchecked calls that the shape of the code relies on: jump tables and calls through pointers
        self.shape_used = frozenset().union(*(e.used for e in self.events if e.kind == 'call' and self.lift.flow(self.decode(e.addr))[0] in ('icall', 'ijump')),
                                            *(self.outs[b].used for b, block in self.blocks.items() if block.end_kind == 'ijump' and b in self.outs))

    # --- jump tables ----------------------------------------------------------------------
    def _jump_tables(self):
        progress = False
        for b in list(self.blocks.values()):
            if b.end_kind != 'ijump' or b.succs or b.start not in self.ins: continue
            insn = b.insns[-1]
            s = self.ins[b.start].copy()
            for i in b.insns[:-1]:
                k, t = self.lift.flow(i)
                s.addr = i.address
                if k == 'next': self.lift.step(i, s)
                elif k in ('call', 'icall'):
                    where = const(t) if k == 'call' else self.lift.target(i, s)
                    s.after_call(i.address, call_name(self.binary, where), where)
            where = self.lift.target(insn, s)
            found = self._table(where, self.guard_conditions(b.start))
            if found:
                self.cases[insn.address] = found
                progress = True
        return progress

    def _table(self, where, guards):
        loads = [x for x in walk(where) if x.op == 'load']
        index = None
        for x in loads:
            if not any(y.is_const and self.binary.section_at(y.value) in ('__text', '__const') for y in walk(x.args[0])): continue
            names = [y for y in walk(x.args[0]) if y.op in ('phi', 'reg', 'result', 'out', 'load', 'stack0', 'unknown', 'input')]
            inner = [y for y in names if not any(y in walk(z) and z is not y for z in names)]
            if len(inner) == 1 and x not in inner:
                index = inner[0]
        if index is None: return None
        # widest sub-expression that only resizes the leaf is the real index
        guards = [g for g in guards if any(y is index for y in walk(g))]
        if not guards: return None

        def feasible(k):
            table = {index: const(k, index.w)}
            return not any((r := rewrite(g, lambda e: table.get(e))).is_const and r.value == 0 for g in guards)
        if feasible(5000) or feasible(1 << (index.w - 1)): return None
        good = [k for k in list(range(0, 2048)) + [(-k) & ((1 << index.w) - 1) for k in range(1, 65)] if feasible(k)]
        if not good or len(good) > 1024: return None
        targets = {}
        for k in good:
            def swap(e):
                if e is index: return const(k, index.w)
                if e.op == 'load':
                    a = rewrite(e.args[0], swap)
                    if a.is_const:
                        data = self.binary.constant(a.value, e.w // 8)
                        if data is not None: return const(int.from_bytes(data, 'little'), e.w)
                return None
            t = rewrite(where, swap)
            if not t.is_const or not self.inside(t.value): return None
            targets.setdefault(t.value, []).append(k)
        return index, targets

    # --- questions ------------------------------------------------------------------------
    def reach(self, skip_edge=None, skip_block=None):
        if skip_block == self.start: return set()
        seen, todo = {self.start}, [self.start]
        while todo:
            b = todo.pop()
            for t in self.blocks[b].succs:
                if t in seen or t == skip_block or (b, t) == skip_edge: continue
                seen.add(t)
                todo.append(t)
        return seen

    def edge_condition(self, b, t, cond=None):
        """What must hold for control to go from block b to block t."""
        block = self.blocks[b]
        if block.end_kind == 'branch' and len(set(block.succs)) == 2:
            cond = cond if cond is not None else self._condition(b)
            return cond if t == block.succs[0] else make('not', 1, cond)
        found = self.cases.get(block.insns[-1].address)
        if block.end_kind == 'ijump' and found:
            index, targets = found
            total = None
            for k in targets[t]:
                one = make('eq', 1, index, const(k, index.w))
                total = one if total is None else make('or', 1, total, one)
            return total
        return None

    def _condition(self, b):
        s = self.ins[b].copy()
        for i in self.blocks[b].insns[:-1]:
            k, t = self.lift.flow(i)
            s.addr = i.address
            if k == 'next': self.lift.step(i, s)
            elif k in ('call', 'icall'):
                where = const(t) if k == 'call' else self.lift.target(i, s)
                s.after_call(i.address, call_name(self.binary, where), where)
        return self.lift.branch_condition(self.blocks[b].insns[-1], s)

    def guard_edges(self, block):
        out = []
        for b in self.order:
            block_b = self.blocks[b]
            if len(set(block_b.succs)) < 2: continue
            for t in dict.fromkeys(block_b.succs):
                if block not in self.reach(skip_edge=(b, t)):
                    out.append((b, t))
        return out

    def guard_conditions(self, block):
        out = []
        for b, t in self.guard_edges(block):
            c = self.edge_condition(b, t)
            if c is not None: out.append(c)
        return out

    def before(self, a, b):
        """Has event a always happened when b happens?"""
        if a.block == b.block: return a.order < b.order
        return b.block not in self.reach(skip_block=a.block)

    # --- text -------------------------------------------------------------------------------
    def string_at(self, address):
        return self.binary.string_at(address)

    def call_text(self, key, depth=0):
        e = self.calls.get(key)
        if e is None: return f'call@{key:#x}' if isinstance(key, int) else 'a call'
        return describe_call(self, e, depth)


def short(name):
    from .macho import split_name
    return split_name(name)[0]


def describe_call(ctx, e, depth=0):
    if e.name is None:
        v = e.vcall()
        return f'method at slot {v[1]:#x}' if v else 'call through a pointer'
    if e.text:
        return f'{short(e.name)}[{e.text}]'
    words = [ctx.string_at(a.value) for a in e.args[:6] if a.is_const]
    words = [f'"{w}"' for w in words if w is not None]
    return f'{short(e.name)}({", ".join(words)})'


def analyze(binary, address):
    if address not in binary.flow_cache:
        binary.flow_cache[address] = Flow(binary, address)
    return binary.flow_cache[address]
