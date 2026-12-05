"""Binary Ninja as a second backend, when its Python API can be imported.

ninq's own analysis (binq's lifter, the index, the pseudo-C listings) is the
default and needs nothing else. With Binary Ninja (a license with headless
Python: Commercial or Ultimate), two things get better:

  fn.il('llil' | 'mlil' | 'hlil')   Binary Ninja's real ILs, instead of ninq's
                                    replay of binq's analysis
  ninq layer FILE --binja OUT.bndb  the annotation layer written into a
                                    Binary Ninja database: names, comments,
                                    tags and C types, by the layer's authors

Select it with NINQ_BACKEND=binja. Everything else (patterns, evidence,
gates, actions) stays ninq's: the answers' bases and assumptions don't change
with the backend, except that listings say which backend made them.

The calls used are from Binary Ninja's public Python API (binaryninja.load,
Function.llil/mlil/hlil, .instructions, Function.name, set_comment_at,
add_tag, BinaryView.parse_types_from_string, define_user_type,
create_database). This module was written without a Binary Ninja install;
`tests/test_ninq_binja.py` checks it against a stand-in with the same names.
"""
from __future__ import annotations

import os
from pathlib import Path

from binqlib.errors import BinqError

LEVELS = {'llil': 'llil', 'mlil': 'mlil', 'hlil': 'hlil'}
_views = {}


def wanted():
    return os.environ.get('NINQ_BACKEND', '').lower() in ('binja', 'binaryninja')


def module():
    try:
        import binaryninja
    except ImportError as exc:
        raise BinqError("NINQ_BACKEND=binja, but Binary Ninja's Python API can't be imported",
                        'Install it from your Binary Ninja folder (scripts/install_api.py), or unset NINQ_BACKEND') from exc
    return binaryninja


def view(path):
    """A BinaryView for a file, analysed once per process."""
    path = str(Path(path).resolve())
    if path not in _views:
        bn = module()
        bv = bn.load(path, update_analysis=True)
        if bv is None: raise BinqError(f'Binary Ninja could not open {path}')
        _views[path] = bv
    return _views[path]


def function(bv, address):
    f = bv.get_function_at(address)
    if f is None:
        found = bv.get_functions_containing(address)
        f = found[0] if found else None
    if f is None: raise BinqError(f'Binary Ninja has no function at {address:#x}')
    return f


def listing(path, address, level, base=0):
    """Rows {address, text} of one IL level, as Binary Ninja writes them. `base` is where ninq maps the file's first
    byte; Binary Ninja may load the file elsewhere (position-independent ELF files), so addresses are moved both ways."""
    bv = view(path)
    slide = bv.start - base
    f = function(bv, address + slide)
    il = getattr(f, LEVELS[level])
    if il is None: raise BinqError(f'Binary Ninja has no {level.upper()} for {f.name} (analysis may have been skipped)')
    return [{'address': hex(i.address - slide), 'text': str(i), 'backend': 'binja'} for i in il.instructions]


# --- the layer, into a Binary Ninja database --------------------------------------------------------------
def write_layer(layer, binary_path, out, base=0):
    """Write a ninq layer into a .bndb next to the analysis. Returns counts by kind."""
    bv = view(binary_path)
    slide = bv.start - base
    layer_changes = [{**c, **{k: c[k] + slide for k in ('fn', 'at') if isinstance(c.get(k), int)}} for c in layer.changes]
    counts = {}
    types = [c['c'] for c in layer_changes if c['kind'] == 'types']
    if types:
        parsed = bv.parse_types_from_string('\n'.join(types))
        for name, t in parsed.types.items():
            bv.define_user_type(name, t)
        counts['types'] = len(parsed.types)
    for c in layer_changes:
        kind = c['kind']
        where = c.get('fn') if c.get('fn') is not None else c.get('at')
        if kind == 'types' or where is None: continue
        f = bv.get_function_at(c['fn']) if c.get('fn') is not None else None
        who = f" ({c['by']})" if c.get('by') else ''
        if kind == 'rename' and f is not None:
            f.name = c['name']
        elif kind == 'comment':
            at = c.get('at') if c.get('at') is not None else c['fn']
            (f.set_comment_at(at, c['text'] + who) if f is not None else bv.set_comment_at(at, c['text'] + who))
        elif kind == 'tag':
            if c['name'] not in bv.tag_types: bv.create_tag_type(c['name'], '#')
            if f is not None: f.add_tag(c['name'], (c.get('why') or '') + who, c.get('at'))
            else: bv.add_tag(c['at'], c['name'], (c.get('why') or '') + who)
        elif kind == 'note':
            at = c.get('at') if c.get('at') is not None else c['fn']
            (f.set_comment_at(at, c['text'] + who) if f is not None else bv.set_comment_at(at, c['text'] + who))
        elif kind == 'highlight' and f is not None and c.get('at') is not None:
            colors = module().enums.HighlightStandardColor
            color = getattr(colors, f"{c.get('color', 'red').capitalize()}HighlightColor", colors.RedHighlightColor)
            f.set_user_instr_highlight(c['at'], color)
        elif kind == 'rename-value' and f is not None:
            continue                       # names for values have no stable home in Binary Ninja's variables yet
        else:
            continue
        counts[kind] = counts.get(kind, 0) + 1
    bv.update_analysis_and_wait()
    if not bv.create_database(str(out)): raise BinqError(f'Binary Ninja could not write {out}')
    return counts
