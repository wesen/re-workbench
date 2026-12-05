"""Patterns: do values and events have a given shape?

A pattern is plain data (it comes from JavaScript as JSON). Matching returns a
list of hole fillings; an empty list means no match.
"""
from __future__ import annotations

from .errors import BinqError
from .macho import name_matches
from .values import E, SIZE_OPS, children, signed, strip, walk

COMMUTES = {'add', 'mul', 'and', 'or', 'xor', 'eq', 'ne'}
NEGATED = {'ne': 'eq', 'uge': 'ult', 'sge': 'slt', 'ge': 'slt'}
NAMES = {'lt': 'slt', 'shr': 'lshr', 'sar': 'ashr', 'div': 'udiv'}


def number(p):
    return p if isinstance(p, int) and not isinstance(p, bool) else None


def put(holes, name, value):
    old = holes.get(name)
    if old is None:
        return {**holes, name: value}
    if isinstance(old, E) and isinstance(value, E):
        return holes if strip(old) is strip(value) else None
    return holes if old == value else None


class Matcher:
    """`ctx` gives access to strings, calls and phi options (a Flow or Explorer)."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.binary = ctx.binary

    def values(self, patterns, values, holes):
        """Match a list of argument patterns against a list of values."""
        options = [holes]
        for p, value in zip(patterns, values):
            options = [h2 for h in options for h2 in self.value(p, value, h)]
            if not options: break
        return options

    def value(self, p, e, holes, seen=()):
        kind = p['p']
        if kind == 'any':
            return [holes]
        if kind == 'hole':
            inner = self.value(p['of'], e, holes, seen) if p.get('of') else [holes]
            return [h for h in (put(i, p['name'], e) for i in inner) if h is not None]
        if kind == 'either':
            return [h for q in p['of'] for h in self.value(q, e, holes, seen)]
        if kind == 'contains':
            return self.contains(p['of'], e, holes, set())
        if kind == 'const' and e.is_const:
            return [holes] if (e.value - p['value']) & ((1 << e.w) - 1) == 0 else []
        if e.op == 'phi':
            return self.phi(p, e, holes, seen)
        if kind == 'op':
            return self.op(p, e, holes, seen)
        bare = strip(e)
        if bare is not e:
            return self.value(p, bare, holes, seen)
        if kind == 'const':
            return []
        if kind == 'string':
            return [holes] if e.is_const and self.binary.string_at(e.value) == p['text'] else []
        if kind == 'symbol':
            return [holes] if (e.is_const and e.value == self.binary.symbol(p['name'])) or (e.op == 'import' and name_matches(p['name'], e.args[0])) else []
        if kind == 'arg':
            return [holes] if e.op == 'reg' and e.args[0] == f"arg{p['n']}" or e.op == 'input' and e.args[0] == f"arg{p['n']}" else []
        if kind == 'load':
            return self.value(p['address'], e.args[0], holes, seen) if e.op == 'load' else []
        if kind == 'field':
            if e.op != 'load': return []
            base, off = self.split(e.args[0])
            return self.value(p['base'], base, holes, seen) if off == p['offset'] else []
        if kind == 'result':
            return self.event(p['call'], self.ctx.calls.get(e.args[0]), holes) if e.op == 'result' else []
        if kind == 'out':
            if e.op != 'out' or e.args[1] != p['n'] or e.args[2] != p.get('offset', 0): return []
            return self.event(p['call'], self.ctx.calls.get(e.args[0]), holes)
        raise BinqError(f"'{kind}' is not a value pattern")

    @staticmethod
    def split(e):
        if e.op == 'add' and e.args[1].is_const:
            return e.args[0], signed(e.args[1].value, 64)
        return e, 0

    def phi(self, p, e, holes, seen):
        """Every possible value must match, with the same holes."""
        if e in seen:
            return [holes]
        options = self.ctx.phi_options(e)
        if not options: return []
        found = [holes]
        for option in options:
            found = [h2 for h in found for h2 in self.value(p, option, h, seen + (e,))]
            if not found: return []
        return found

    def contains(self, p, e, holes, seen):
        if e in seen: return []
        seen.add(e)
        out = list(self.value(p, e, holes))
        inner = self.ctx.phi_options(e) if e.op == 'phi' else children(e)
        for x in inner:
            for h in self.contains(p, x, holes, seen):
                if h not in out: out.append(h)
        return out

    def op(self, p, e, holes, seen):
        name = NAMES.get(p['op'], p['op'])
        args = p['args']
        if name in NEGATED:
            if e.op != 'not' or e.w != 1: return []
            return self.op({'op': NEGATED[name], 'args': args}, e.args[0], holes, seen)
        if name == 'gt': return self.op({'op': 'slt', 'args': args[::-1]}, e, holes, seen)
        if name == 'le': return self.op({'op': 'ge', 'args': args[::-1]}, e, holes, seen)
        if name == 'sub' and len(args) == 2 and args[1]['p'] == 'const':
            name, args = 'add', [args[0], {'p': 'const', 'value': -args[1]['value']}]
        if name == 'mul' and len(args) == 2 and args[1]['p'] == 'const' and bin(args[1]['value']).count('1') == 1 and e.op == 'shl':
            name, args = 'shl', [args[0], {'p': 'const', 'value': args[1]['value'].bit_length() - 1}]
        if name not in SIZE_OPS:
            e = strip(e)
        if e.op != name or len(children(e)) != len(args): return []
        out = self.values(args, children(e), holes)
        if name in COMMUTES and len(args) == 2:
            out += [h for h in self.values(args, children(e)[::-1], holes) if h not in out]
        return out

    # --- events ------------------------------------------------------------------
    def event(self, p, ev, holes):
        if ev is None: return []
        kind = p['e']
        if kind == 'call':
            if ev.kind != 'call' or ev.name is None or not name_matches(p['name'], ev.name): return []
            return self.values(p['args'], ev.args, holes)
        if kind == 'vcall':
            v = ev.vcall() if ev.kind == 'call' else None
            if v is None or v[1] != p['slot']: return []
            return self.values(p['args'], ev.args, holes)
        if kind == 'objc':
            if ev.kind != 'call' or ev.text is None or ev.text != p['selector']: return []
            return self.values(p['args'], ev.args, holes)
        if kind == 'store':
            if ev.kind != 'store': return []
            return self.values([p['address'], p['value']], [ev.ptr, ev.value], holes)
        if kind == 'ret':
            return self.value(p['value'], ev.value, holes) if ev.kind == 'ret' else []
        if kind == 'either':
            return [h for q in p['of'] for h in self.event(q, ev, holes)]
        raise BinqError(f"'{kind}' is not an event pattern")

    def find(self, p, events):
        """(event, holes) pairs, in code order."""
        out = []
        if p['e'] == 'seq':
            first = self.find(p['a'], events)
            for ev, holes in self.find(p['b'], events):
                for before, h in first:
                    merged = holes
                    for k, val in h.items():
                        merged = put(merged, k, val) if merged is not None else None
                    if merged is not None and self.ctx.before(before, ev):
                        out.append((ev, merged))
                        break
            return out
        for ev in events:
            for holes in self.event(p, ev, {}):
                if all(not (o is ev and h == holes) for o, h in out):
                    out.append((ev, holes))
        return sorted(out, key=lambda x: x[0].order)
