"""Translate ARM64 instructions into state changes."""
from __future__ import annotations

import capstone
from capstone import arm64 as A

from .state import condition
from .values import SP0, const, extract, leaf, make, mask, resize

CONDS = {'eq': 'eq', 'ne': 'ne', 'hs': 'uge', 'cs': 'uge', 'lo': 'ult', 'cc': 'ult', 'hi': 'ugt', 'ls': 'ule', 'ge': 'sge',
         'lt': 'slt', 'gt': 'sgt', 'le': 'sle', 'mi': 'neg', 'pl': 'pos', 'vs': 'ovf', 'vc': 'novf'}
CC = {A.ARM64_CC_EQ: 'eq', A.ARM64_CC_NE: 'ne', A.ARM64_CC_HS: 'hs', A.ARM64_CC_LO: 'lo', A.ARM64_CC_HI: 'hi', A.ARM64_CC_LS: 'ls',
      A.ARM64_CC_GE: 'ge', A.ARM64_CC_LT: 'lt', A.ARM64_CC_GT: 'gt', A.ARM64_CC_LE: 'le', A.ARM64_CC_MI: 'mi', A.ARM64_CC_PL: 'pl',
      A.ARM64_CC_VS: 'vs', A.ARM64_CC_VC: 'vc'}
LOADS = {'ldr': None, 'ldur': None, 'ldrb': 8, 'ldurb': 8, 'ldrh': 16, 'ldurh': 16, 'ldrsb': -8, 'ldursb': -8, 'ldrsh': -16,
         'ldursh': -16, 'ldrsw': -32, 'ldursw': -32}
STORES = {'str': None, 'stur': None, 'strb': 8, 'sturb': 8, 'strh': 16, 'sturh': 16}
NOPS = {'nop', 'hint', 'paciasp', 'autiasp', 'pacibsp', 'autibsp', 'bti', 'dmb', 'prfm', 'xpaclri'}


def decoder():
    md = capstone.Cs(capstone.CS_ARCH_ARM64, capstone.CS_MODE_LITTLE_ENDIAN)
    md.detail = True
    return md


def reg_name(insn, reg):
    """(place, width): 'x3' 32, 'zero' 64, 'v0' 128."""
    n = insn.reg_name(reg)
    if n in ('xzr', 'wzr'): return 'zero', 64 if n[0] == 'x' else 32
    if n in ('sp', 'wsp'): return 'sp', 64 if n == 'sp' else 32
    if n == 'fp': return 'x29', 64
    if n == 'lr': return 'x30', 64
    if n[0] == 'x': return n, 64
    if n[0] == 'w': return 'x' + n[1:], 32
    sizes = {'q': 128, 'd': 64, 's': 32, 'h': 16, 'b': 8, 'v': 128}
    if n[0] in sizes and n[1:].isdigit(): return 'v' + n[1:], sizes[n[0]]
    return None, 64


class Lifter:
    arch = 'arm64'

    def __init__(self):
        self.md = decoder()

    def decode(self, data, address):
        return next(self.md.disasm(data, address, 1), None)

    def flow(self, insn):
        """How control leaves: (kind, target, condition builder)."""
        m = insn.mnemonic
        ops = insn.operands
        if m == 'b': return 'jump', ops[0].imm
        if m.startswith('b.'): return 'branch', ops[0].imm
        if m in ('cbz', 'cbnz'): return 'branch', ops[1].imm
        if m in ('tbz', 'tbnz'): return 'branch', ops[2].imm
        if m == 'bl': return 'call', ops[0].imm
        if m in ('blr', 'blraa', 'blraaz', 'blrab', 'blrabz'): return 'icall', None
        if m in ('br', 'braa', 'braaz', 'brab', 'brabz'): return 'ijump', None
        if m in ('ret', 'retab', 'retaa'): return 'ret', None
        if m in ('brk', 'udf', 'hlt'): return 'stop', None
        return 'next', None

    def target(self, insn, s):
        return self.read(insn, insn.operands[0], s)

    def branch_condition(self, insn, s):
        m = insn.mnemonic
        if m.startswith('b.'):
            return s.condition(CONDS[m[2:]])
        if m in ('cbz', 'cbnz'):
            v = self.read(insn, insn.operands[0], s)
            c = make('eq', 1, v, const(0, v.w))
            return c if m == 'cbz' else make('not', 1, c)
        v = self.read(insn, insn.operands[0], s)
        bit = extract(v, insn.operands[1].imm, 1)
        return bit if m == 'tbnz' else make('not', 1, bit)

    # --- operands --------------------------------------------------------------
    def reg(self, insn, reg, s):
        name, w = reg_name(insn, reg)
        if name is None: return s.unknown(w, 'register')
        if name == 'zero': return const(0, w)
        return s.get(name, w)

    def shifted(self, op, value):
        kind, n = op.shift.type, op.shift.value
        if kind and (n or kind not in (A.ARM64_SFT_LSL,)):
            w = value.w
            k = const(n, w)
            if kind == A.ARM64_SFT_LSL: value = make('shl', w, value, k)
            elif kind == A.ARM64_SFT_LSR: value = make('lshr', w, value, k)
            elif kind == A.ARM64_SFT_ASR: value = make('ashr', w, value, k)
            elif kind == A.ARM64_SFT_ROR and n: value = make('or', w, make('lshr', w, value, k), make('shl', w, value, const(w - n, w)))
            elif kind == A.ARM64_SFT_MSL: return None
        return value

    def extended(self, op, value, w):
        bits = {A.ARM64_EXT_UXTB: (8, 0), A.ARM64_EXT_UXTH: (16, 0), A.ARM64_EXT_UXTW: (32, 0), A.ARM64_EXT_UXTX: (64, 0),
                A.ARM64_EXT_SXTB: (8, 1), A.ARM64_EXT_SXTH: (16, 1), A.ARM64_EXT_SXTW: (32, 1), A.ARM64_EXT_SXTX: (64, 1)}[op.ext]
        size = min(bits[0], value.w)
        return resize(make('trunc', size, value), w, sign=bool(bits[1]))

    def read(self, insn, op, s, w=None):
        if op.type == A.ARM64_OP_IMM:
            value = const(op.imm, w or 64)
        elif op.type == A.ARM64_OP_REG:
            value = self.reg(insn, op.reg, s)
            if op.vas or op.vector_index >= 0:
                return s.unknown(w or value.w, 'vector lane')
            if op.ext:
                value = self.extended(op, value, w or value.w)
                if op.shift.type and op.shift.value:
                    value = make('shl', value.w, value, const(op.shift.value, value.w))
                return value
            if w and value.w != w:
                value = resize(value, w)
        elif op.type == A.ARM64_OP_FP:
            return s.unknown(w or 64, 'float constant')
        else:
            return s.unknown(w or 64, 'operand')
        shifted = self.shifted(op, value)
        return shifted if shifted is not None else s.unknown(value.w, 'operand')

    def write(self, insn, op, value, s):
        name, w = reg_name(insn, op.reg)
        if name is None or name == 'zero': return
        if op.vas or op.vector_index >= 0:
            s.set(name, s.unknown(128, 'vector lane'))
            return
        s.set(name, resize(resize(value, w), 128 if name[0] == 'v' else 64))

    def address(self, insn, op, s):
        base = self.reg(insn, op.mem.base, s)
        addr = base
        if op.mem.index:
            index = self.reg(insn, op.mem.index, s)
            index = self.extended(op, index, 64) if op.ext else resize(index, 64)
            if op.shift.type and op.shift.value:
                index = make('shl', 64, index, const(op.shift.value, 64))
            addr = make('add', 64, addr, index)
        if op.mem.disp:
            addr = make('add', 64, addr, const(op.mem.disp, 64))
        return base, addr

    def memory(self, insn, ops, at, s):
        """Address of a memory operand, plus the base update for pre/post indexing."""
        op = ops[at]
        base, addr = self.address(insn, op, s)
        name, _ = reg_name(insn, op.mem.base)
        if insn.writeback:
            if len(ops) > at + 1:            # post: use the base, then add
                after = ops[at + 1]
                step = const(after.imm, 64) if after.type == A.ARM64_OP_IMM else self.reg(insn, after.reg, s)
                return base, (name, make('add', 64, base, step))
            return addr, (name, addr)
        return addr, None

    # --- instructions ---------------------------------------------------------------
    def step(self, insn, s):
        """Apply one non-control instruction. Returns a store (addr, value, w) list."""
        m, ops = insn.mnemonic, insn.operands
        handler = getattr(self, 'op_' + m.replace('.', '_'), None)
        if handler is not None:
            done = handler(insn, ops, s)
            if done is not False:
                return done or ()
        elif m in LOADS:
            size = LOADS[m]
            name, w = reg_name(insn, ops[0].reg)
            if ops[1].type == A.ARM64_OP_IMM:            # literal
                addr, after = const(ops[1].imm, 64), None
            else:
                addr, after = self.memory(insn, ops, 1, s)
            bits = abs(size) if size else w
            value = s.load(addr, bits)
            if after: s.set(*after)
            self.write(insn, ops[0], resize(value, w, sign=bool(size and size < 0)), s)
            return ()
        elif m in STORES:
            name, w = reg_name(insn, ops[0].reg)
            bits = STORES[m] or w
            value = resize(self.reg(insn, ops[0].reg, s), bits)
            addr, after = self.memory(insn, ops, 1, s)
            s.store(addr, value, bits)
            if after: s.set(*after)
            return ((addr, value, bits),)
        elif m in ('ldp', 'ldpsw', 'ldnp'):
            name, w = reg_name(insn, ops[0].reg)
            bits = 32 if m == 'ldpsw' else w
            addr, after = self.memory(insn, ops, 2, s)
            a = s.load(addr, bits)
            b = s.load(make('add', 64, addr, const(bits // 8, 64)), bits)
            if after: s.set(*after)
            self.write(insn, ops[0], resize(a, w, m == 'ldpsw'), s)
            self.write(insn, ops[1], resize(b, w, m == 'ldpsw'), s)
            return ()
        elif m in ('stp', 'stnp'):
            name, w = reg_name(insn, ops[0].reg)
            x, y = self.reg(insn, ops[0].reg, s), self.reg(insn, ops[1].reg, s)
            addr, after = self.memory(insn, ops, 2, s)
            second = make('add', 64, addr, const(w // 8, 64))
            s.store(addr, x, w)
            s.store(second, y, w)
            if after: s.set(*after)
            return ((addr, resize(x, w), w), (second, resize(y, w), w))
        elif m in NOPS:
            return ()
        return self.give_up(insn, s)

    def give_up(self, insn, s):
        """Unknown instruction: forget everything it may change."""
        read, written = insn.regs_access()
        for r in read:              # an address of a local variable may live on in a value we can't follow
            name, w = reg_name(insn, r)
            if name and name in s.regs and s.regs[name] is not SP0: s.give_away(s.regs[name])
        memory = False
        for op in insn.operands:
            if op.type == A.ARM64_OP_MEM:
                memory = memory or bool(op.access & capstone.CS_AC_WRITE) or insn.mnemonic.startswith('st')
        for r in written:
            name, w = reg_name(insn, r)
            if name and name != 'zero':
                s.set(name, leaf('unknown', 128 if name[0] == 'v' else 64, insn.mnemonic, insn.address, name))
        # capstone does not list every register for vector loads such as ld4
        if insn.mnemonic.startswith('ld'):
            for op in insn.operands:
                if op.type == A.ARM64_OP_REG:
                    name, w = reg_name(insn, op.reg)
                    if name and name != 'zero':
                        s.set(name, leaf('unknown', 128 if name[0] == 'v' else 64, insn.mnemonic, insn.address, name))
        if insn.writeback:
            for op in insn.operands:
                if op.type == A.ARM64_OP_MEM:
                    name, _ = reg_name(insn, op.mem.base)
                    s.set(name, leaf('unknown', 64, insn.mnemonic, insn.address, name))
        if insn.operands and insn.operands[0].type == A.ARM64_OP_REG:
            name, w = reg_name(insn, insn.operands[0].reg)
            if name and name != 'zero':
                s.set(name, leaf('unknown', 128 if name[0] == 'v' else 64, insn.mnemonic, insn.address, name))
        if insn.update_flags or insn.mnemonic.startswith(('fcmp', 'fccmp')):
            s.flags = ('unknown', insn.address)
        if memory or insn.mnemonic.startswith('st'):
            s.havoc_memory(insn.mnemonic)
        return ()

    # moves
    def op_mov(self, insn, ops, s):
        name, w = reg_name(insn, ops[0].reg)
        if ops[0].vas or ops[0].vector_index >= 0 or ops[1].vector_index >= 0:
            if ops[0].vas and ops[1].type == A.ARM64_OP_REG and ops[1].vector_index < 0 and ops[0].vector_index < 0 and ops[0].vas == A.ARM64_VAS_16B:
                s.set(name, self.reg(insn, ops[1].reg, s))
                return
            return False
        self.write(insn, ops[0], self.read(insn, ops[1], s, w), s)

    def op_movz(self, insn, ops, s): return self.op_mov(insn, ops, s)

    def op_movn(self, insn, ops, s):
        name, w = reg_name(insn, ops[0].reg)
        self.write(insn, ops[0], make('not', w, self.read(insn, ops[1], s, w)), s)

    def op_movk(self, insn, ops, s):
        name, w = reg_name(insn, ops[0].reg)
        shift = ops[1].shift.value
        old = self.reg(insn, ops[0].reg, s)
        keep = make('and', w, old, const(~(0xffff << shift), w))
        self.write(insn, ops[0], make('or', w, keep, const(ops[1].imm << shift, w)), s)

    def op_movi(self, insn, ops, s):
        if ops[1].type == A.ARM64_OP_IMM and ops[1].imm == 0:
            name, _ = reg_name(insn, ops[0].reg)
            s.set(name, const(0, 128))
            return
        return False

    def op_fmov(self, insn, ops, s):
        a, b = reg_name(insn, ops[0].reg), None
        if ops[1].type != A.ARM64_OP_REG or ops[0].vas or ops[1].vas or ops[0].vector_index >= 0 or ops[1].vector_index >= 0: return False
        self.write(insn, ops[0], resize(self.reg(insn, ops[1].reg, s), a[1]), s)

    def op_adr(self, insn, ops, s): self.write(insn, ops[0], const(ops[1].imm, 64), s)
    def op_adrp(self, insn, ops, s): self.write(insn, ops[0], const(ops[1].imm, 64), s)

    # arithmetic
    def _binary(self, insn, ops, s, op, flags=None, invert=False):
        if len(ops) < 3 or ops[0].vas: return False
        name, w = reg_name(insn, ops[0].reg)
        if name and name[0] == 'v': return False
        a = self.read(insn, ops[1], s, w)
        b = self.read(insn, ops[2], s, w)
        if invert: b = make('not', w, b)
        r = make(op, w, a, b)
        if flags == 'arith': s.flags = ('sub', a, b) if op == 'sub' else ('add', a, b, 'arm64')
        elif flags == 'logic': s.flags = ('logic', r, 'arm64')
        self.write(insn, ops[0], r, s)

    def op_add(self, i, o, s): return self._binary(i, o, s, 'add')
    def op_adds(self, i, o, s): return self._binary(i, o, s, 'add', 'arith')
    def op_sub(self, i, o, s): return self._binary(i, o, s, 'sub')
    def op_subs(self, i, o, s): return self._binary(i, o, s, 'sub', 'arith')
    def op_and(self, i, o, s): return self._binary(i, o, s, 'and')
    def op_ands(self, i, o, s): return self._binary(i, o, s, 'and', 'logic')
    def op_orr(self, i, o, s): return self._binary(i, o, s, 'or')
    def op_eor(self, i, o, s): return self._binary(i, o, s, 'xor')
    def op_bic(self, i, o, s): return self._binary(i, o, s, 'and', invert=True)
    def op_bics(self, i, o, s): return self._binary(i, o, s, 'and', 'logic', invert=True)
    def op_orn(self, i, o, s): return self._binary(i, o, s, 'or', invert=True)
    def op_eon(self, i, o, s): return self._binary(i, o, s, 'xor', invert=True)
    def op_mul(self, i, o, s): return self._binary(i, o, s, 'mul')
    def op_udiv(self, i, o, s): return self._binary(i, o, s, 'udiv')
    def op_sdiv(self, i, o, s): return self._binary(i, o, s, 'sdiv')

    def op_neg(self, insn, ops, s, flags=False):
        if ops[0].vas: return False
        name, w = reg_name(insn, ops[0].reg)
        if name[0] == 'v': return False
        b = self.read(insn, ops[1], s, w)
        if flags: s.flags = ('sub', const(0, w), b)
        self.write(insn, ops[0], make('neg', w, b), s)

    def op_negs(self, i, o, s): return self.op_neg(i, o, s, True)

    def op_mvn(self, insn, ops, s):
        if ops[0].vas: return False
        name, w = reg_name(insn, ops[0].reg)
        self.write(insn, ops[0], make('not', w, self.read(insn, ops[1], s, w)), s)

    def _compare(self, insn, ops, s, op):
        name, w = reg_name(insn, ops[0].reg)
        if name and name[0] == 'v': return False
        a, b = self.read(insn, ops[0], s, w), self.read(insn, ops[1], s, w)
        if op == 'sub': s.flags = ('sub', a, b)
        elif op == 'add': s.flags = ('add', a, b, 'arm64')
        else: s.flags = ('logic', make('and', w, a, b), 'arm64')

    def op_cmp(self, i, o, s): return self._compare(i, o, s, 'sub')
    def op_cmn(self, i, o, s): return self._compare(i, o, s, 'add')
    def op_tst(self, i, o, s): return self._compare(i, o, s, 'and')

    def _ccompare(self, insn, ops, s, op):
        w = reg_name(insn, ops[0].reg)[1]
        a, b = self.read(insn, ops[0], s, w), self.read(insn, ops[1], s, w)
        when = s.condition(CONDS[CC[insn.cc]]) if insn.cc in CC else s.unknown(1, 'cc')
        new = ('sub', a, b) if op == 'sub' else ('add', a, b, 'arm64')
        s.flags = ('ite', when, new, ('nzcv', ops[2].imm))

    def op_ccmp(self, i, o, s): return self._ccompare(i, o, s, 'sub')
    def op_ccmn(self, i, o, s): return self._ccompare(i, o, s, 'add')

    def _madd(self, insn, ops, s, op):
        w = reg_name(insn, ops[0].reg)[1]
        a, b, c = (self.read(insn, o, s, w) for o in ops[1:4])
        self.write(insn, ops[0], make(op, w, c, make('mul', w, a, b)), s)

    def op_madd(self, i, o, s): return self._madd(i, o, s, 'add')
    def op_msub(self, i, o, s): return self._madd(i, o, s, 'sub')

    def op_mneg(self, insn, ops, s):
        w = reg_name(insn, ops[0].reg)[1]
        self.write(insn, ops[0], make('neg', w, make('mul', w, self.read(insn, ops[1], s, w), self.read(insn, ops[2], s, w))), s)

    def _wide(self, insn, ops, s, sign, acc=None):
        a, b = (resize(self.reg(insn, o.reg, s), 64, sign) for o in ops[1:3])
        r = make('mul', 64, a, b)
        if acc: r = make(acc, 64, self.reg(insn, ops[3].reg, s), r)
        self.write(insn, ops[0], r, s)

    def _vec(self, ops): return any(o.type == A.ARM64_OP_REG and (o.vas or o.vector_index >= 0) for o in ops)
    def op_smull(self, i, o, s): return False if self._vec(o) else self._wide(i, o, s, True)
    def op_umull(self, i, o, s): return False if self._vec(o) else self._wide(i, o, s, False)
    def op_smaddl(self, i, o, s): return self._wide(i, o, s, True, 'add')
    def op_umaddl(self, i, o, s): return self._wide(i, o, s, False, 'add')
    def op_smsubl(self, i, o, s): return self._wide(i, o, s, True, 'sub')
    def op_umsubl(self, i, o, s): return self._wide(i, o, s, False, 'sub')

    def op_umulh(self, insn, ops, s):
        self.write(insn, ops[0], make('mulhu', 64, self.reg(insn, ops[1].reg, s), self.reg(insn, ops[2].reg, s)), s)

    def op_smulh(self, insn, ops, s):
        self.write(insn, ops[0], make('mulhs', 64, self.reg(insn, ops[1].reg, s), self.reg(insn, ops[2].reg, s)), s)

    # shifts and fields
    def _shift(self, insn, ops, s, op):
        if ops[0].vas: return False
        name, w = reg_name(insn, ops[0].reg)
        if name[0] == 'v': return False
        a, n = self.read(insn, ops[1], s, w), self.read(insn, ops[2], s, w)
        n = make('and', w, n, const(w - 1, w))
        self.write(insn, ops[0], make(op, w, a, n), s)

    def op_lsl(self, i, o, s): return self._shift(i, o, s, 'shl')
    def op_lsr(self, i, o, s): return self._shift(i, o, s, 'lshr')
    def op_asr(self, i, o, s): return self._shift(i, o, s, 'ashr')

    def op_ror(self, insn, ops, s):
        if ops[0].vas or ops[2].type != A.ARM64_OP_IMM: return False
        w = reg_name(insn, ops[0].reg)[1]
        a, n = self.read(insn, ops[1], s, w), ops[2].imm % w
        r = a if n == 0 else make('or', w, make('lshr', w, a, const(n, w)), make('shl', w, a, const(w - n, w)))
        self.write(insn, ops[0], r, s)

    def op_extr(self, insn, ops, s):
        w = reg_name(insn, ops[0].reg)[1]
        hi, lo, n = self.reg(insn, ops[1].reg, s), self.reg(insn, ops[2].reg, s), ops[3].imm
        r = lo if n == 0 else make('or', w, make('lshr', w, lo, const(n, w)), make('shl', w, hi, const(w - n, w)))
        self.write(insn, ops[0], r, s)

    def _extend(self, insn, ops, s, bits, sign):
        if ops[0].vas: return False
        w = reg_name(insn, ops[0].reg)[1]
        v = make('trunc', bits, self.reg(insn, ops[1].reg, s))
        self.write(insn, ops[0], resize(v, w, sign), s)

    def op_uxtb(self, i, o, s): return self._extend(i, o, s, 8, False)
    def op_uxth(self, i, o, s): return self._extend(i, o, s, 16, False)
    def op_uxtw(self, i, o, s): return self._extend(i, o, s, 32, False)
    def op_sxtb(self, i, o, s): return self._extend(i, o, s, 8, True)
    def op_sxth(self, i, o, s): return self._extend(i, o, s, 16, True)
    def op_sxtw(self, i, o, s): return self._extend(i, o, s, 32, True)

    def _field(self, insn, ops, s, sign):
        w = reg_name(insn, ops[0].reg)[1]
        low, width = ops[2].imm, ops[3].imm
        self.write(insn, ops[0], resize(extract(self.reg(insn, ops[1].reg, s), low, width), w, sign), s)

    def op_ubfx(self, i, o, s): return self._field(i, o, s, False)
    def op_sbfx(self, i, o, s): return self._field(i, o, s, True)

    def _field_up(self, insn, ops, s, sign):
        w = reg_name(insn, ops[0].reg)[1]
        up, width = ops[2].imm, ops[3].imm
        v = resize(make('trunc', width, self.reg(insn, ops[1].reg, s)), w, sign)
        self.write(insn, ops[0], make('shl', w, v, const(up, w)), s)

    def op_ubfiz(self, i, o, s): return self._field_up(i, o, s, False)
    def op_sbfiz(self, i, o, s): return self._field_up(i, o, s, True)

    def _insert(self, insn, ops, s, value, at, width):
        w = reg_name(insn, ops[0].reg)[1]
        hole = make('and', w, self.reg(insn, ops[0].reg, s), const(~(mask(width) << at), w))
        self.write(insn, ops[0], make('or', w, hole, make('shl', w, resize(value, w), const(at, w))), s)

    def op_bfi(self, insn, ops, s):
        self._insert(insn, ops, s, make('trunc', ops[3].imm, self.reg(insn, ops[1].reg, s)), ops[2].imm, ops[3].imm)

    def op_bfxil(self, insn, ops, s):
        self._insert(insn, ops, s, extract(self.reg(insn, ops[1].reg, s), ops[2].imm, ops[3].imm), 0, ops[3].imm)

    # choices
    def _choose(self, insn, ops, s, change):
        w = reg_name(insn, ops[0].reg)[1]
        c = s.condition(CONDS[CC[insn.cc]])
        a, b = self.reg(insn, ops[1].reg, s), self.reg(insn, ops[2].reg, s)
        self.write(insn, ops[0], make('ite', w, c, a, change(b, w)), s)

    def op_csel(self, i, o, s): return self._choose(i, o, s, lambda b, w: b)
    def op_csinc(self, i, o, s): return self._choose(i, o, s, lambda b, w: make('add', w, b, const(1, w)))
    def op_csinv(self, i, o, s): return self._choose(i, o, s, lambda b, w: make('not', w, b))
    def op_csneg(self, i, o, s): return self._choose(i, o, s, lambda b, w: make('neg', w, b))

    def _set_if(self, insn, ops, s, yes):
        w = reg_name(insn, ops[0].reg)[1]
        self.write(insn, ops[0], make('ite', w, s.condition(CONDS[CC[insn.cc]]), const(yes, w), const(0, w)), s)

    def op_cset(self, i, o, s): return self._set_if(i, o, s, 1)
    def op_csetm(self, i, o, s): return self._set_if(i, o, s, -1)

    def _change_if(self, insn, ops, s, change):
        w = reg_name(insn, ops[0].reg)[1]
        a = self.reg(insn, ops[1].reg, s)
        self.write(insn, ops[0], make('ite', w, s.condition(CONDS[CC[insn.cc]]), change(a, w), a), s)

    def op_cinc(self, i, o, s): return self._change_if(i, o, s, lambda a, w: make('add', w, a, const(1, w)))
    def op_cinv(self, i, o, s): return self._change_if(i, o, s, lambda a, w: make('not', w, a))
    def op_cneg(self, i, o, s): return self._change_if(i, o, s, lambda a, w: make('neg', w, a))

    def op_scvtf(self, insn, ops, s):
        if self._vec(ops) or len(ops) != 2: return False
        name, w = reg_name(insn, ops[0].reg)
        src = self.reg(insn, ops[1].reg, s)
        if w != 64 or reg_name(insn, ops[1].reg)[0][0] == 'v': return False
        self.write(insn, ops[0], make('i2d', 64, resize(src, 64, True)), s)

    def op_fcvtzs(self, insn, ops, s):
        if self._vec(ops) or len(ops) != 2: return False
        src, sw = reg_name(insn, ops[1].reg)
        name, w = reg_name(insn, ops[0].reg)
        if sw != 64 or w != 64 or name[0] == 'v': return False
        self.write(insn, ops[0], make('d2i', 64, self.reg(insn, ops[1].reg, s)), s)
