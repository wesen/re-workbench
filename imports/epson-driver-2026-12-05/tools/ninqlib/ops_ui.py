"""Operations that benches lean on: sections and entropy, bytes, control-flow graphs, string and import tables,
files on disk, and decoding bytes with declared C types."""
from __future__ import annotations

import math
from collections import Counter
from pathlib import Path

from binqlib.engine import OPS, Fn, op
from binqlib.errors import BinqError
from binqlib.macho import MachFile

from . import index as X
from . import listing


def _binary(g, a, key='of'):
    b = g.value(a[key])
    if isinstance(b, MachFile): b = b.arch()
    g.uses(b)
    return b


def entropy(data: bytes):
    """Shannon entropy in bits per byte (0 to 8)."""
    if not data: return 0.0
    n = len(data)
    return round(-sum(c / n * math.log2(c / n) for c in Counter(data).values()), 3)


def kind_of(name, flags=''):
    if name in ('.text', '__text', '.plt', '.plt.sec', '.plt.got', '.init', '.fini') or 'x' in flags: return 'code'
    if name in ('.bss', '__bss', '.tbss'): return 'bss'
    if name.startswith('.rodata') or name in ('__cstring', '__const', '.eh_frame', '.eh_frame_hdr', '.gcc_except_table'): return 'rodata'
    return 'data'


@op('bin.sections')
def _(g, a):
    b = _binary(g, a)
    out = []
    for start, end, name, *_ in b.sections:
        size = end - start
        k = kind_of(name)
        data = b.read(start, min(size, 1 << 20)) if k != 'bss' else b''
        out.append({'name': name, 'address': hex(start), 'size': size, 'kind': k, 'entropy': entropy(data or b'')})
    return out


@op('bin.bytes')
def _(g, a):
    b = _binary(g, a)
    at = g.value(a['at'])
    at = int(at, 16) if isinstance(at, str) else (b.function_names and at)
    if isinstance(at, Fn): at = at.address
    size = min(int(g.value(a.get('size', 256))), 1 << 16)
    data = b.read(at, size)
    if data is None: raise BinqError(f'{at:#x} is not in a section with bytes in the file')
    return {'address': hex(at), 'size': len(data), 'hex': data.hex(), 'entropy': entropy(data)}


@op('fn.cfg')
def _(g, a):
    fn = g.value(a['of'])
    if not isinstance(fn, Fn): raise BinqError('cfg() works on a function')
    flow = g.flow(fn)
    name = listing.Namer(flow, fn.binary.notes.get('layer'))
    blocks = sorted(b for b in flow.blocks if b in flow.ins)
    by_block = {}
    for e in flow.events:
        if e.kind not in ('string', 'branch'): by_block.setdefault(e.block, []).append(e)
    nodes, edges = [], []
    for b in blocks:
        lines = [listing.event_text(flow, e, name) for e in by_block.get(b, [])][:6]
        insns = [i for i in flow.blocks[b].insns if i is not None]
        asm = [f'{i.mnemonic} {i.op_str}'.strip() for i in insns]
        label = fn.binary.function_names.get(b) if b == fn.address else None
        end = hex(insns[-1].address + insns[-1].size) if insns else hex(b)
        nodes.append({'id': hex(b), 'end': end, 'label': f'{b:#x}' + (f'  {label}' if label else ''), 'lines': lines, 'asm': asm[:12], 'insns': len(insns)})
        succs = flow.blocks[b].succs
        for t in succs:
            if t not in flow.ins: continue
            label = ''
            if len(succs) == 2:
                cond = flow.edge_condition(b, t)
                label = name(cond) if cond is not None else ''
            edges.append({'from': hex(b), 'to': hex(t), 'label': label[:48]})
    return {'function': fn.binary.function_names.get(fn.address, fn.name), 'nodes': nodes, 'edges': edges, 'complete': flow.complete if hasattr(flow, 'complete') else True}


@op('fn.context')
def _(g, a):
    """What a bench needs to know about the function a tile shows: its name, and the functions it calls by name."""
    fn = g.value(a['of'])
    if not isinstance(fn, Fn): raise BinqError('context() works on a function')
    b = fn.binary
    idx = X.build(b)
    defined = set(b.function_names.values())
    calls = sorted({s.name for s in idx.callees(fn.address) if s.name and s.name in defined}
                   | {b.function_names[s.target] for s in idx.callees(fn.address) if s.target in b.function_names})
    return {'function': b.function_names.get(fn.address, fn.name), 'address': hex(fn.address), 'calls': calls}


@op('bin.stringRefs')
def _(g, a):
    b = _binary(g, a)
    idx = X.build(b)
    out = []
    for address, text in b.all_strings():
        sites = idx.by_address.get(address, [])
        fns = sorted({b.function_names.get(f, f'sub_{f:x}') for f, _ in sites})
        out.append({'text': text, 'address': hex(address), 'uses': len(sites), 'fns': fns[:8], 'at': [hex(at) for _, at in sites[:8]]})
    return out


@op('bin.importCalls')
def _(g, a):
    b = _binary(g, a)
    idx = X.build(b)
    counts, callers = Counter(), {}
    for f, sites in idx.calls.items():
        for s in sites:
            if s.name and s.kind in ('call', 'tail') and s.target not in b.function_names:
                counts[s.name] += 1
                callers.setdefault(s.name, set()).add(b.function_names.get(f, f'sub_{f:x}'))
    return [{'name': n, 'calls': c, 'callers': len(callers[n]), 'in': sorted(callers[n])[:6]} for n, c in counts.most_common()]


@op('files.bytes')
def _(g, a):
    path = Path(g.value(a['path']))
    g.host.may_read(path)
    data = path.read_bytes()
    at, size = int(g.value(a.get('at', 0))), g.value(a.get('size', None))
    chunk = data[at:at + int(size)] if size is not None else data[at:at + (1 << 16)]
    g.evidence.files[str(path)] = {'sha256': __import__('hashlib').sha256(data).hexdigest()}
    return {'path': str(path), 'name': path.name, 'address': hex(at), 'size': len(chunk), 'total': len(data), 'hex': chunk.hex()}


@op('files.list')
def _(g, a):
    pattern = g.value(a['glob'])
    base = Path(pattern).parent
    g.host.may_read(base)
    return sorted(str(p) for p in base.glob(Path(pattern).name))


def _decode(layout, data, at):
    import struct as S
    out = []
    for m in layout.members:
        off = at + m.offset
        raw = data[off:off + m.size]
        value = None
        if len(raw) == m.size:
            if m.kind == 'int' or m.kind == 'ptr':
                value = int.from_bytes(raw, 'little', signed=m.type.split()[0] in ('int', 'short', 'long', 'char', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'signed'))
            elif m.kind == 'float' and m.size in (4, 8):
                value = S.unpack('<f' if m.size == 4 else '<d', raw)[0]
            elif m.kind == 'array' and 'char' in m.type:
                value = raw.split(b'\0', 1)[0].decode('latin-1')
            else:
                value = raw.hex()
        out.append({'name': m.name, 'offset': m.offset, 'at': hex(off), 'size': m.size, 'type': m.type, 'value': value})
    return out


@op('types.decode')
def _(g, a):
    from .ctypes_c import TYPES
    layout = TYPES.layout(g.value(a['type']))
    src = g.value(a['bytes'])
    data = bytes.fromhex(src['hex']) if isinstance(src, dict) else bytes.fromhex(src)
    base = int(src.get('address', '0x0'), 16) if isinstance(src, dict) else 0
    at = int(g.value(a.get('at', 0))) - base
    count = g.value(a.get('count'))
    g.evidence.assumptions['T3'] = 'The bytes are laid out as the declared C type (little-endian, LP64)'
    if count is None: return _decode(layout, data, at)
    return [{'index': i, 'fields': _decode(layout, data, at + i * layout.size)} for i in range(int(count))]


listing.ARITY.update({'setlocale': 2, 'bindtextdomain': 2, 'textdomain': 1, 'getopt_long': 5, 'getopt': 3, 'strrchr': 2, 'strchr': 2,
                      'strcpy': 2, 'strncpy': 3, 'strcat': 2, 'fputs': 2, 'fputc': 2, 'putchar': 1, 'getchar': 0, 'getenv': 1, 'exit': 1,
                      'abort': 0, '__errno_location': 0, 'error': 3, 'fflush': 1, 'isatty': 1, 'ioctl': 3, 'open': 2, 'close': 1,
                      'mmap': 6, 'munmap': 2, 'stat': 2, 'fstat': 2, 'lstat': 2, 'opendir': 1, 'readdir': 1, 'closedir': 1, 'qsort': 4,
                      'realloc': 2, 'strdup': 1, 'strtoul': 3, 'strtoll': 3, 'atexit': 1, 'signal': 2, 'sigaction': 3, 'time': 1,
                      'localtime': 1, 'strftime': 4, 'gettext': 1, 'dcgettext': 3, '__printf_chk': 2, '__fprintf_chk': 3, '__sprintf_chk': 4,
                      '__snprintf_chk': 5, '__memcpy_chk': 4, '__stack_chk_fail': 0, 'memcmp': 3, 'memmove': 3, 'memchr': 3,
                      'calloc': 2, 'tolower': 1, 'toupper': 1, 'fseek': 3, 'ftell': 1, 'rewind': 1, 'feof': 1, 'ferror': 1, 'dlopen': 2,
                      'dlerror': 0, 'crc16': 2})
