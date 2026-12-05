"""Expressions: where a value came from, as a small shared tree.

Equal expressions are the same object. Every simplification here must hold for
all inputs; tests check that with random numbers.
"""
from __future__ import annotations

import struct

COMMUTATIVE = {'add', 'mul', 'and', 'or', 'xor', 'eq', 'mulhu', 'mulhs'}
LEAVES = {'const', 'reg', 'load', 'result', 'out', 'phi', 'unknown', 'stack0', 'import', 'input', 'mem', 'fn'}
SIZE_OPS = {'zext', 'sext', 'trunc'}
_pool: dict = {}


class E:
    __slots__ = ('op', 'w', 'args', 'uid', '__weakref__')

    def __repr__(self):
        return text(self)

    @property
    def is_const(self):
        return self.op == 'const'

    @property
    def value(self):
        return self.args[0]


def _raw(op, w, args):
    key = (op, w, tuple(id(a) if isinstance(a, E) else (type(a).__name__, a) for a in args))
    found = _pool.get(key)
    if found is None:
        found = E()
        found.op, found.w, found.args, found.uid = op, w, tuple(args), len(_pool)
        _pool[key] = found
    return found


def mask(w):
    return (1 << w) - 1


def const(value, w=64):
    return _raw('const', w, (value & mask(w),))


def signed(value, w):
    return value - (1 << w) if value >> (w - 1) & 1 else value


def leaf(op, w, *args):
    return _raw(op, w, args)


SP0 = leaf('reg', 64, 'sp')
TRUE, FALSE = const(1, 1), const(0, 1)


def fold(op, w, a, b=None):
    """Compute one operation on plain numbers. `a`/`b` are E constants."""
    x, aw = a.value, a.w
    y = b.value if b is not None else None
    if op == 'add': r = x + y
    elif op == 'sub': r = x - y
    elif op == 'mul': r = x * y
    elif op == 'mulhu': r = (x * y) >> w
    elif op == 'mulhs': r = (signed(x, aw) * signed(y, aw)) >> w
    elif op == 'and': r = x & y
    elif op == 'or': r = x | y
    elif op == 'xor': r = x ^ y
    elif op == 'not': r = ~x
    elif op == 'neg': r = -x
    elif op == 'shl': r = x << y if y < w else 0
    elif op == 'lshr': r = x >> y if y < w else 0
    elif op == 'ashr': r = signed(x, aw) >> min(y, w - 1)
    elif op == 'udiv': r = x // y if y else 0
    elif op == 'sdiv':
        p, q = signed(x, aw), signed(y, aw)
        r = 0 if q == 0 else (abs(p) // abs(q)) * (1 if (p < 0) == (q < 0) else -1)
    elif op == 'eq': r = int(x == y)
    elif op == 'ult': r = int(x < y)
    elif op == 'slt': r = int(signed(x, aw) < signed(y, aw))
    elif op == 'zext': r = x
    elif op == 'sext': r = signed(x, aw)
    elif op == 'trunc': r = x
    elif op == 'i2d': r = int.from_bytes(struct.pack('<d', float(signed(x, 64))), 'little')
    elif op == 'd2i':
        number = struct.unpack('<d', x.to_bytes(8, 'little'))[0]
        if not -2.0 ** 63 <= number < 2.0 ** 63: return None     # processors disagree here
        r = int(number)
    else: return None
    return const(r, w)


def _offset(e):
    """Split base + constant."""
    if e.op == 'add' and e.args[1].is_const:
        return e.args[0], e.args[1].value
    return e, 0


def make(op, w, *args):
    """Build an expression, simplifying where that is always correct."""
    if op in LEAVES:
        return _raw(op, w, args)
    if op == 'ite':
        c, a, b = args
        if c.is_const:
            return a if c.value else b
        return a if a is b else _raw('ite', w, (c, a, b))
    a = args[0]
    b = args[1] if len(args) > 1 else None
    if a.is_const and (b is None or b.is_const):
        folded = fold(op, w, a, b)
        if folded is not None:
            return folded
    if op in COMMUTATIVE:
        # constants last, otherwise a fixed order
        if a.is_const or (not b.is_const and a.uid > b.uid):
            a, b = b, a
    if op == 'zext':
        if a.w == w: return a
        if a.op == 'zext': return make('zext', w, a.args[0])
    elif op == 'sext':
        if a.w == w: return a
        if a.op == 'sext': return make('sext', w, a.args[0])
        if a.op == 'zext': return make('zext', w, a.args[0])
    elif op == 'trunc':
        if a.w == w: return a
        if a.op == 'trunc': return make('trunc', w, a.args[0])
        if a.op in ('zext', 'sext'):
            inner = a.args[0]
            if inner.w == w: return inner
            if inner.w > w: return make('trunc', w, inner)
            return make(a.op, w, inner)
        if a.op in ('and', 'or', 'xor', 'add', 'sub', 'mul'):
            return make(a.op, w, make('trunc', w, a.args[0]), make('trunc', w, a.args[1]))
        if a.op in ('not', 'neg'):
            return make(a.op, w, make('trunc', w, a.args[0]))
        if a.op == 'shl' and a.args[1].is_const:
            return make('shl', w, make('trunc', w, a.args[0]), const(min(a.args[1].value, w), w))
        if a.op == 'ite':
            return make('ite', w, a.args[0], make('trunc', w, a.args[1]), make('trunc', w, a.args[2]))
        if a.op == 'lshr' and a.args[1].is_const and a.args[0].op == 'or':
            x, y = a.args[0].args
            return make('or', w, make('trunc', w, make('lshr', a.w, x, a.args[1])),
                        make('trunc', w, make('lshr', a.w, y, a.args[1])))
        if a.op == 'lshr' and a.args[1].is_const and a.args[0].op == 'and' and a.args[0].args[1].is_const:
            keep = a.args[0].args[1].value >> a.args[1].value & mask(w)
            if keep == mask(w):
                return make('trunc', w, make('lshr', a.w, a.args[0].args[0], a.args[1]))
            if keep == 0:
                return const(0, w)
    elif op == 'add':
        if b.is_const:
            base, off = _offset(a)
            total = (off + b.value) & mask(w)
            if total == 0: return base
            return _raw('add', w, (base, const(total, w)))
        if a.op == 'add' and a.args[1].is_const:
            return make('add', w, make('add', w, a.args[0], b), a.args[1])
        if b.op == 'add' and b.args[1].is_const:
            return make('add', w, make('add', w, a, b.args[0]), b.args[1])
        if b.op == 'neg': return make('sub', w, a, b.args[0])
    elif op == 'sub':
        if a is b: return const(0, w)
        if b.is_const: return make('add', w, a, const(-b.value, w))
        if a.is_const and a.value == 0: return make('neg', w, b)
        (x, i), (y, j) = _offset(a), _offset(b)
        if x is y: return const(i - j, w)
    elif op == 'mul':
        if b.is_const:
            if b.value == 0: return const(0, w)
            if b.value == 1: return a
    elif op == 'and':
        if a is b: return a
        if b.is_const:
            if b.value == 0: return const(0, w)
            if b.value == mask(w): return a
            if a.op == 'and' and a.args[1].is_const:
                return make('and', w, a.args[0], const(a.args[1].value & b.value, w))
            low = b.value.bit_length()
            if b.value == mask(low) and low in (1, 8, 16, 32) and low < w:
                return make('zext', w, make('trunc', low, a))
    elif op == 'or':
        if a is b: return a
        if b.is_const and b.value == 0: return a
        if b.is_const and b.value == mask(w): return b
    elif op == 'xor':
        if a is b: return const(0, w)
        if b.is_const and b.value == 0: return a
        if w == 1 and b.is_const: return make('not', 1, a)
    elif op in ('shl', 'lshr', 'ashr'):
        if b.is_const:
            if b.value == 0: return a
            if b.value >= w and op != 'ashr': return const(0, w)
            if op == 'lshr' and a.op == 'zext':
                inner = a.args[0]
                if b.value >= inner.w: return const(0, w)
                return make('zext', w, make('lshr', inner.w, inner, const(b.value, inner.w)))
            if a.op == op and a.args[1].is_const:
                total = a.args[1].value + b.value
                if total >= w: return const(0, w) if op != 'ashr' else make('ashr', w, a.args[0], const(w - 1, w))
                return make(op, w, a.args[0], const(total, w))
            if op == 'lshr' and a.op == 'shl' and a.args[1].is_const and a.args[1].value == b.value and w - b.value in (8, 16, 32):
                return make('zext', w, make('trunc', w - b.value, a.args[0]))
            if op == 'ashr' and a.op == 'shl' and a.args[1].is_const and a.args[1].value == b.value and w - b.value in (8, 16, 32):
                return make('sext', w, make('trunc', w - b.value, a.args[0]))
    elif op == 'not':
        if a.op == 'not': return a.args[0]
    elif op == 'neg':
        if a.op == 'neg': return a.args[0]
        if a.op == 'sub': return make('sub', w, a.args[1], a.args[0])
    elif op == 'eq':
        if a is b: return TRUE
        if b.is_const:
            if a.op == 'zext':
                inner = a.args[0]
                if b.value > mask(inner.w): return FALSE
                return make('eq', 1, inner, const(b.value, inner.w))
            if a.op == 'add' and a.args[1].is_const:
                return make('eq', 1, a.args[0], const(b.value - a.args[1].value, a.w))
            if a.w == 1:
                return a if b.value else make('not', 1, a)
            if a.op == 'ite' and a.args[1].is_const and a.args[2].is_const:
                return make('ite', 1, a.args[0], make('eq', 1, a.args[1], b), make('eq', 1, a.args[2], b))
        (x, i), (y, j) = _offset(a), _offset(b)
        if x is y and i != j: return FALSE
    elif op == 'ult':
        if a is b: return FALSE
        if b.is_const and b.value == 0: return FALSE
        if a.op == 'zext' and b.is_const and b.value <= mask(a.args[0].w):
            return make('ult', 1, a.args[0], const(b.value, a.args[0].w))
    elif op == 'slt':
        if a is b: return FALSE
    if b is not None:
        return _raw(op, w, (a, b) + tuple(args[2:]))
    return _raw(op, w, (a,))


def extract(e, low, w):
    """Bits low .. low+w of e."""
    if low:
        e = make('lshr', e.w, e, const(low, e.w))
    return make('trunc', w, e)


def resize(e, w, sign=False):
    if e.w == w: return e
    if e.w > w: return make('trunc', w, e)
    return make('sext' if sign else 'zext', w, e)


def strip(e):
    """Drop size changes."""
    while e.op in SIZE_OPS:
        e = e.args[0]
    return e


def stack_offset(e):
    """Byte offset from the stack pointer at entry, or None."""
    base, off = _offset(e)
    return signed(off, 64) if base is SP0 else None


def children(e):
    return [a for a in e.args if isinstance(a, E)]


def walk(e, seen=None):
    seen = set() if seen is None else seen
    todo = [e]
    while todo:
        x = todo.pop()
        if x in seen:
            continue
        seen.add(x)
        yield x
        todo.extend(children(x))


def rewrite(e, fn, cache=None):
    """Replace nodes bottom-up. fn(node) returns a replacement or None."""
    cache = {} if cache is None else cache
    if e in cache:
        return cache[e]
    replaced = fn(e)
    if replaced is None:
        if e.op == 'const' or not children(e):
            replaced = e
        else:
            new = [rewrite(a, fn, cache) if isinstance(a, E) else a for a in e.args]
            replaced = e if all(x is y for x, y in zip(new, e.args)) else make(e.op, e.w, *new)
    cache[e] = replaced
    return replaced


SYMBOLS = {'add': '+', 'sub': '-', 'mul': '*', 'and': '&', 'or': '|', 'xor': '^', 'shl': '<<', 'lshr': '>>',
           'ashr': '>>>', 'udiv': '/', 'eq': '==', 'ult': '<u', 'slt': '<'}


def text(e, ctx=None, depth=0):
    """Readable form. ctx names calls and strings if given."""
    if not isinstance(e, E):
        return str(e)
    if depth > 14:
        return '...'
    sub = lambda x: text(x, ctx, depth + 1)
    if e.op == 'const':
        if ctx is not None and e.w == 64 and (s := ctx.string_at(e.value)) is not None:
            return '"' + s + '"'
        n = signed(e.value, e.w) if e.w > 1 else e.value
        return str(n) if -4096 < n < 4096 else hex(e.value)
    if e.op == 'reg':
        return e.args[0]
    if e.op == 'input':
        return e.args[0]
    if e.op == 'load':
        return f'load{e.w}({sub(e.args[0])})'
    if e.op in ('result', 'out'):
        call = ctx.call_text(e.args[0], depth + 1) if ctx is not None else f'call@{e.args[0]}'
        if e.op == 'result':
            return f'result({call})'
        where = e.args[1] if e.args[1] is not None else '?'
        extra = f' at +{e.args[2]}' if e.args[2] else ''
        return f'out({call}, {where}{extra})'
    if e.op == 'phi':
        options = ctx.phi_options(e) if ctx is not None else None
        return 'one of(' + ', '.join(sorted({sub(x) if x is not e else '...' for x in options})) + ')' if options and depth < 4 else 'one of(...)'
    if e.op == 'import':
        return '&' + e.args[0]
    if e.op == 'unknown':
        return f'unknown({e.args[0]})'
    if e.op == 'stack0':
        return f'stack[{e.args[0]}]'
    if e.op in SIZE_OPS:
        if e.op == 'trunc':
            return f'low{e.w}({sub(e.args[0])})'
        if e.op == 'sext':
            return f'signed({sub(e.args[0])})'
        return sub(e.args[0])
    if e.op == 'not' and e.w == 1:
        inner = e.args[0]
        if inner.op == 'eq': return f'{sub(inner.args[0])} != {sub(inner.args[1])}'
        if inner.op in ('ult', 'slt'):
            sign = '>=u' if inner.op == 'ult' else '>='
            return f'{sub(inner.args[0])} {sign} {sub(inner.args[1])}'
        return f'!({sub(inner)})'
    if e.op in SYMBOLS:
        a, b = e.args[:2]
        if e.op == 'add' and b.is_const and signed(b.value, b.w) < 0:
            return f'({sub(a)} - {-signed(b.value, b.w)})'
        body = f'{sub(a)} {SYMBOLS[e.op]} {sub(b)}'
        return body if depth == 0 or e.op in ('eq', 'ult', 'slt') else f'({body})'
    return f'{e.op}({", ".join(sub(a) for a in e.args)})'
