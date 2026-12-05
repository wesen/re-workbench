"""Compare the lifters with Unicorn on real instructions.

Each instruction runs once in Unicorn and once through our lifter with plain
numbers. An `unknown` answer is allowed. A wrong answer is not.
"""
from __future__ import annotations

import random
from collections import Counter

import unicorn
from unicorn import arm64_const as UA
from unicorn import x86_const as UX

from .lifters import lifter
from .macho import MachFile
from .state import CONVENTIONS, State, condition
from .values import const, walk

CODE, DATA, SIZE = 0x10000, 0x200000, 0x20000
STACK = 0x400000
ARM_REGS = [f'x{i}' for i in range(31)]
X86_REGS = ['rax', 'rbx', 'rcx', 'rdx', 'rsi', 'rdi', 'rbp', 'rsp'] + [f'r{i}' for i in range(8, 16)]


class Numbers(State):
    """A state where everything is a plain number and memory is bytes."""

    def __init__(self, conv, regs, vectors, memory, base):
        super().__init__(conv)
        self.regs = {n: const(v) for n, v in regs.items()}
        self.regs.update({n: const(v, 128) for n, v in vectors.items()})
        self.bytes, self.base = bytearray(memory), base
        self.forgot = False

    def _at(self, addr, size):
        if not addr.is_const:
            return None
        i = addr.value - self.base
        return i if 0 <= i and i + size <= len(self.bytes) else None

    def load(self, addr, w):
        i = self._at(addr, w // 8)
        if i is None:
            return self.unknown(w, 'outside')
        return const(int.from_bytes(self.bytes[i:i + w // 8], 'little'), w)

    def store(self, addr, value, w):
        from .values import resize
        value = resize(value, w)
        i = self._at(addr, w // 8)
        if i is None or not value.is_const:
            self.forgot = True
            return
        self.bytes[i:i + w // 8] = value.value.to_bytes(w // 8, 'little')

    def havoc_memory(self, why):
        self.forgot = True


def shape(insn):
    kinds = ','.join(f'{o.type}:{getattr(o, "size", 0)}' for o in insn.operands)
    names = ','.join(insn.reg_name(o.reg)[0] for o in insn.operands if o.type == 1 and insn.reg_name(o.reg))
    extra = ''
    if hasattr(insn, 'cc'):
        extra = f'{insn.cc}/{insn.writeback}/' + ','.join(f'{getattr(getattr(o, "shift", None), "type", 0)}{getattr(o, "ext", 0)}{getattr(o, "vas", 0)}'
                                                           for o in insn.operands)
    return f'{insn.mnemonic} {kinds} {names} {extra}'


def collect(binary, per_shape=3, limit=None):
    lift = lifter(binary.arch)
    start = next(s for s in binary.sections if s[2] == '__text')
    data = binary.read(start[0], start[1] - start[0])
    seen, out, pos, n = Counter(), [], 0, 0
    while pos < len(data):
        insn = lift.decode(data[pos:pos + 16], start[0] + pos)
        if insn is None:
            pos += 4 if binary.arch == 'arm64' else 1
            continue
        pos += insn.size
        n += 1
        if limit and n > limit: break
        if lift.flow(insn)[0] != 'next': continue
        s = shape(insn)
        if seen[s] < per_shape:
            seen[s] += 1
            out.append(insn)
    return out


def relocate(insn, lift):
    return lift.decode(bytes(insn.bytes), CODE)


def unicorn_for(arch):
    if arch == 'arm64':
        uc = unicorn.Uc(unicorn.UC_ARCH_ARM64, unicorn.UC_MODE_LITTLE_ENDIAN)
    else:
        uc = unicorn.Uc(unicorn.UC_ARCH_X86, unicorn.UC_MODE_64)
    uc.mem_map(CODE, 0x1000)
    uc.mem_map(DATA, SIZE)
    return uc


def ids(arch):
    if arch == 'arm64':
        regs = {n: getattr(UA, f'UC_ARM64_REG_{n.upper()}') for n in ARM_REGS}
        regs['sp'] = UA.UC_ARM64_REG_SP
        vectors = {f'v{i}': getattr(UA, f'UC_ARM64_REG_Q{i}') for i in range(32)}
        return regs, vectors, UA.UC_ARM64_REG_NZCV
    regs = {n: getattr(UX, f'UC_X86_REG_{n.upper()}') for n in X86_REGS}
    vectors = {f'xmm{i}': getattr(UX, f'UC_X86_REG_XMM{i}') for i in range(16)}
    return regs, vectors, UX.UC_X86_REG_EFLAGS


def flag_answers(arch, flags):
    if arch == 'arm64':
        n, z, c, v = flags >> 31 & 1, flags >> 30 & 1, flags >> 29 & 1, flags >> 28 & 1
        below = 1 - c
    else:
        n, z, c, v = flags >> 7 & 1, flags >> 6 & 1, flags & 1, flags >> 11 & 1
        below = c
    return {'eq': z, 'ult': below, 'ule': int(below or z), 'slt': int(n != v), 'sle': int(z or n != v), 'neg': n, 'ovf': v}


def memory_bases(insn, arch):
    out = []
    for o in insn.operands:
        if arch == 'arm64' and o.type == 3:
            out.append((insn.reg_name(o.mem.base), insn.reg_name(o.mem.index) if o.mem.index else None))
        if arch == 'x86_64' and o.type == 3:
            out.append((insn.reg_name(o.mem.base) if o.mem.base else None, insn.reg_name(o.mem.index) if o.mem.index else None))
    return out


def run(arch, insns, rounds=4, seed=1):
    rng, lift = random.Random(seed), lifter(arch)
    conv = CONVENTIONS[arch]
    uc, (regs, vectors, flagreg) = unicorn_for(arch), ids(arch)
    exact, unknown, wrong, skipped = Counter(), Counter(), [], Counter()
    for original in insns:
        insn = relocate(original, lift)
        if insn is None: continue
        for _ in range(rounds):
            small = rng.random() < .4
            start = {n: (rng.choice([0, 1, 2, 255, 256, 0x7fffffff, 0x80000000, 0xffffffff, 2**63 - 1, 2**63, 2**64 - 1, 30])
                         if small else rng.getrandbits(64)) for n in regs}
            vec = {n: rng.getrandbits(128) for n in vectors}
            for base, index in memory_bases(insn, arch):
                for n, v in ((index, rng.randrange(0, 512)), (base, DATA + SIZE // 2 + 16 * rng.randrange(0, 64))):
                    if n:
                        full = {'fp': 'x29', 'lr': 'x30'}.get(n, n)
                        full = ('x' + full[1:]) if arch == 'arm64' and full[0] == 'w' and full[1:].isdigit() else full
                        if full in start: start[full] = v
            start[conv.sp] = DATA + SIZE // 2
            if insn.mnemonic.startswith('rep'): start['rcx'] = rng.randrange(0, 30)
            memory = rng.randbytes(SIZE)
            uc.mem_write(DATA, memory)
            uc.mem_write(CODE, bytes(insn.bytes))
            for n, v in start.items(): uc.reg_write(regs[n], v)
            for n, v in vec.items(): uc.reg_write(vectors[n], v)
            flags = rng.getrandbits(4) << 28 if arch == 'arm64' else 0x202 | (rng.getrandbits(1) | rng.getrandbits(1) << 6 | rng.getrandbits(1) << 7 | rng.getrandbits(1) << 11)
            uc.reg_write(flagreg, flags)
            try:
                uc.emu_start(CODE, CODE + insn.size, count=0 if insn.mnemonic.startswith('rep') else 1)
            except unicorn.UcError as exc:
                skipped[insn.mnemonic] += 1
                continue
            s = Numbers(conv, start, vec, memory, DATA)
            s.flags = ('nzcv', flags >> 28) if arch == 'arm64' else ('bits', flags)
            s.addr = insn.address
            lift.step(insn, s)
            problems, fuzzy = [], s.forgot
            for group, table in ((regs, regs), (vectors, vectors)):
                for n, uid in table.items():
                    ours = s.regs.get(n)
                    if ours is None or not ours.is_const:
                        fuzzy = True
                        continue
                    theirs = uc.reg_read(uid)
                    if ours.value != theirs: problems.append((n, hex(ours.value), hex(theirs)))
            if not s.forgot and bytes(uc.mem_read(DATA, SIZE)) != bytes(s.bytes): problems.append(('memory',))
            if s.flags is not None:
                for code, truth in flag_answers(arch, uc.reg_read(flagreg)).items():
                    ours = condition(s.flags, code)
                    if ours.is_const:
                        if ours.value != truth: problems.append(('flag ' + code, ours.value, truth))
            if problems:
                wrong.append((insn.mnemonic, insn.op_str, bytes(insn.bytes).hex(), problems[:3]))
            elif fuzzy: unknown[insn.mnemonic] += 1
            else: exact[insn.mnemonic] += 1
    return exact, unknown, wrong, skipped
