"""Are two expressions always equal? Try every input, then ask Z3."""
from __future__ import annotations

from functools import lru_cache

import numpy as np

from .values import E, children, mask, rewrite, walk

OPAQUE = {'reg', 'load', 'result', 'out', 'phi', 'unknown', 'stack0', 'input', 'import', 'mem'}


# --- Z3 ----------------------------------------------------------------------------------
def to_z3(e, cache, names):
    import z3
    if e in cache: return cache[e]
    todo = [(e, False)]
    while todo:
        x, ready = todo.pop()
        if x in cache: continue
        if x.op == 'const':
            cache[x] = z3.BitVecVal(x.value, x.w)
            continue
        if x.op in OPAQUE:
            cache[x] = z3.BitVec(names.setdefault(x, f'v{len(names)}'), x.w)
            continue
        if not ready:
            todo.append((x, True))
            todo.extend((a, False) for a in children(x))
            continue
        a = [cache[k] for k in children(x)]
        cache[x] = _z3_op(z3, x, a)
    return cache[e]


def _z3_op(z3, x, a):
    w, bit = x.w, lambda c: z3.If(c, z3.BitVecVal(1, 1), z3.BitVecVal(0, 1))
    op = x.op
    if op == 'add': return a[0] + a[1]
    if op == 'sub': return a[0] - a[1]
    if op == 'mul': return a[0] * a[1]
    if op == 'mulhu': return z3.Extract(2 * w - 1, w, z3.ZeroExt(w, a[0]) * z3.ZeroExt(w, a[1]))
    if op == 'mulhs': return z3.Extract(2 * w - 1, w, z3.SignExt(w, a[0]) * z3.SignExt(w, a[1]))
    if op == 'and': return a[0] & a[1]
    if op == 'or': return a[0] | a[1]
    if op == 'xor': return a[0] ^ a[1]
    if op == 'not': return ~a[0]
    if op == 'neg': return -a[0]
    if op == 'shl': return a[0] << a[1]
    if op == 'lshr': return z3.LShR(a[0], a[1])
    if op == 'ashr': return a[0] >> a[1]
    if op == 'udiv': return z3.If(a[1] == 0, z3.BitVecVal(0, w), z3.UDiv(a[0], a[1]))
    if op == 'sdiv': return z3.If(a[1] == 0, z3.BitVecVal(0, w), a[0] / a[1])
    if op == 'eq': return bit(a[0] == a[1])
    if op == 'ult': return bit(z3.ULT(a[0], a[1]))
    if op == 'slt': return bit(a[0] < a[1])
    if op == 'zext': return z3.ZeroExt(w - x.args[0].w, a[0])
    if op == 'sext': return z3.SignExt(w - x.args[0].w, a[0])
    if op == 'trunc': return z3.Extract(w - 1, 0, a[0])
    if op == 'ite': return z3.If(a[0] == 1, a[1], a[2])
    # not modeled: an unrestricted value is always a safe stand-in
    return z3.BitVec(f'op{x.uid}', w)


def satisfiable(facts, ms=200):
    import z3
    solver, cache, names = z3.Solver(), {}, {}
    solver.set('timeout', ms)
    for f in facts: solver.add(to_z3(f, cache, names) == 1)
    r = solver.check()
    return True if r == z3.sat else False if r == z3.unsat else None


def z3_equal(a, b, extra=(), ms=10000):
    """('yes', None), ('no', example) or ('unknown', why)."""
    import z3
    if any(x.op in ('i2d', 'd2i') for e in (a, b) for x in walk(e)):
        return 'unknown', 'uses decimal numbers, which Z3 does not handle here'
    solver, cache, names = z3.Solver(), {}, {}
    solver.set('timeout', ms)
    for f in extra: solver.add(to_z3(f, cache, names) == 1)
    solver.add(to_z3(a, cache, names) != to_z3(b, cache, names))
    r = solver.check()
    if r == z3.unsat: return 'yes', None
    if r == z3.unknown: return 'unknown', 'Z3 did not finish in time'
    model = solver.model()
    example = {}
    for x, n in names.items():
        v = model[z3.BitVec(n, x.w)]
        if v is not None: example[x] = v.as_long()
    return 'no', example


# --- every input ---------------------------------------------------------------------------
class Unsupported(Exception):
    pass


def np_eval(e, env, cache=None):
    """Evaluate over arrays. `env` maps leaf -> uint64 array."""
    cache = {} if cache is None else cache
    todo = [(e, False)]
    with np.errstate(all='ignore'):
        while todo:
            x, ready = todo.pop()
            if x in cache: continue
            if x.w > 64: raise Unsupported(f'{x.w}-bit value')
            if x.op == 'const':
                cache[x] = np.uint64(x.value)
                continue
            if x in env:
                cache[x] = env[x] & np.uint64(mask(x.w))
                continue
            if x.op in OPAQUE: raise Unsupported('depends on something that is not an input')
            if not ready:
                todo.append((x, True))
                todo.extend((a, False) for a in children(x))
                continue
            cache[x] = _np_op(x, [cache[a] for a in children(x)])
    return cache[e]


def _signed(a, w):
    if w == 64: return np.asarray(a, dtype=np.uint64).astype(np.int64)
    half = np.int64(1 << (w - 1))
    return (np.asarray(a, dtype=np.uint64).astype(np.int64) ^ half) - half


def _mulhu(a, b, w):
    if w <= 32: return (a * b) >> np.uint64(w)
    lo, k = np.uint64(0xffffffff), np.uint64(32)
    al, ah, bl, bh = a & lo, a >> k, b & lo, b >> k
    ll, lh, hl, hh = al * bl, al * bh, ah * bl, ah * bh
    mid = (ll >> k) + (lh & lo) + (hl & lo)
    return hh + (lh >> k) + (hl >> k) + (mid >> k)


def _np_op(x, a):
    w, op, m = x.w, x.op, np.uint64(mask(x.w))
    aw = x.args[0].w
    u = lambda v: np.asarray(v).astype(np.uint64)
    if op == 'add': r = a[0] + a[1]
    elif op == 'sub': r = a[0] - a[1]
    elif op == 'mul': r = a[0] * a[1]
    elif op == 'mulhu': r = _mulhu(a[0], a[1], w)
    elif op == 'mulhs':
        if w <= 32: r = u((_signed(a[0], w) * _signed(a[1], w)) >> np.int64(w))
        else:
            r = _mulhu(a[0], a[1], w)
            r = r - np.where(_signed(a[0], 64) < 0, a[1], np.uint64(0)) - np.where(_signed(a[1], 64) < 0, a[0], np.uint64(0))
    elif op == 'and': r = a[0] & a[1]
    elif op == 'or': r = a[0] | a[1]
    elif op == 'xor': r = a[0] ^ a[1]
    elif op == 'not': r = ~a[0]
    elif op == 'neg': r = np.uint64(0) - a[0]
    elif op == 'shl': r = np.where(a[1] < w, a[0] << np.minimum(a[1], np.uint64(63)), np.uint64(0))
    elif op == 'lshr': r = np.where(a[1] < w, a[0] >> np.minimum(a[1], np.uint64(63)), np.uint64(0))
    elif op == 'ashr': r = u(_signed(a[0], w) >> np.minimum(a[1], np.uint64(w - 1)).astype(np.int64))
    elif op == 'udiv': r = np.where(a[1] == 0, np.uint64(0), a[0] // np.maximum(a[1], np.uint64(1)))
    elif op == 'sdiv':
        p, q = _signed(a[0], w), _signed(a[1], w)
        safe = np.where(q == 0, np.int64(1), q)
        quotient = np.abs(p) // np.abs(safe)
        r = u(np.where(q == 0, np.int64(0), np.where((p < 0) == (q < 0), quotient, -quotient)))
    elif op == 'eq': r = u(a[0] == a[1])
    elif op == 'ult': r = u(a[0] < a[1])
    elif op == 'slt': r = u(_signed(a[0], aw) < _signed(a[1], aw))
    elif op in ('zext', 'trunc'): r = a[0]
    elif op == 'sext': r = u(_signed(a[0], aw))
    elif op == 'ite': r = np.where(np.asarray(a[0]) == 1, a[1], a[2])
    elif op == 'i2d': r = _signed(a[0], 64).astype(np.float64).view(np.uint64)
    elif op == 'd2i':
        number = u(a[0]).view(np.float64)
        if not np.all((number >= -2.0 ** 63) & (number < 2.0 ** 63)): raise Unsupported('decimal number out of range')
        r = u(np.trunc(number).astype(np.int64))
    else: raise Unsupported(op)
    return np.asarray(r, dtype=np.uint64) & m


def exhaustive_equal(a, b, bits, limit=24):
    """Try every input. `bits` maps input leaf -> number of bits."""
    total = sum(bits.values())
    if total > limit: return None
    leaves = list(bits)
    chunk = 1 << min(total, 20)
    for start in range(0, 1 << total, chunk):
        n = np.arange(start, start + chunk, dtype=np.uint64)
        env, shift = {}, 0
        for x in leaves:
            env[x] = (n >> np.uint64(shift)) & np.uint64(mask(bits[x]))
            shift += bits[x]
        try:
            va, vb = np.broadcast_arrays(np_eval(a, env), np_eval(b, env), n)[:2]
        except Unsupported:
            return None
        bad = np.nonzero(va != vb)[0]
        if len(bad):
            return 'no', {x: int(np.broadcast_to(env[x], n.shape)[bad[0]]) for x in leaves}, 1 << total
    return 'yes', None, 1 << total
