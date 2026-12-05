"""Translate x86-64 instructions into state changes."""
from __future__ import annotations

import capstone
from capstone import x86 as X

from .values import SP0, const, extract, leaf, make, mask, resize

CONDS = {'e': 'eq', 'z': 'eq', 'ne': 'ne', 'nz': 'ne', 'b': 'ult', 'c': 'ult', 'nae': 'ult', 'ae': 'uge', 'nb': 'uge', 'nc': 'uge',
         'a': 'ugt', 'nbe': 'ugt', 'be': 'ule', 'na': 'ule', 'l': 'slt', 'nge': 'slt', 'ge': 'sge', 'nl': 'sge', 'g': 'sgt', 'nle': 'sgt',
         'le': 'sle', 'ng': 'sle', 's': 'neg', 'ns': 'pos', 'o': 'ovf', 'no': 'novf'}
FULL = {}
for _base, _names in {'rax': 'eax ax al ah', 'rbx': 'ebx bx bl bh', 'rcx': 'ecx cx cl ch', 'rdx': 'edx dx dl dh', 'rsi': 'esi si sil',
                      'rdi': 'edi di dil', 'rbp': 'ebp bp bpl', 'rsp': 'esp sp spl'}.items():
    FULL[_base] = (_base, 0, 64)
    for _n, (_lo, _w) in zip(_names.split(), [(0, 32), (0, 16), (0, 8), (8, 8)]):
        FULL[_n] = (_base, _lo, _w)
for _i in range(8, 16):
    for _suffix, _w in (('', 64), ('d', 32), ('w', 16), ('b', 8)):
        FULL[f'r{_i}{_suffix}'] = (f'r{_i}', 0, _w)
STRING = ('movs', 'stos', 'ins', 'outs', 'lods', 'scas', 'cmps')
READ_ONLY = {'div', 'idiv', 'mul', 'imul', 'bt', 'fld', 'fild', 'comisd', 'ucomisd', 'comiss', 'ucomiss', 'fadd', 'fmul', 'fsub', 'fdiv', 'ldmxcsr',
             'fldcw', 'cmp', 'test', 'push', 'jmp', 'call'}
NOPS = {'nop', 'endbr64', 'pause', 'lfence', 'mfence', 'sfence', 'prefetcht0', 'prefetchnta'}


class Lifter:
    arch = 'x86_64'

    def __init__(self):
        self.md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
        self.md.detail = True

    def decode(self, data, address):
        return next(self.md.disasm(data, address, 1), None)

    def flow(self, insn):
        m, ops = insn.mnemonic, insn.operands
        if m == 'jmp': return ('jump', ops[0].imm) if ops[0].type == X.X86_OP_IMM else ('ijump', None)
        if m == 'call': return ('call', ops[0].imm) if ops[0].type == X.X86_OP_IMM else ('icall', None)
        if m in ('ret', 'retq'): return 'ret', None
        if m in ('ud2', 'hlt', 'int3'): return 'stop', None
        if m[0] == 'j' and m[1:] in CONDS: return 'branch', ops[0].imm
        if m[0] == 'j': return 'branch', ops[0].imm
        return 'next', None

    def target(self, insn, s):
        return self.read(insn, insn.operands[0], s)

    def branch_condition(self, insn, s):
        code = CONDS.get(insn.mnemonic[1:])
        return s.condition(code) if code else s.unknown(1, insn.mnemonic)

    # --- operands --------------------------------------------------------------
    def place(self, insn, reg):
        n = insn.reg_name(reg)
        if n in FULL: return FULL[n]
        if n.startswith('xmm'): return n, 0, 128
        return None

    def holder(self, insn, reg):
        """Like place, also for a 256-bit or 512-bit register: we keep only its lowest 128 bits."""
        n = insn.reg_name(reg)
        return ('xmm' + n[3:], 0, 128) if n[:3] in ('ymm', 'zmm') else self.place(insn, reg)

    def reg(self, insn, reg, s):
        p = self.place(insn, reg)
        if p is None: return None
        name, low, w = p
        full = s.get(name, 128 if name.startswith('xmm') else 64)
        return extract(full, low, w)

    def address(self, insn, op, s):
        m = op.mem
        total = const(m.disp, 64)
        if m.segment: return s.unknown(64, 'segment address')
        if m.base:
            if insn.reg_name(m.base) == 'rip':
                total = const(m.disp + insn.address + insn.size, 64)
            else:
                base = self.reg(insn, m.base, s)
                total = make('add', 64, resize(base, 64) if base is not None else s.unknown(64, 'base'), total)
        if m.index:
            index = self.reg(insn, m.index, s)
            index = resize(index, 64) if index is not None else s.unknown(64, 'index')
            if m.scale != 1: index = make('mul', 64, index, const(m.scale, 64))
            total = make('add', 64, total, index)
        return total

    def read(self, insn, op, s, w=None):
        w = w or op.size * 8
        if op.type == X.X86_OP_IMM: return const(op.imm, w)
        if op.type == X.X86_OP_REG:
            e = self.reg(insn, op.reg, s)
            return resize(e, w) if e is not None else s.unknown(w, 'register')
        return s.load(self.address(insn, op, s), w)

    def write(self, insn, op, value, s):
        if op.type == X.X86_OP_MEM:
            w = op.size * 8
            addr = self.address(insn, op, s)
            value = resize(value, w)
            s.store(addr, value, w)
            return ((addr, value, w),)
        p = self.place(insn, op.reg)
        if p is None: return ()
        name, low, w = p
        if name.startswith('xmm'):
            s.set(name, resize(value, 128))
            return ()
        value = resize(value, w)
        if w == 64: s.set(name, value)
        elif w == 32: s.set(name, make('zext', 64, value))
        else:
            hole = make('and', 64, s.get(name), const(~(mask(w) << low), 64))
            s.set(name, make('or', 64, hole, make('shl', 64, make('zext', 64, value), const(low, 64))))
        return ()

    def step(self, insn, s):
        m, ops = insn.mnemonic, insn.operands
        if insn.prefix[0] in (0xf2, 0xf3, 0xf0) and m.split()[0] in ('rep', 'repe', 'repne', 'lock'):
            stores = self.block(insn, s)
            return self.give_up(insn, s) if stores is None else stores
        handler = getattr(self, 'op_' + m, None)
        if handler is not None:
            done = handler(insn, ops, s)
            if done is not False:
                return done or ()
        elif m in NOPS:
            return ()
        elif m.startswith('set') and m[3:] in CONDS:
            return self.write(insn, ops[0], make('zext', 8, s.condition(CONDS[m[3:]])), s)
        elif m.startswith('cmov') and m[4:] in CONDS:
            w = ops[0].size * 8
            c = s.condition(CONDS[m[4:]])
            return self.write(insn, ops[0], make('ite', w, c, self.read(insn, ops[1], s), self.read(insn, ops[0], s)), s)
        return self.give_up(insn, s)

    def block(self, insn, s):
        """A block copy or fill with a fixed, small size. None means: not handled."""
        kind, count = insn.mnemonic, s.get('rcx')
        size = {'b': 1, 'w': 2, 'd': 4, 'q': 8}.get(kind[-1])
        if kind[:-1] not in ('rep movs', 'rep stos') or size is None or not count.is_const or count.value > 64: return None
        if s.get('df') not in (leaf('reg', 64, 'df'), const(0)): return None        # it may run backwards
        stores = []
        for _ in range(count.value):
            to = s.get('rdi')
            value = s.load(s.get('rsi'), size * 8) if 'movs' in kind else s.get('rax', size * 8)
            s.store(to, value, size * 8)
            stores.append((to, value, size * 8))
            for reg in ('rdi', 'rsi') if 'movs' in kind else ('rdi',):
                s.set(reg, make('add', 64, s.get(reg), const(size)))
        s.set('rcx', const(0))
        return stores

    def op_std(self, insn, ops, s):
        s.set('df', const(1))

    def op_cld(self, insn, ops, s):
        s.set('df', const(0))

    def give_up(self, insn, s):
        """Unknown instruction: forget everything it may change.

        Capstone does not reliably say that a memory operand is written, so a
        memory operand in first place counts as written unless listed here.
        """
        read, written = insn.regs_access()
        for r in read:              # an address of a local variable may live on in a value we can't follow
            p = self.holder(insn, r)
            if p and p[0] in s.regs and s.regs[p[0]] is not SP0: s.give_away(s.regs[p[0]])
        name = insn.mnemonic.split()[-1]
        mems = [o for o in insn.operands if o.type == X.X86_OP_MEM]
        string = name.startswith(STRING) and (not insn.operands or len(mems) == 2 or name[:3] in ('ins', 'sto', 'out', 'lod', 'sca'))
        memory = string or (insn.operands and insn.operands[0].type == X.X86_OP_MEM and name not in READ_ONLY) \
            or any(o.access & capstone.CS_AC_WRITE for o in mems)
        touched = {p[0] for r in written if (p := self.holder(insn, r))}
        if insn.operands and insn.operands[0].type == X.X86_OP_REG and (p := self.holder(insn, insn.operands[0].reg)):
            touched.add(p[0])
        if name.startswith('xchg') or name.startswith('xadd') or name.startswith('cmpxchg'):
            touched |= {p[0] for o in insn.operands if o.type == X.X86_OP_REG and (p := self.holder(insn, o.reg))} | {'rax'}
        if name == 'vzeroupper': touched = set()         # the part we don't keep
        if name == 'vzeroall': touched |= {f'xmm{i}' for i in range(16)}
        if string: touched |= {'rsi', 'rdi', 'rcx'}
        if name in ('lodsb', 'lodsd', 'lodsq'): touched.add('rax')
        for reg in touched:
            s.set(reg, leaf('unknown', 128 if reg.startswith('xmm') else 64, insn.mnemonic, insn.address, reg))
        s.flags = ('unknown', insn.address)
        if memory: s.havoc_memory(insn.mnemonic)
        return ()

    # moves
    def op_mov(self, insn, ops, s):
        return self.write(insn, ops[0], self.read(insn, ops[1], s, ops[0].size * 8), s)

    op_movabs = op_mov

    def op_movzx(self, insn, ops, s):
        return self.write(insn, ops[0], make('zext', ops[0].size * 8, self.read(insn, ops[1], s)), s)

    def op_movsx(self, insn, ops, s):
        return self.write(insn, ops[0], make('sext', ops[0].size * 8, self.read(insn, ops[1], s)), s)

    def op_movsxd(self, insn, ops, s):
        return self.write(insn, ops[0], resize(self.read(insn, ops[1], s), ops[0].size * 8, True), s)

    def op_lea(self, insn, ops, s):
        return self.write(insn, ops[0], resize(self.address(insn, ops[1], s), ops[0].size * 8), s)

    def op_xchg(self, insn, ops, s):
        a, b = self.read(insn, ops[0], s), self.read(insn, ops[1], s)
        return tuple(self.write(insn, ops[0], b, s)) + tuple(self.write(insn, ops[1], a, s))

    def op_push(self, insn, ops, s):
        value = resize(self.read(insn, ops[0], s), 64, True) if ops[0].type == X.X86_OP_IMM else self.read(insn, ops[0], s)
        sp = make('add', 64, s.get('rsp'), const(-8, 64))
        s.set('rsp', sp)
        s.store(sp, value, 64)
        return ((sp, resize(value, 64), 64),)

    def op_pop(self, insn, ops, s):
        sp = s.get('rsp')
        value = s.load(sp, 64)
        s.set('rsp', make('add', 64, sp, const(8, 64)))
        return self.write(insn, ops[0], value, s)

    def op_leave(self, insn, ops, s):
        bp = s.get('rbp')
        s.set('rbp', s.load(bp, 64))
        s.set('rsp', make('add', 64, bp, const(8, 64)))

    # arithmetic
    def _binary(self, insn, ops, s, op):
        w = ops[0].size * 8
        a, b = self.read(insn, ops[0], s), self.read(insn, ops[1], s, w)
        r = make(op, w, a, b)
        if op == 'sub': s.flags = ('sub', a, b)
        elif op == 'add': s.flags = ('add', a, b, 'x86_64')
        else: s.flags = ('logic', r, 'x86_64')
        return self.write(insn, ops[0], r, s)

    def op_add(self, i, o, s): return self._binary(i, o, s, 'add')
    def op_sub(self, i, o, s): return self._binary(i, o, s, 'sub')
    def op_and(self, i, o, s): return self._binary(i, o, s, 'and')
    def op_or(self, i, o, s): return self._binary(i, o, s, 'or')
    def op_xor(self, i, o, s): return self._binary(i, o, s, 'xor')

    def op_cmp(self, insn, ops, s):
        a = self.read(insn, ops[0], s)
        s.flags = ('sub', a, self.read(insn, ops[1], s, a.w))

    def op_test(self, insn, ops, s):
        a = self.read(insn, ops[0], s)
        s.flags = ('logic', make('and', a.w, a, self.read(insn, ops[1], s, a.w)), 'x86_64')

    def op_inc(self, insn, ops, s, by=1):
        a = self.read(insn, ops[0], s)
        s.flags = ('inc', a, const(by, a.w))
        return self.write(insn, ops[0], make('add', a.w, a, const(by, a.w)), s)

    def op_dec(self, insn, ops, s): return self.op_inc(insn, ops, s, -1)

    def op_sbb(self, insn, ops, s):
        # 'sbb r, r' spreads the carry flag over the whole register
        if ops[0].type == X.X86_OP_REG == ops[1].type and ops[0].reg == ops[1].reg:
            w = ops[0].size * 8
            carry = s.condition('ult')
            s.flags = ('unknown', insn.address)
            return self.write(insn, ops[0], make('ite', w, carry, const(-1, w), const(0, w)), s)
        return False

    def op_neg(self, insn, ops, s):
        a = self.read(insn, ops[0], s)
        s.flags = ('sub', const(0, a.w), a)
        return self.write(insn, ops[0], make('neg', a.w, a), s)

    def op_not(self, insn, ops, s):
        a = self.read(insn, ops[0], s)
        return self.write(insn, ops[0], make('not', a.w, a), s)

    def op_imul(self, insn, ops, s):
        if len(ops) == 1:
            a, w = self.read(insn, ops[0], s), ops[0].size * 8
            if w not in (32, 64): return False
            b = s.get('rax', w)
            s.flags = ('unknown', insn.address)
            self._set_pair(s, w, make('mulhs', w, a, b), make('mul', w, a, b))
            return None
        w = ops[0].size * 8
        a = self.read(insn, ops[0] if len(ops) == 2 else ops[1], s)
        b = self.read(insn, ops[1] if len(ops) == 2 else ops[2], s, w)
        s.flags = ('unknown', insn.address)
        return self.write(insn, ops[0], make('mul', w, a, b), s)

    def op_mul(self, insn, ops, s):
        a, w = self.read(insn, ops[0], s), ops[0].size * 8
        if w not in (32, 64): return False
        b = s.get('rax', w)
        s.flags = ('unknown', insn.address)
        self._set_pair(s, w, make('mulhu', w, a, b), make('mul', w, a, b))

    @staticmethod
    def _set_pair(s, w, high, low):
        s.set('rdx', make('zext', 64, high))
        s.set('rax', make('zext', 64, low))

    def _shift(self, insn, ops, s, op):
        a = self.read(insn, ops[0], s)
        w = a.w
        if len(ops) == 1: n = const(1, 8)
        else: n = self.read(insn, ops[1], s, 8)
        n = make('and', 8, n, const(63 if w == 64 else 31, 8))
        if n.is_const and n.value == 0:
            return self.write(insn, ops[0], a, s)      # flags stay; 32-bit still clears the top half
        if w < 32 and not n.is_const: return False
        r = make(op, w, a, resize(n, w))
        s.flags = ('result', r) if n.is_const else ('unknown', insn.address)
        return self.write(insn, ops[0], r, s)

    def op_shl(self, i, o, s): return self._shift(i, o, s, 'shl')
    op_sal = op_shl
    def op_shr(self, i, o, s): return self._shift(i, o, s, 'lshr')
    def op_sar(self, i, o, s): return self._shift(i, o, s, 'ashr')

    def _rotate(self, insn, ops, s, left):
        if len(ops) < 2 or ops[1].type != X.X86_OP_IMM: return False
        a = self.read(insn, ops[0], s)
        n = ops[1].imm % a.w
        if n == 0: return ()
        n = n if left else a.w - n
        s.flags = ('unknown', insn.address)
        r = make('or', a.w, make('shl', a.w, a, const(n, a.w)), make('lshr', a.w, a, const(a.w - n, a.w)))
        return self.write(insn, ops[0], r, s)

    def op_rol(self, i, o, s): return self._rotate(i, o, s, True)
    def op_ror(self, i, o, s): return self._rotate(i, o, s, False)

    def op_cdq(self, insn, ops, s): s.set('rdx', make('zext', 64, make('ashr', 32, s.get('rax', 32), const(31, 32))))
    def op_cqo(self, insn, ops, s): s.set('rdx', make('ashr', 64, s.get('rax'), const(63, 64)))
    def op_cdqe(self, insn, ops, s): s.set('rax', make('sext', 64, s.get('rax', 32)))
    def op_cwde(self, insn, ops, s): s.set('rax', make('zext', 64, make('sext', 32, s.get('rax', 16))))

    # vector registers: whole moves and zero only
    def _whole(self, insn, ops, s): return self.write(insn, ops[0], self.read(insn, ops[1], s, 128), s)
    op_movaps = op_movups = op_movapd = op_movupd = op_movdqa = op_movdqu = _whole

    def _zero(self, insn, ops, s):
        if ops[1].type == X.X86_OP_REG and ops[0].reg == ops[1].reg:
            return self.write(insn, ops[0], const(0, 128), s)
        return False

    op_xorps = op_xorpd = op_pxor = _zero

    def _scalar(self, insn, ops, s, w):
        if len(ops) != 2 or ops[0].type == ops[1].type == X.X86_OP_MEM: return False
        if ops[0].type == X.X86_OP_REG and ops[1].type == X.X86_OP_REG:
            a, b = self.place(insn, ops[0].reg), self.place(insn, ops[1].reg)
            if a is None or b is None: return False
            low = make('trunc', w, self.reg(insn, ops[1].reg, s))
            hole = make('and', 128, self.reg(insn, ops[0].reg, s), const(~mask(w), 128))
            s.set(a[0], make('or', 128, hole, make('zext', 128, low)))
            return ()
        if ops[0].type == X.X86_OP_MEM:
            return self.write(insn, ops[0], self.read(insn, ops[1], s, w), s)
        return self.write(insn, ops[0], make('zext', 128, self.read(insn, ops[1], s, w)), s)

    def op_movsd(self, i, o, s): return self._scalar(i, o, s, 64)
    def op_movss(self, i, o, s): return self._scalar(i, o, s, 32)

    def _between(self, insn, ops, s, w):
        value = resize(self.read(insn, ops[1], s), w)
        if ops[0].type == X.X86_OP_REG and insn.reg_name(ops[0].reg).startswith('xmm'):
            s.set(insn.reg_name(ops[0].reg), make('zext', 128, value))
            return ()
        return self.write(insn, ops[0], value, s)

    def op_movd(self, i, o, s): return self._between(i, o, s, 32)
    def op_movq(self, i, o, s): return self._between(i, o, s, 64)

    def op_cvtsi2sd(self, insn, ops, s):
        src = self.read(insn, ops[1], s)
        hole = make('and', 128, self.reg(insn, ops[0].reg, s), const(~mask(64), 128))
        s.set(insn.reg_name(ops[0].reg), make('or', 128, hole, make('zext', 128, make('i2d', 64, resize(src, 64, True)))))

    def op_cvttsd2si(self, insn, ops, s):
        if ops[0].size != 8: return False
        return self.write(insn, ops[0], make('d2i', 64, self.read(insn, ops[1], s, 64)), s)
