"""What does a called function do with a pointer it is given?

For one function and one register this works out:

- where it may write through the pointer,
- whether it may keep the pointer after it returns,
- whether it may return the pointer,
- or why none of this can be told.

Every step errs on one side: it may claim too much writing or keeping, never too
little. A value is followed only as far as needed. Each register and stack place
holds one of these:

  a number          `const`
  P + n             the pointer, moved by a known number of bytes
  SP + n            an address in the function's own stack frame
  ~clean            anything that has nothing to do with either
  ~taint            may be made from the pointer
  ~frame            may be an address in the own stack frame
  ~both             may be either

Functions that call each other are solved together: start by assuming that they
do nothing, and repeat until nothing changes. So recursion needs no special case.
"""
from __future__ import annotations

import capstone

from .ctypes_ import registers as argument_count
from .errors import BinqError
from .state import CONVENTIONS, State
from .values import E, SP0, children, const, leaf, make, resize, signed, stack_offset

P = leaf('reg', 64, '*p')
MARKS = {(False, False): '~clean', (True, False): '~taint', (False, True): '~frame', (True, True): '~both'}
FLAGS = {m: f for f, m in MARKS.items()}
MEM = 3                         # the same number for both processors in Capstone
MAX_CLOSURE = 300               # functions looked at for one question
MAX_BYTES = 1 << 17             # code in all of them together
MAX_RANGES = 48                 # separate places written
GROW_AFTER = 4                  # visits to a block, before what comes in may only grow


def mark(w, taint, frame):
    return leaf('unknown', w, MARKS[bool(taint), bool(frame)])


def pointer_offset(e):
    """n if e is P + n."""
    if e is P: return 0
    if e.op == 'add' and e.args[0] is P and e.args[1].is_const: return signed(e.args[1].value, 64)
    return None


class Effect:
    """What one function may do with one pointer."""
    __slots__ = ('writes', 'anywhere', 'keeps', 'returns', 'unknown', 'reads_stack')

    def __init__(self):
        self.writes, self.anywhere, self.keeps, self.returns, self.unknown, self.reads_stack = frozenset(), False, None, False, None, False

    def write(self, start, end):
        ranges = sorted(self.writes | {(start, end)})
        out = [ranges[0]]
        for a, b in ranges[1:]:
            if a <= out[-1][1]: out[-1] = (out[-1][0], max(b, out[-1][1]))
            else: out.append((a, b))
        if len(out) > MAX_RANGES or any(abs(n) > 1 << 16 for r in out for n in r): self.anywhere, out = True, []
        self.writes = frozenset(out)

    def shape(self):
        return (self.writes, self.anywhere, self.keeps is not None, self.returns, self.unknown is not None, self.reads_stack)

    def merge(self, old):
        """Never forget what an earlier round found."""
        for a, b in old.writes: self.write(a, b)
        self.anywhere |= old.anywhere
        self.keeps, self.unknown = old.keeps or self.keeps, old.unknown or self.unknown
        self.returns, self.reads_stack = self.returns or old.returns, self.reads_stack or old.reads_stack


class Stop(Exception):
    """This function can't be followed at all."""


class Track(State):
    """A machine state that holds only the few kinds of value listed above."""

    def __init__(self, conv, binary, reg, effect):
        super().__init__(conv, binary)
        self.regs = {conv.sp: SP0}
        self.effect, self.exposed, self.before = effect, False, {}
        self.insn, self.lift = None, None
        if conv.arch == 'x86_64': self.regs['df'] = const(0)        # the platform rules: block copies run forward
        if reg is not None: self.regs[reg] = P

    def unknown(self, w, why):
        return leaf('unknown', w, why, self.addr)

    # --- the few kinds of value ------------------------------------------------------
    def input_flags(self):
        """Could this instruction have read the pointer, or a frame address?"""
        taint = frame = False
        for r in registers(self.lift, self.insn):
            e = self.before.get(r)
            if e is None: continue
            if e is SP0 or stack_offset(e) is not None: frame = frame or r != self.conv.sp
            else:
                t, f = self.flags_of(e)
                taint, frame = taint or t, frame or f
        return taint, frame

    def flags_of(self, e):
        """(may be made from the pointer, may be a frame address)"""
        taint = frame = False
        todo, seen = [e], set()
        while todo:
            x = todo.pop()
            if x in seen: continue
            seen.add(x)
            if x is P: taint = True
            elif x is SP0: frame = True
            elif x.op == 'unknown':
                if x.args[0] in FLAGS: t, f = FLAGS[x.args[0]]
                else: t, f = self.input_flags()            # the translation gave up on something this instruction computes
                taint, frame = taint or t, frame or f
            elif x.op in ('eq', 'ult', 'slt'): pass        # yes or no: not an address
            elif x.op == 'ite': todo += x.args[1:]
            else: todo += children(x)
        return taint, frame

    def plain(self, e):
        if e.is_const or e.op == 'import' or e is P or e is SP0: return e
        if e.w == 64 and e.op == 'add' and e.args[1].is_const and (e.args[0] is P or e.args[0] is SP0): return e
        if e.op == 'unknown' and e.args[0] in FLAGS: return e
        return mark(e.w, *self.flags_of(e))

    def get(self, reg, w=64):
        e = self.regs.get(reg)
        if e is None: e = mark(128 if wide(reg) else 64, False, False)
        return resize(e, w)

    def set(self, reg, value):
        self.regs[reg] = self.plain(resize(value, 128 if wide(reg) else 64))

    # --- memory --------------------------------------------------------------------------
    def weaken(self):
        """The stack frame may have changed: forget exact contents, keep suspicions."""
        for off, v in list(self.stack.items()): self.stack[off] = mark(v.w, *self.flags_of(v))

    def tainted_slots(self):
        return any(self.flags_of(v)[0] for v in self.stack.values())

    def expose(self, value):
        """A frame address goes somewhere else."""
        self.exposed = True
        off = stack_offset(value)
        if off is None or off >= 0: self.effect.reads_stack = True

    def fail(self, why):
        if self.effect.unknown is None: self.effect.unknown = why

    def load(self, addr, w):
        addr = self.plain(addr)
        off = stack_offset(addr)
        if off is not None:
            if off + w // 8 > self.first_argument(): self.effect.reads_stack = True
            return self.plain(self.load_stack(off, w))
        if addr.is_const:
            fixed = self.load_fixed(addr.value, w)
            if fixed is not None: return fixed
        taint, frame = self.flags_of(addr)
        if not frame: return mark(w, False, self.exposed)
        self.effect.reads_stack = True
        found = [self.flags_of(v) for v in self.stack.values()]
        return mark(w, any(t for t, _ in found), True)

    def first_argument(self):
        return 0 if self.conv.arch == 'arm64' else 8

    def store(self, addr, value, w):
        value, addr = self.plain(resize(value, w)), self.plain(addr)
        taint, frame = self.flags_of(value)
        off = stack_offset(addr)
        if off is not None:
            self.store_stack(off, value)
            return
        to_pointer, to_frame = self.flags_of(addr)
        at = pointer_offset(addr)
        if at is not None: self.effect.write(at, at + w // 8)
        elif to_pointer: self.effect.anywhere = True
        if to_frame or self.exposed:
            self.weaken()
            if taint: self.fail('it saves the pointer at a place on the stack that is not known')
        if to_frame and not to_pointer: return
        if taint and self.effect.keeps is None: self.effect.keeps = f'it stores the pointer in memory at {self.addr:#x}'
        if frame: self.expose(value)

    def havoc_memory(self, why):
        self.weaken()

    # --- an instruction the translation does not know -----------------------------------------
    def gave_up(self, insn):
        taint, frame = self.input_flags()
        memory = any(o.type == MEM for o in insn.operands) or insn.mnemonic.startswith(TOUCHY) or insn.mnemonic.split()[-1].startswith(STRINGS)
        base_sp = any(o.type == MEM and insn.reg_name(o.mem.base) in ('sp', 'rsp', 'esp') for o in insn.operands)
        if taint and memory: self.fail(f'instruction {insn.mnemonic} at {insn.address:#x} is not understood')
        if memory and (frame or base_sp):
            if self.tainted_slots(): self.fail(f'instruction {insn.mnemonic} at {insn.address:#x} is not understood')
            self.exposed = self.effect.reads_stack = True
        if insn.mnemonic in ('svc', 'syscall', 'sysenter', 'int') and (taint or frame or self.tainted_slots()): self.fail('it calls the system directly')
        self.weaken()


TOUCHY = ('st', 'ld', 'cas', 'swp', 'dc', 'sys', 'at', 'ic', 'prf', 'svc')
STRINGS = ('movs', 'stos', 'ins', 'outs', 'lods', 'scas', 'cmps')


def wide(reg):
    return reg[0] == 'v' or reg.startswith('xmm')


def registers(lift, insn):
    """Every register an instruction mentions, reads or writes."""
    out = set()
    read, written = insn.regs_access()
    numbers = set(read) | set(written)
    for o in insn.operands:
        if o.type == 1: numbers.add(o.reg)
        elif o.type == MEM: numbers |= {o.mem.base, o.mem.index} - {0}
    for r in numbers:
        if not r: continue
        if lift.arch == 'arm64':
            from .lift_arm64 import reg_name
            name = reg_name(insn, r)[0]
        else:
            place = lift.place(insn, r)
            name = place[0] if place else None
            if name is None and insn.reg_name(r)[:3] in ('ymm', 'zmm'): name = 'xmm' + insn.reg_name(r)[3:]
        if name: out.add(name)
    return out


def own_lifter(arch):
    """A lifter that tells the state when it gives up."""
    if arch == 'arm64':
        from .lift_arm64 import Lifter
    else:
        from .lift_x86 import Lifter

    class Watched(Lifter):
        def give_up(self, insn, s):
            s.gave_up(insn)
            return super().give_up(insn, s)
    return Watched()


LIFTERS = {}


def join(s, a, b):
    if a is b: return a
    (t1, f1), (t2, f2) = s.flags_of(a), s.flags_of(b)
    return mark(a.w, t1 or t2, f1 or f2)


def merge(states):
    s = states[0].copy()
    for x in states[1:]:
        for r in set(s.regs) | set(x.regs): s.regs[r] = join(s, s.get(r, 128 if wide(r) else 64), x.get(r, 128 if wide(r) else 64))
        if {o: v.w for o, v in s.stack.items()} == {o: v.w for o, v in x.stack.items()}:
            s.stack = {o: join(s, v, x.stack[o]) for o, v in s.stack.items()}
        else:
            edges = sorted({p for y in (s, x) for o, v in y.stack.items() for p in (o, o + v.w // 8)})
            covered = lambda y, a: any(o <= a < o + v.w // 8 for o, v in y.stack.items())
            whole = {o: v.w // 8 for o, v in s.stack.items() if o in x.stack and x.stack[o].w == v.w}
            new, i = {}, 0
            while i < len(edges) - 1:
                a, b = edges[i], edges[i + 1]
                size = whole.get(a)
                b = a + size if size else b
                if covered(s, a) or covered(x, a):
                    new[a] = join(s, s.plain(s.load_stack(a, (b - a) * 8)), s.plain(x.load_stack(a, (b - a) * 8)))
                while i < len(edges) - 1 and edges[i] < b: i += 1
            s.stack = new
        s.exposed |= x.exposed
    s.flags = None
    return s


def same(a, b):
    return a.regs == b.regs and a.stack == b.stack and a.exposed == b.exposed


class One:
    """Follow one function once, with the current knowledge about the functions it calls."""

    def __init__(self, checker, address, reg, get):
        self.binary, self.address, self.reg, self.get = checker.binary, address, reg, get
        self.checker, self.conv = checker, CONVENTIONS[checker.binary.arch]
        self.lift = LIFTERS.setdefault(checker.binary.arch, None) or own_lifter(checker.binary.arch)
        LIFTERS[checker.binary.arch] = self.lift

    def run(self):
        effect = Effect()
        try:
            cfg = self.checker.cfg(self.address)
            if cfg.incomplete: effect.unknown = cfg.incomplete[0]
            self.follow(cfg, effect)
        except (Stop, BinqError) as exc:
            effect.unknown = str(exc)
        return effect

    def follow(self, cfg, effect):
        first = Track(self.conv, self.binary, self.reg, effect)
        first.lift = self.lift
        outs, position = {}, {b: i for i, b in enumerate(cfg.order)}
        came, visits = {}, {}       # what came into a block last time; how often
        pending, rounds = {cfg.start}, 0
        while pending:
            rounds += 1
            if rounds > 40 * len(cfg.order) + 200: raise Stop('its values did not settle')
            b = min(pending, key=position.get)
            pending.discard(b)
            states = [outs[p] for p in cfg.blocks[b].preds if p in outs] + ([first] if b == cfg.start else [])
            s = merge(states)
            # Merging can split the stack differently each time, so a loop might never settle. Adding what
            # came in before only allows for more: each value stays, or becomes one that stands for both.
            visits[b] = visits.get(b, 0) + 1
            if visits[b] > max(1, GROW_AFTER): s = merge([came[b], s])
            came[b] = s.copy()
            if s.exposed and s.tainted_slots(): s.fail('it keeps the pointer on the stack while others may read there')
            self.block(cfg, cfg.blocks[b], s)
            if b not in outs or not same(outs[b], s):
                outs[b] = s
                pending.update(cfg.blocks[b].succs)

    def block(self, cfg, block, s):
        from .flow import never_returns
        s.lift = self.lift
        for insn in block.insns:
            s.addr, s.insn, s.before = insn.address, insn, dict(s.regs)
            kind, target = self.lift.flow(insn)
            if kind == 'next':
                self.lift.step(insn, s)
            elif kind == 'call':
                if not never_returns(self.binary, target): self.call(s, const(target))
            elif kind == 'icall':
                self.call(s, s.plain(self.lift.target(insn, s)))
            elif kind == 'jump' and not cfg.inside(target):
                self.call(s, const(target), tail=True)
            elif kind == 'ijump':
                where = self.lift.target(insn, s)
                if not block.succs: self.call(s, s.plain(where), tail=True)
            elif kind == 'branch':
                self.lift.branch_condition(insn, s)
                if not cfg.inside(target): s.fail(f'a branch at {insn.address:#x} leaves the function')
            elif kind == 'ret':
                self.leave(s)
            if stack_offset(s.regs[self.conv.sp]) is None: raise Stop(f'the stack pointer is not followed after {insn.address:#x}')
            if s.exposed and s.tainted_slots(): s.fail('it keeps the pointer on the stack while others may read there')

    def leave(self, s):
        results = ('x0', 'x1', 'v0', 'v1', 'v2', 'v3') if self.conv.arch == 'arm64' else ('rax', 'rdx', 'xmm0', 'xmm1')
        if any(s.flags_of(s.get(r, 128 if wide(r) else 64))[0] for r in results): s.effect.returns = True

    # --- calls ---------------------------------------------------------------------------------
    def call(self, s, where, tail=False):
        arm = self.conv.arch == 'arm64'
        inside = self.checker.visible(where)
        name = self.checker.name(where)
        args = self.conv.args + (['x8'] if arm else [])
        bottom = stack_offset(s.regs[self.conv.sp])
        s.stack = {o: v for o, v in s.stack.items() if o + v.w // 8 > bottom}          # the rest is free for others to use
        if inside is None and (most := argument_count(name, self.conv.arch)) is not None: args = args[:most] + (['x8'] if arm else [])      # the others hold old values
        vectors = [f'v{i}' for i in range(8)] if arm else [f'xmm{i}' for i in range(8)]
        taint = {r: s.get(r) for r in args if s.flags_of(s.get(r))[0]}
        loose = any(s.flags_of(s.get(r, 128))[0] for r in vectors)
        own_rules = name is not None and name.startswith(OWN_RULES)
        returned = False
        if s.flags_of(where)[0]: s.fail('it calls through the pointer')
        for r in args:
            if s.flags_of(s.get(r))[1]: s.expose(s.get(r))
        if own_rules and (loose or any(s.flags_of(v)[0] for v in s.regs.values())): s.fail(f'{short(name)} follows its own calling rules')
        if inside is None:
            if taint: s.fail(self.checker.reason(where))
            elif s.tainted_slots(): s.fail(f'{short(name)} may read the pointer from the stack')
        if inside is not None:
            for r, value in taint.items():
                e = self.get((inside, r))
                at = pointer_offset(value)
                for a, b in e.writes:
                    if at is None: s.effect.anywhere = True
                    else: s.effect.write(a + at, b + at)
                s.effect.anywhere |= e.anywhere
                if e.keeps and s.effect.keeps is None: s.effect.keeps = f'{short(name)}: {e.keeps}' if not e.keeps.count(': ') > 4 else e.keeps
                if e.unknown: s.fail(e.unknown if e.unknown.count(': ') > 4 else f'{short(name)}: {e.unknown}')
                returned |= e.returns
            if s.tainted_slots() or tail:
                e = self.get((inside, next(iter(taint), None)))
                if e.reads_stack or e.unknown:
                    if s.tainted_slots(): s.fail(f'{short(name)} may read the pointer from the stack')
                    if tail: s.effect.reads_stack = True
        if loose: s.fail(f'it may pass the pointer to {short(name)} in a vector register')
        if tail:
            if inside is None: s.effect.reads_stack = True
            if returned: s.effect.returns = True
            return
        if s.exposed: s.weaken()
        for reg in list(s.regs):
            if reg in self.conv.saved or reg in self.conv.saved_vectors or reg == 'df': continue
            # a function we can't see might leave other registers alone
            if inside is not None or not any(s.flags_of(s.regs[reg])): del s.regs[reg]
        for reg in ('x0', 'x1') if arm else ('rax', 'rdx'): s.regs[reg] = mark(64, returned, s.exposed)
        for reg in ('v0', 'v1', 'v2', 'v3') if arm else ('xmm0', 'xmm1'): s.regs[reg] = mark(128, returned, s.exposed)
        for reg in self.conv.saved_vectors:      # only the low half is kept
            if reg in s.regs: s.regs[reg] = mark(128, *s.flags_of(s.regs[reg]))
        s.flags = None


OWN_RULES = ('OUTLINED_FUNCTION', '_OUTLINED_FUNCTION', 'objc_retain_x', 'objc_release_x', 'swift_')


def short(name):
    from .flow import short as shorten
    return shorten(name) if name else 'a call through a pointer'


class Checker:
    """Answers for one program file. Results are kept."""

    def __init__(self, binary):
        self.binary = binary
        self.done, self.deps, self.too_many, self.cfgs, self.sizes = {}, {}, set(), {}, {}
        self.calls = {}         # (call, register) -> (name, assumption, status, reason), for the record

    def cfg(self, address):
        """The function's blocks, found without trusting A11 and A12."""
        if address not in self.cfgs:
            from .flow import Flow
            if self.binary.function_end(address) - address > MAX_BYTES: self.cfgs[address] = BinqError('it is too large')
            else:
                try: self.cfgs[address] = Flow(self.binary, address, trust=False)
                except BinqError as exc: self.cfgs[address] = exc
        found = self.cfgs[address]
        if isinstance(found, BinqError): raise found
        return found

    def visible(self, where):
        """The address of the called function, if its code is in this file and nothing can replace it."""
        if where.is_const and where.value in self.binary.function_names: return where.value
        return None

    def name(self, where):
        if where.is_const: return self.binary.code_name(where.value)
        return where.args[0] if where.op == 'import' else None

    def reason(self, where):
        name = self.name(where)
        if name is not None: return f'the code of {short(name)} is not in this file'
        return 'a call through a pointer gets it'

    def effect(self, address, reg):
        root = (address, reg)
        if root not in self.done and root not in self.too_many: self.solve(root)
        if root in self.too_many or self.closure(root):
            e = Effect()
            e.unknown = 'too much code is involved'
            return e
        return self.done[root]

    def solve(self, root):
        table, users, todo = {root: Effect()}, {}, [root]
        while todo:
            key = todo.pop()
            needs = set()

            def get(k):
                needs.add(k)
                if k in self.done: return self.done[k]
                users.setdefault(k, set()).add(key)
                if k not in table:
                    table[k] = Effect()
                    todo.append(k)
                return table[k]
            new = One(self, *key, get).run()
            new.merge(table[key])
            self.deps[key] = needs
            if self.too_big(table):
                self.too_many.add(root)
                return
            if new.shape() != table[key].shape():
                table[key] = new
                for k in sorted(users.get(key, ()), key=str):
                    if k not in todo: todo.insert(0, k)
        self.done.update(table)

    def too_big(self, keys):
        return len(keys) > MAX_CLOSURE or sum(self.binary.function_end(a) - a for a in {a for a, _ in keys}) > MAX_BYTES

    def closure(self, root):
        """Is everything behind this question too big? The same answer, whatever was asked before."""
        if root in self.sizes: return self.sizes[root]
        seen, todo = set(), [root]
        while todo:
            k = todo.pop()
            if k in seen: continue
            seen.add(k)
            if len(seen) > MAX_CLOSURE: break
            todo += self.deps.get(k, ())
        self.sizes[root] = self.too_big(seen)
        return self.sizes[root]

    def check(self, where, reg, size):
        """(status, reason, effect) for a call that may write `size` bytes through register `reg`.

        safe       proved: it writes no more than that, and only during the call
        unsafe     it may write more, or keep the pointer
        unchecked  can't tell
        """
        inside = self.visible(where)
        if inside is None: return 'unchecked', self.reason(where), None
        e = self.effect(inside, reg)
        if e.keeps: return 'unsafe', e.keeps, e
        beyond = sorted(r for r in e.writes if r[0] < 0 or r[1] > size)
        if e.anywhere: return 'unsafe', 'it writes through the pointer at places that are not known', e
        if beyond: return 'unsafe', f'it writes bytes {beyond[0][0]} to {beyond[0][1] - 1} from the pointer', e
        if e.unknown: return 'unchecked', e.unknown, e
        return 'safe', None, e


def checker(binary):
    if 'checker' not in binary.notes: binary.notes['checker'] = Checker(binary)
    return binary.notes['checker']
