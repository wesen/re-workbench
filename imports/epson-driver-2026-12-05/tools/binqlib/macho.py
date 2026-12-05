"""Mach-O files: symbols, strings, imported names and pointers."""
from __future__ import annotations

import bisect
import fnmatch
import hashlib
import re
import struct
import subprocess
import sys
from functools import cached_property
from pathlib import Path

import lief

from . import chained
from .errors import BinqError, closest

lief.logging.disable()
ARCHS = {'arm64': 'ARM64', 'x86_64': 'X86_64'}
READONLY = {'__text', '__stubs', '__const', '__cstring', '__cfstring', '__literal4', '__literal8', '__literal16',
            '__ustring', '__objc_methname', '__objc_classname', '__objc_methtype', '__got',
            '__objc_selrefs', '__gcc_except_tab'}


def demangle(names):
    """Readable C++ names. One c++filt call for the whole list."""
    names = list(names)
    try:
        # Mach-O names carry an extra '_'. Apple's c++filt drops it; elsewhere -_ asks for that.
        command = ['c++filt'] if sys.platform == 'darwin' else ['c++filt', '-_']
        out = subprocess.run(command, input='\n'.join(names) + '\n', text=True, capture_output=True, check=True).stdout
    except OSError as exc:
        raise BinqError('c++filt is needed to read C++ names', 'Install the Xcode command line tools or binutils') from exc
    return out.split('\n')[:len(names)]


def split_name(readable):
    """'A::b(int) const' -> ('A::b', 'int'). Operators and templates are kept whole."""
    depth, start = 0, None
    for i, c in enumerate(readable):
        if c == '<': depth += 1
        elif c == '>': depth -= 1
        elif c == '(' and depth <= 0 and not readable.startswith('(anonymous', i):
            start = i
            break
    if start is None:
        return readable, None
    end = readable.rfind(')')
    return readable[:start], readable[start + 1:end]


def name_matches(pattern, readable):
    """Does a short name or wildcard pattern match a readable name?"""
    base, types = split_name(readable)
    want, want_types = split_name(pattern)
    if want_types is not None and re.sub(r'\s+', '', want_types) != re.sub(r'\s+', '', types or ''):
        return False
    if base == want:
        return True
    if '*' in want:
        regex = re.escape(want).replace(r'\*', '.*')
        return re.fullmatch(r'(?:.*::)?' + regex, base) is not None
    return base.endswith('::' + want)


class MachFile:
    def __init__(self, path):
        self.path = Path(path)
        fat = lief.MachO.parse(str(path))
        if fat is None:
            raise BinqError(f'{path} is not a Mac program file')
        self.sha256 = hashlib.sha256(self.path.read_bytes()).hexdigest()
        self.slices = {}
        for item in fat:
            for name, tag in ARCHS.items():
                if str(item.header.cpu_type).endswith('.' + tag):
                    self.slices.setdefault(name, item)
        self._fat = fat
        self._opened = {}

    def arch(self, name=None):
        if name is None:
            if len(self.slices) != 1:
                raise BinqError(f'{self.path.name} holds {len(self.slices)} processor versions',
                                'Choose one: ' + ' or '.join(f".arch('{a}')" for a in self.slices))
            name = next(iter(self.slices))
        if name not in self.slices:
            raise BinqError(f"{self.path.name} has no '{name}' version", 'It has: ' + ', '.join(self.slices))
        if name not in self._opened:
            self._opened[name] = Binary(self, name, self.slices[name])
        return self._opened[name]


class Binary:
    def __init__(self, file, arch, image):
        self.file, self.arch, self.image = file, arch, image
        self.sections = [(s.virtual_address, s.virtual_address + s.size, s.name, s.segment_name, s) for s in image.sections]
        self.segments = [(s.virtual_address, s.virtual_address + s.virtual_size, s.name, bytes(s.content)) for s in image.segments
                         if s.virtual_size]
        self.chained_addresses, self.chained_imports = {}, {}
        if image.has_dyld_chained_fixups: self._unpack_pointers()
        self.flow_cache, self.notes = {}, {}

    def _unpack_pointers(self):
        """Put real addresses into our copy, as the system does when the program starts."""
        image, data = self.image, self.file.path.read_bytes()
        base = image.fat_offset
        fixups = image.dyld_chained_fixups
        table = data[base + fixups.data_offset:base + fixups.data_offset + fixups.data_size]
        raw = [(s.virtual_address, bytearray(data[base + s.file_offset:base + s.file_offset + s.file_size])) for s in image.segments]
        self.chained_addresses, self.chained_imports = chained.read(table, raw, image.imagebase)
        for slot, target in [*self.chained_addresses.items(), *((slot, 0) for slot in self.chained_imports)]:
            start, content = next((a, c) for a, c in raw if a <= slot < a + len(c))
            struct.pack_into('<Q', content, slot - start, target & (1 << 64) - 1)
        self.segments = [(s.virtual_address, s.virtual_address + s.virtual_size, s.name, bytes(c))
                         for s, (_, c) in zip(image.segments, raw) if s.virtual_size]

    # --- bytes -------------------------------------------------------------
    def read(self, address, size):
        for start, end, name, content in self.segments:
            if start <= address and address + size <= end:
                off = address - start
                data = content[off:off + size]
                return data + b'\0' * (size - len(data))
        raise BinqError(f'Address {address:#x} is outside {self.file.path.name}')

    def section_at(self, address):
        for start, end, name, seg, sec in self.sections:
            if start <= address < end:
                return name
        return None

    def mapped(self, address):
        return any(s <= address < e for s, e, _, _ in self.segments)

    def constant(self, address, size):
        """Bytes that cannot change while running, or None."""
        name = self.section_at(address)
        if name in READONLY and self.mapped(address + size - 1):
            if address in self.pointer_imports:
                return None
            return self.read(address, size)
        return None

    def u64(self, address):
        return struct.unpack('<Q', self.read(address, 8))[0]

    # --- names ---------------------------------------------------------------
    @cached_property
    def raw_symbols(self):
        out = {}
        for s in self.image.symbols:
            name = s.name
            if name and s.value and not (int(s.raw_type) & 0xe0):
                out.setdefault(s.value, []).append(name)
        return out

    @cached_property
    def names(self):
        """address -> readable name, for every defined symbol."""
        pairs = [(a, n) for a, ns in self.raw_symbols.items() for n in ns]
        readable = demangle(n for _, n in pairs)
        out = {}
        for (address, raw), name in zip(pairs, readable):
            if name.startswith('_') and not raw.startswith('__Z'):
                name = name[1:]
            out.setdefault(address, name)
        return out

    @cached_property
    def by_name(self):
        out = {}
        for address, name in self.names.items():
            out.setdefault(name, address)
        return out

    @cached_property
    def functions(self):
        """Sorted start addresses of code."""
        text = next(s for s in self.sections if s[2] == '__text')
        starts = {a for a in self.raw_symbols if text[0] <= a < text[1]}
        if self.image.has_function_starts:
            base = self.image.imagebase
            starts |= {base + a if a < base else a for a in self.image.function_starts.functions}
        return sorted(a for a in starts if text[0] <= a < text[1])

    @cached_property
    def function_names(self):
        code = set(self.functions)
        return {a: self.names.get(a, f'sub_{a:x}') for a in code}

    @cached_property
    def text_end(self):
        return next(s for s in self.sections if s[2] == '__text')[1]

    def function_end(self, start):
        i = bisect.bisect_right(self.functions, start)
        return self.functions[i] if i < len(self.functions) else self.text_end

    def find_functions(self, pattern):
        found = sorted(a for a, n in self.function_names.items() if name_matches(pattern, n))
        if '*' not in pattern:          # a full name beats a name that only ends the same way
            want = split_name(pattern)[0]
            found = [a for a in found if split_name(self.function_names[a])[0] == want] or found
        return found

    def function(self, pattern):
        found = self.find_functions(pattern)
        if len(found) == 1:
            return found[0]
        if not found:
            short = {split_name(n)[0].split('::')[-1]: n for n in self.function_names.values()}
            want = split_name(pattern)[0].split('::')[-1]
            near = [short[k] for k in closest(want, short)]
            raise BinqError(f"No function matches '{pattern}' in {self.file.path.name}",
                            'Closest: ' + ', '.join(near) if near else None)
        # complete-object and base constructors may share one readable name
        names = [self.function_names[a] for a in found]
        raise BinqError(f"'{pattern}' matches {len(found)} functions", 'Choose one: ' + '; '.join(sorted(set(names))[:8]))

    def symbol(self, name):
        if name in self.by_name:
            return self.by_name[name]
        found = [a for n, a in self.by_name.items() if name_matches(name, n)]
        if len(set(found)) == 1:
            return found[0]
        if found:
            raise BinqError(f"'{name}' matches {len(found)} symbols")
        near = closest(name, self.by_name)
        raise BinqError(f"No symbol '{name}' in {self.file.path.name}", 'Closest: ' + ', '.join(near) if near else None)

    # --- imports ----------------------------------------------------------------
    @cached_property
    def pointer_imports(self):
        """address of a pointer slot -> imported name."""
        out = {}
        names = []
        if self.image.has_dyld_chained_fixups:
            names += [(slot, name) for slot, (name, _) in self.chained_imports.items()]
        else:
            names += [(b.address, b.symbol.name) for b in self.image.bindings if b.has_symbol]
        table = self._indirect()
        for start, end, name, seg, sec in self.sections:
            kind = sec.type.value
            if kind in (6, 7) and not self.image.has_dyld_chained_fixups:     # pointer slots to other libraries
                for i in range((end - start) // 8):
                    index = sec.reserved1 + i
                    if index < len(table) and table[index]:
                        names.append((start + 8 * i, table[index]))
        readable = demangle(n for _, n in names)
        for (address, raw), name in zip(names, readable):
            out[address] = name[1:] if name.startswith('_') and not raw.startswith('__Z') else name
        for slot, (_, addend) in self.chained_imports.items():
            if addend: out[slot] += f'+{addend}'
        # a pointer slot may also refer to something defined right here
        return out

    def _indirect(self):
        dynamic = self.image.dynamic_symbol_command
        return [s.name if s is not None else None for s in dynamic.indirect_symbols] if dynamic else []

    @cached_property
    def stubs(self):
        out = {}
        table = self._indirect()
        wanted = []
        for start, end, name, seg, sec in self.sections:
            if sec.type.value == 8 and sec.reserved2:
                for i in range((end - start) // sec.reserved2):
                    index = sec.reserved1 + i
                    if index < len(table) and table[index]:
                        wanted.append((start + i * sec.reserved2, table[index]))
        for (address, raw), name in zip(wanted, demangle(n for _, n in wanted)):
            out[address] = name[1:] if name.startswith('_') and not raw.startswith('__Z') else name
        return out

    def code_name(self, address):
        if address in self.stubs:
            return self.stubs[address]
        return self.function_names.get(address) or self.names.get(address)

    def local_target(self, name):
        """Address of a function defined here, given its readable name."""
        return self.by_name.get(name)

    # --- strings ------------------------------------------------------------------
    @cached_property
    def _string_sections(self):
        return [(s, e, n) for s, e, n, _, _ in self.sections if n in ('__cstring', '__objc_methname', '__objc_classname')]

    def string_at(self, address):
        """Text if `address` points to C text or a Mac string object."""
        for start, end, name in self._string_sections:
            if start <= address < end:
                data = self.read(address, min(end - address, 4096))
                return data.split(b'\0', 1)[0].decode('utf-8', 'replace')
        if self.section_at(address) == '__cfstring':
            if (address - next(s for s, e, n, _, _ in self.sections if n == '__cfstring')) % 32:
                return None
            pointer, length = self.u64(address + 16), self.u64(address + 24)
            section = self.section_at(pointer)
            if length > 65536 or section is None:
                return None
            if section == '__ustring':
                return self.read(pointer, length * 2).decode('utf-16-le', 'replace')
            return self.read(pointer, length).decode('utf-8', 'replace')
        return None

    def all_strings(self):
        for start, end, name in self._string_sections:
            data, pos = self.read(start, end - start), 0
            while pos < len(data):
                stop = data.find(b'\0', pos)
                stop = len(data) if stop < 0 else stop
                if stop > pos:
                    yield start + pos, data[pos:stop].decode('utf-8', 'replace')
                pos = stop + 1

    def matching(self, glob, table):
        return sorted((n, a) for a, n in table.items() if fnmatch.fnmatchcase(n, glob) or name_matches(glob, n))
