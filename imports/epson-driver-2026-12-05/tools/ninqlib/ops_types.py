"""Types: declarations, field names in patterns, tables in data, and field references."""
from __future__ import annotations

from binqlib import engine as E
from binqlib.engine import OPS, Fn, binary, op
from binqlib.errors import BinqError
from binqlib.macho import split_name
from binqlib.values import walk

from .ctypes_c import TYPES


# v.field(x, 'Struct.member'): resolve names to offsets when a plan's patterns are read
_pattern = E.Engine.pattern


def _resolve(p):
    if isinstance(p, dict):
        out = {k: _resolve(v) for k, v in p.items()}
        if out.get('p') == 'field' and isinstance(out.get('offset'), str):
            out['offset'] = TYPES.offset(out['offset'])
        return out
    if isinstance(p, list): return [_resolve(x) for x in p]
    return p


E.Engine.pattern = lambda self, p: _resolve(_pattern(self, p))


@op('types.get')
def _(g, a):
    b = binary(g, a)
    g.uses(b)
    return TYPES.layout(g.value(a['name'])).json()


@op('data.as')
def _(g, a):
    t, count = TYPES.binq_type(g.value(a['c']))
    given = g.value(a['count'])
    args = {'of': a['of'], 'type': {'k': 'lit', 'v': t}, 'count': {'k': 'lit', 'v': given if given is not None else count},
            'bytes': a['bytes'], 'until': {'k': 'lit', 'v': None}}
    if args['count']['v'] is None and g.value(a['bytes']) is None:
        raise BinqError('data.as() needs a size.', "End the type with [N], or give {count: N} or {bytes: N}")
    return OPS['data.array'](g, args)


def field_offset(g, type_name, field):
    if isinstance(field, int): return field
    return TYPES.offset(f'{type_name}.{field}')


def is_member_access(e, offset):
    """load/store address 'arg0 + offset' (or arg0 itself for offset 0)."""
    from .project import member_offset
    return member_offset(e) == offset


@op('types.refs')
def _(g, a):
    """Reads and writes of a struct member through `this`, in the methods of the class with the same name."""
    b = binary(g, a)
    g.uses(b, *E.CODE)
    type_name, field = g.value(a['type']), g.value(a['field'])
    offset = field_offset(g, type_name, field)
    g.evidence.assumptions['T1'] = f'In the methods of {type_name}, the first argument is a {type_name} (this)'
    out = []
    for start, name in sorted(b.function_names.items()):
        if split_name(name)[0].rpartition('::')[0] != type_name: continue
        fn = Fn(b, start)
        flow = g.flow(fn)
        for e in flow.events:
            if e.kind == 'store' and is_member_access(e.ptr, offset):
                out.append({'fn': name, 'at': hex(e.addr), 'kind': 'write', 'value': E.text(e.value, flow)})
                continue
            values = [v for v in [e.value, e.target, *(e.args or [])] if v is not None]
            for v in values:
                if any(x.op == 'load' and is_member_access(x.args[0], offset) for x in walk(v)):
                    out.append({'fn': name, 'at': hex(e.addr), 'kind': 'read'})
                    break
    return out
