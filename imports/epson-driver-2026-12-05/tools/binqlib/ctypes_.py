"""What a C++ name tells us about pointer arguments.

A name lists the parameter types, but not which register each one gets. That
also depends on things the name may not show: whether a method is static,
whether a class is passed in registers, whether the result needs a hidden
pointer. So we list every register a parameter may get, and keep the most
careful answer.
"""
import re
from functools import lru_cache

from .macho import split_name

SIZES = {'bool': 1, 'short': 2, 'unsigned short': 2, 'int': 4, 'unsigned int': 4, 'float': 4, 'long': 8, 'unsigned long': 8,
         'long long': 8, 'unsigned long long': 8, 'double': 8}
WHOLE = set(SIZES) - {'float', 'double'} | {'char', 'signed char', 'unsigned char', 'wchar_t', 'char8_t', 'char16_t', 'char32_t'}
DECIMAL = {'float', 'double'}


def split_types(text):
    out, depth, cur = [], 0, ''
    for c in text:
        if c in '<(': depth += 1
        if c in '>)': depth -= 1
        if c == ',' and depth == 0:
            out.append(cur.strip())
            cur = ''
        else:
            cur += c
    if cur.strip() and cur.strip() != 'void':
        out.append(cur.strip())
    return out


def pointee(kind):
    """Bytes a call may write through this type: 0 none, None not known, False not a pointer."""
    kind = kind.strip()
    if not kind.endswith(('*', '&')):
        return False
    inner = kind[:-1].strip()
    if inner.endswith('const') or inner.startswith('const '):
        return 0
    return SIZES.get(inner)


def places(kinds, start):
    """(register number, bytes) for each parameter, for every way it may be passed. The first one may get `start`."""
    here, out = {start}, []
    for kind in kinds:
        if kind == '...':
            out += [(i, None) for i in range(min(here), 8)]
            break
        size = pointee(kind)
        if size is not False or kind in WHOLE:
            out += [(i, size) for i in here]
            here = {i + 1 for i in here}
        elif kind not in DECIMAL:       # an enum or a class: up to two registers, or a pointer to it, or none
            out += [(i + n, None) for i in here for n in (0, 1)]
            here = {i + n for i in here for n in range(4)}
    return out


@lru_cache(None)
def registers(name, arch):
    """How many argument registers this C++ function may use, at most. None if its name doesn't tell."""
    base, types = split_name(name) if name else (None, None)
    if types is None or '...' in types: return None
    first = ('::' in base) + (arch == 'x86_64')             # 'this', and the place for the result
    return max([at + 1 for at, _ in places(split_types(types), first)], default=first)


@lru_cache(None)
def write_sizes(name, hidden=False):
    """Readable name -> function(register number) -> bytes a call may write, or None when not known.

    `hidden`: the first register may hold a pointer to the place for the result.
    """
    if name is None:
        return lambda i: None
    base, types = split_name(name)
    if types is None:
        return lambda i: {'CFStringCreateWithCString': 0}.get(name)
    kinds = split_types(types)
    readonly_self = re.search(r'\)\s*const\s*$', name) is not None
    last = base.split('::')[-1]
    member = '::' in base and (readonly_self or last.startswith('~') or last == base.split('::')[-2].split('<')[0])     # it has a hidden 'this'
    found = []
    for skip in (0, 1) if hidden else (0,):
        if skip: found.append((0, None))
        if not member: found += places(kinds, skip)
        if '::' in base: found += [(skip, 0 if readonly_self else None)] + places(kinds, skip + 1)

    def size(i):
        options = [n for at, n in found if at == i and n is not False]        # a stack address is not a plain number
        return None if not options or None in options else max(options)
    return size
