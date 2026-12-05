"""Chained pointers: a compact way to store a program's addresses.

Each pointer slot holds a packed target and the distance to the next slot. The
system unpacks them when the program starts. We do the same on a copy.
"""
import struct

from .errors import BinqError

# Formats that were compared with Apple's dyld_info. Others are refused.
ARM64E, PTR_64, PTR_64_OFFSET, ARM64E_USERLAND24 = 1, 2, 6, 12
NONE, MULTI = 0xffff, 0x8000


def bits(word, start, size): return word >> start & ((1 << size) - 1)


def read_imports(data, offset, count, kind, symbols):
    """The imported names, as (name, addend)."""
    size = {1: 4, 2: 8, 3: 16}.get(kind)
    if size is None: raise BinqError(f'This program uses import table format {kind}, which binq does not read yet')
    out = []
    for i in range(count):
        at = offset + i * size
        if kind == 3:
            word, addend = struct.unpack_from('<Qq', data, at)
            name = word >> 32
        else:
            word = struct.unpack_from('<I', data, at)[0]
            name = word >> 9
            addend = struct.unpack_from('<i', data, at + 4)[0] if kind == 2 else 0
        start = symbols + name
        out.append((data[start:data.index(b'\0', start)].decode('utf-8', 'replace'), addend))
    return out


def unpack(kind, word, base):
    """One slot: ('import', number, addend) or ('address', target), and the distance to the next slot."""
    if kind in (PTR_64, PTR_64_OFFSET):
        step = 4 * bits(word, 51, 12)
        if bits(word, 63, 1): return ('import', bits(word, 0, 24), bits(word, 24, 8)), step
        target = bits(word, 0, 36) + (base if kind == PTR_64_OFFSET else 0)
        return ('address', target | bits(word, 36, 8) << 56), step
    step = 8 * bits(word, 51, 11)
    signed_pointer, imported = bits(word, 63, 1), bits(word, 62, 1)
    if imported:
        addend = 0 if signed_pointer else bits(word, 32, 19)
        if addend >> 18: addend -= 1 << 19
        return ('import', bits(word, 0, 24 if kind == ARM64E_USERLAND24 else 16), addend), step
    if signed_pointer: return ('address', base + bits(word, 0, 32)), step
    target = bits(word, 0, 43) + (base if kind == ARM64E_USERLAND24 else 0)
    return ('address', target | bits(word, 43, 8) << 56), step


def read(table, segments, base):
    """All pointer slots of a program.

    `table` is the raw chained-pointer data. `segments` is a list of
    (address, bytes), in file order. Returns ({slot: target}, {slot: (name, addend)}).
    """
    version, starts, imports, symbols, count, import_kind, symbol_kind = struct.unpack_from('<7I', table, 0)
    if version != 0 or symbol_kind != 0: raise BinqError('This program stores its chained pointers in a way binq does not read yet')
    names = read_imports(table, imports, count, import_kind, symbols)
    addresses, imported = {}, {}
    for i in range(struct.unpack_from('<I', table, starts)[0]):
        offset = struct.unpack_from('<I', table, starts + 4 + 4 * i)[0]
        if not offset: continue
        at = starts + offset
        page_size, kind = struct.unpack_from('<HH', table, at + 4)
        pages = struct.unpack_from('<H', table, at + 20)[0]
        if kind not in (ARM64E, PTR_64, PTR_64_OFFSET, ARM64E_USERLAND24):
            raise BinqError(f'This program uses chained pointer format {kind}, which binq does not read yet')
        start, content = segments[i]
        for page in range(pages):
            first = struct.unpack_from('<H', table, at + 22 + 2 * page)[0]
            if first == NONE: continue
            if first & MULTI: raise BinqError('This program has several pointer chains in one page, which binq does not read yet')
            pos = page * page_size + first
            while True:
                found, step = unpack(kind, struct.unpack_from('<Q', content, pos)[0], base)
                if found[0] == 'address':
                    addresses[start + pos] = found[1]
                else:
                    name, addend = names[found[1]]
                    imported[start + pos] = (name, addend + found[2])
                if not step: break
                pos += step
    return addresses, imported
