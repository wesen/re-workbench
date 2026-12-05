"""Cross-references for a whole binary: who calls what, and who refers to which data.

A quick sweep over every function's instructions with Capstone: direct calls
(and tail jumps to other functions), calls through import slots, and
addresses formed in code (rip-relative on x86_64, adrp + add/ldr on arm64).
It is what Binary Ninja's cross-references give; binq's full analysis then
runs only on the functions that matter.
"""
from __future__ import annotations

import bisect
from dataclasses import dataclass, field

import capstone


@dataclass
class Site:
    fn: int            # function that contains the instruction
    at: int            # instruction address
    target: int | None
    name: str | None   # readable name of the target, if known
    kind: str          # 'call', 'tail', 'icall' (through a register or memory, not an import)


@dataclass
class Index:
    binary: object
    calls: dict = field(default_factory=dict)       # fn -> [Site]
    refs: dict = field(default_factory=dict)        # fn -> [(at, address)]
    by_target: dict = field(default_factory=dict)   # name or address -> [Site]
    by_address: dict = field(default_factory=dict)  # data address -> [(fn, at)]

    def callers(self, name=None, address=None):
        out = []
        if name is not None: out += self.by_target.get(name, [])
        if address is not None: out += self.by_target.get(address, [])
        seen, unique = set(), []
        for s in out:
            if (s.fn, s.at) not in seen:
                seen.add((s.fn, s.at))
                unique.append(s)
        return unique

    def callees(self, fn):
        return self.calls.get(fn, [])

    def referrers(self, address):
        return self.by_address.get(address, [])


def disassembler(arch):
    md = capstone.Cs(*((capstone.CS_ARCH_X86, capstone.CS_MODE_64) if arch == 'x86_64' else (capstone.CS_ARCH_ARM64, capstone.CS_MODE_ARM)))
    md.detail = True
    md.skipdata = True
    return md


def build(binary):
    if 'index' in binary.notes: return binary.notes['index']
    idx = Index(binary)
    md = disassembler(binary.arch)
    starts = set(binary.functions)
    for fn in binary.functions:
        end = binary.function_end(fn)
        try:
            code = binary.read(fn, end - fn)
        except Exception:
            continue
        sites, refs = [], []
        pages = {}
        for insn in md.disasm(code, fn):
            if insn.id == 0: continue          # skipped data
            if binary.arch == 'x86_64':
                _x86(binary, idx, insn, fn, starts, sites, refs)
            else:
                _arm64(binary, insn, fn, starts, sites, refs, pages)
        idx.calls[fn] = sites
        idx.refs[fn] = refs
        for s in sites:
            if s.name: idx.by_target.setdefault(s.name, []).append(s)
            if s.target is not None: idx.by_target.setdefault(s.target, []).append(s)
        for at, address in refs:
            idx.by_address.setdefault(address, []).append((fn, at))
    binary.notes['index'] = idx
    return idx


def _name(binary, target):
    return binary.code_name(target) if target is not None else None


def _x86(binary, idx, insn, fn, starts, sites, refs):
    x86 = capstone.x86
    group_call = insn.group(capstone.CS_GRP_CALL)
    group_jump = insn.group(capstone.CS_GRP_JUMP)
    if (group_call or (group_jump and insn.mnemonic == 'jmp')) and insn.operands:
        op = insn.operands[0]
        if op.type == x86.X86_OP_IMM:
            target = op.imm
            if group_call:
                sites.append(Site(fn, insn.address, target, _name(binary, target), 'call'))
            elif target in starts and target != fn or target in binary.stubs:
                sites.append(Site(fn, insn.address, target, _name(binary, target), 'tail'))
            return
        if op.type == x86.X86_OP_MEM and op.mem.base == x86.X86_REG_RIP:
            slot = insn.address + insn.size + op.mem.disp
            name = binary.pointer_imports.get(slot)
            if name:
                sites.append(Site(fn, insn.address, None, name, 'call' if group_call else 'tail'))
                return
        if group_call:
            sites.append(Site(fn, insn.address, None, None, 'icall'))
        return
    for op in insn.operands:
        if op.type == x86.X86_OP_MEM and op.mem.base == x86.X86_REG_RIP:
            refs.append((insn.address, insn.address + insn.size + op.mem.disp))


def _arm64(binary, insn, fn, starts, sites, refs, pages):
    a64 = capstone.arm64
    m = insn.mnemonic
    if m in ('bl', 'b') and insn.operands and insn.operands[0].type == a64.ARM64_OP_IMM:
        target = insn.operands[0].imm
        if m == 'bl':
            sites.append(Site(fn, insn.address, target, _name(binary, target), 'call'))
        elif (target in starts and target != fn) or target in binary.stubs:
            sites.append(Site(fn, insn.address, target, _name(binary, target), 'tail'))
        return
    if m in ('blr', 'blraa', 'blraaz', 'blrab', 'blrabz'):
        sites.append(Site(fn, insn.address, None, None, 'icall'))
        return
    if m == 'adrp' and len(insn.operands) == 2:
        pages[insn.operands[0].reg] = insn.operands[1].imm
        return
    if m == 'adr' and len(insn.operands) == 2:
        refs.append((insn.address, insn.operands[1].imm))
        return
    if m == 'add' and len(insn.operands) == 3 and insn.operands[1].type == a64.ARM64_OP_REG and insn.operands[1].reg in pages \
            and insn.operands[2].type == a64.ARM64_OP_IMM:
        refs.append((insn.address, pages[insn.operands[1].reg] + insn.operands[2].imm))
        return
    for op in insn.operands:
        if op.type == a64.ARM64_OP_MEM and op.mem.base in pages:
            address = pages[op.mem.base] + op.mem.disp
            name = binary.pointer_imports.get(address)
            if not name: refs.append((insn.address, address))


def containing(binary, address):
    """Start of the function that holds `address`, or None."""
    i = bisect.bisect_right(binary.functions, address) - 1
    if i < 0: return None
    start = binary.functions[i]
    return start if address < binary.function_end(start) else None
