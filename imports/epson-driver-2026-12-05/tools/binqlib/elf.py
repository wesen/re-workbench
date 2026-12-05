"""Linux program files (ELF), read the same way as Mac ones.

ElfFile and ElfBinary give the analysis the same small interface as MachFile
and Binary: bytes by address, sections, symbols, functions, calls to other
libraries (PLT entries and GOT slots) and strings. x86_64 and arm64 programs
use the same calling rules on Linux as on macOS for whole numbers and
pointers, so the lifters and the explorer work unchanged.
"""
from __future__ import annotations

import bisect
import hashlib
import struct
import subprocess
from functools import cached_property
from pathlib import Path

import lief

from .errors import BinqError
from .macho import Binary, MachFile

ARCHS = {'x86_64': 'X86_64', 'arm64': 'AARCH64'}
READONLY = {'.text', '.rodata', '.plt', '.plt.sec', '.plt.got', '.eh_frame', '.eh_frame_hdr', '.data.rel.ro', '.got', '.init_array', '.fini_array'}
CODE = ('.text',)
SLOT_RELOCATIONS = {'JUMP_SLOT', 'GLOB_DAT', 'X86_64_JUMP_SLOT', 'X86_64_GLOB_DAT', 'AARCH64_JUMP_SLOT', 'AARCH64_GLOB_DAT'}


def is_elf(path):
    with open(path, 'rb') as f:
        return f.read(4) == b'\x7fELF'


def demangle_plain(names):
    """Readable C++ names for ELF symbols, which have no extra leading '_'."""
    names = list(names)
    if not names: return []
    try:
        out = subprocess.run(['c++filt'], input='\n'.join(names) + '\n', text=True, capture_output=True, check=True).stdout
    except OSError as exc:
        raise BinqError('c++filt is needed to read C++ names', 'Install binutils or the Xcode command line tools') from exc
    return out.split('\n')[:len(names)]


class ElfFile(MachFile):
    def __init__(self, path):
        self.path = Path(path)
        image = lief.ELF.parse(str(path))
        if image is None:
            raise BinqError(f'{path} is not a Linux program file')
        self.sha256 = hashlib.sha256(self.path.read_bytes()).hexdigest()
        machine = str(image.header.machine_type).rsplit('.', 1)[-1]
        name = next((n for n, tag in ARCHS.items() if tag == machine), None)
        if name is None:
            raise BinqError(f'{self.path.name} is for {machine}, which binq does not read', 'It reads x86_64 and arm64')
        self.slices = {name: image}
        self._fat = None
        self._opened = {}

    def arch(self, name=None):
        name = name or next(iter(self.slices))
        if name not in self.slices:
            raise BinqError(f"{self.path.name} has no '{name}' version", 'It has: ' + ', '.join(self.slices))
        if name not in self._opened:
            self._opened[name] = ElfBinary(self, name, self.slices[name])
        return self._opened[name]


class ElfBinary(Binary):
    format = 'elf'

    def __init__(self, file, arch, image):
        self.file, self.arch, self.image = file, arch, image
        self.sections = [(s.virtual_address, s.virtual_address + s.size, s.name, '', s) for s in image.sections
                         if s.virtual_address and s.size]
        self.segments = []
        for s in image.segments:
            if str(s.type).endswith('LOAD') and s.virtual_size:
                self.segments.append((s.virtual_address, s.virtual_address + s.virtual_size, '', bytes(s.content)))
        self.chained_addresses, self.chained_imports = {}, {}
        self.flow_cache, self.notes = {}, {}

    def constant(self, address, size):
        if self.section_at(address) in READONLY and self.mapped(address + size - 1):
            if address in self.pointer_imports:
                return None
            return self.read(address, size)
        return None

    # --- names ---------------------------------------------------------------
    @cached_property
    def raw_symbols(self):
        out = {}
        for s in self.image.symbols:
            if s.name and s.value and s.shndx != 0 and str(s.type).rsplit('.', 1)[-1] in ('FUNC', 'OBJECT', 'NOTYPE'):
                out.setdefault(s.value, []).append(s.name)
        return out

    @cached_property
    def names(self):
        pairs = [(a, n) for a, ns in self.raw_symbols.items() for n in ns]
        out = {}
        for (address, _), name in zip(pairs, demangle_plain(n for _, n in pairs)):
            out.setdefault(address, name)
        main = self.main_address
        if main is not None: out.setdefault(main, 'main')
        out.setdefault(self.image.entrypoint, '_start')
        return out

    @cached_property
    def main_address(self):
        """main in a stripped program: the pointer _start passes to __libc_start_main (in rdi on x86-64)."""
        if self.arch != 'x86_64': return None
        import capstone
        md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
        md.detail = True
        entry = self.image.entrypoint
        data = self.read(entry, 64) or b''
        rdi = None
        for insn in md.disasm(data, entry):
            ops = insn.operands
            if insn.mnemonic in ('lea', 'mov') and len(ops) == 2 and ops[0].type == capstone.x86.X86_OP_REG and insn.reg_name(ops[0].reg) == 'rdi':
                if ops[1].type == capstone.x86.X86_OP_MEM and ops[1].mem.base == capstone.x86.X86_REG_RIP and insn.mnemonic == 'lea':
                    rdi = insn.address + insn.size + ops[1].mem.disp
                elif ops[1].type == capstone.x86.X86_OP_IMM:
                    rdi = ops[1].imm
            if insn.mnemonic == 'call':
                return rdi
        return None

    @cached_property
    def discovered(self):
        """Function starts in a stripped file: .eh_frame records (through LIEF), main, targets of direct calls, and
        code addresses taken as pointers (lea reg, [rip + x] in the code; relative relocations in tables of data)."""
        found = set()
        try:
            found |= {f.address for f in self.image.functions if f.address}
        except Exception:
            pass
        if self.main_address: found.add(self.main_address)
        text = [(start, end) for start, end, name, _, _ in self.sections if name == '.text']
        inside = lambda a: any(lo <= a < hi for lo, hi in text)
        if self.arch == 'x86_64':
            import capstone
            md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
            md.skipdata = True
            for start, end in text:
                for address, size, mnemonic, op in md.disasm_lite(self.read(start, end - start), start):
                    if mnemonic == 'call' and op.startswith('0x'):
                        target = int(op, 16)
                        if start <= target < end: found.add(target)
                    elif mnemonic == 'lea' and '[rip + 0x' in op:
                        target = address + size + int(op.split('[rip + ')[1].rstrip(']'), 16)
                        if start <= target < end: found.add(target)
            try:
                for r in self.image.relocations:
                    if str(r.type).endswith('RELATIVE') and inside(r.addend): found.add(r.addend)
            except Exception:
                pass
        return found

    @cached_property
    def functions(self):
        code = [s for s in self.sections if s[2] in CODE]
        if not code: raise BinqError(f'{self.file.path.name} has no .text section')
        funcs = {s.value for s in self.image.symbols if s.value and str(s.type).endswith('FUNC') and s.shndx != 0}
        entry = self.image.entrypoint
        funcs.add(entry)
        funcs |= self.discovered
        return sorted(a for a in funcs if any(lo <= a < hi for lo, hi, *_ in code))

    @cached_property
    def text_end(self):
        return next(s for s in self.sections if s[2] == '.text')[1]

    def function_end(self, start):
        i = bisect.bisect_right(self.functions, start)
        nxt = self.functions[i] if i < len(self.functions) else self.text_end
        return min(nxt, self.text_end)

    # --- calls to other libraries ---------------------------------------------------
    @cached_property
    def pointer_imports(self):
        """address of a GOT slot -> imported name."""
        found = []
        for r in self.image.relocations:
            if not r.has_symbol or not r.symbol.name: continue
            kind = str(r.type).rsplit('.', 1)[-1]
            pointer = kind in ('X86_64_64', 'AARCH64_ABS64') and not r.symbol.value       # e.g. __cxa_pure_virtual in a vtable
            if kind in SLOT_RELOCATIONS or kind.endswith('JUMP_SLOT') or kind.endswith('GLOB_DAT') or pointer:
                found.append((r.address, r.symbol.name))
        return {a: n for (a, _), n in zip(found, demangle_plain(n for _, n in found))}

    @cached_property
    def stubs(self):
        """address of a PLT entry -> imported name. Each entry jumps through one GOT slot."""
        import capstone
        out = {}
        mode = (capstone.CS_ARCH_X86, capstone.CS_MODE_64) if self.arch == 'x86_64' else (capstone.CS_ARCH_ARM64, capstone.CS_MODE_ARM)
        md = capstone.Cs(*mode)
        md.detail = True
        for start, end, name, _, _ in self.sections:
            if name not in ('.plt', '.plt.sec', '.plt.got'): continue
            data = self.read(start, end - start)
            for at in range(0, end - start, 16):
                slot = self._slot_of(md, data[at:at + 16], start + at)
                if slot in self.pointer_imports:
                    out[start + at] = self.pointer_imports[slot]
        return out

    def _slot_of(self, md, code, address):
        import capstone
        page = None
        for insn in md.disasm(code, address):
            if self.arch == 'x86_64':
                if insn.mnemonic in ('jmp', 'bnd jmp') and insn.operands and insn.operands[0].type == capstone.x86.X86_OP_MEM:
                    mem = insn.operands[0].mem
                    if mem.base == capstone.x86.X86_REG_RIP:
                        return insn.address + insn.size + mem.disp
            else:
                if insn.mnemonic == 'adrp':
                    page = insn.operands[1].imm
                elif insn.mnemonic == 'ldr' and page is not None and insn.operands[1].type == capstone.arm64.ARM64_OP_MEM:
                    return page + insn.operands[1].mem.disp
        return None

    def code_name(self, address):
        if address in self.stubs:
            return self.stubs[address]
        return self.function_names.get(address) or self.names.get(address)

    # --- strings ---------------------------------------------------------------
    @cached_property
    def _string_sections(self):
        return [(s, e, n) for s, e, n, _, _ in self.sections if n == '.rodata' or n.startswith('.rodata.str')]

    def string_at(self, address):
        for start, end, name in self._string_sections:
            if start <= address < end:
                data = self.read(address, min(end - address, 4096)).split(b'\0', 1)[0]
                try:
                    text = data.decode('utf-8')
                except UnicodeDecodeError:
                    return None
                return text if text and all(c.isprintable() or c in '\t\n' for c in text) else None
        return None

    def all_strings(self):
        for start, end, name in self._string_sections:
            data, pos = self.read(start, end - start), 0
            while pos < len(data):
                stop = data.find(b'\0', pos)
                stop = len(data) if stop < 0 else stop
                if stop - pos >= 2:
                    piece = data[pos:stop]
                    try:
                        text = piece.decode('utf-8')
                        if all(c.isprintable() or c in '\t\n' for c in text): yield start + pos, text
                    except UnicodeDecodeError:
                        pass
                pos = stop + 1

    @cached_property
    def relative(self):
        """address -> pointer for relocations that point into this file (RELATIVE, and 64-bit absolute ones with a
        defined symbol): in a position-independent file the bytes there are 0 until the loader writes the pointer."""
        out = {}
        for r in self.image.relocations:
            kind = str(r.type).rsplit('.', 1)[-1]
            if kind.endswith('RELATIVE'): out[r.address] = r.addend
            elif kind in ('X86_64_64', 'AARCH64_ABS64') and r.has_symbol and r.symbol.value:     # a pointer to something in this file
                out[r.address] = r.symbol.value + r.addend
        return out

    def u64(self, address):
        if address in self.relative: return self.relative[address]
        return struct.unpack('<Q', self.read(address, 8))[0]


def open_program(path):
    """A MachFile or an ElfFile, by the file's first bytes."""
    return ElfFile(path) if is_elf(path) else MachFile(path)
