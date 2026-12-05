"""A function at four levels, like Binary Ninja's ILs, from binq's own analysis.

  asm   the instructions
  llil  what each instruction changes (registers and memory), replayed
        through binq's lifter; values are written in terms of the function's
        inputs, so this already reads like SSA
  mlil  the events binq finds: calls with their arguments, stores, branches
        and returns
  hlil  pseudo-C: the events as statements, with labels and gotos between
        blocks. It is simpler than Binary Ninja's HLIL: there is no
        structuring into if/while.

Names from the annotation layer are used: renamed functions, and names given
to values (rename-value).
"""
from __future__ import annotations

from binqlib.flow import short
from binqlib.values import text

from .index import disassembler


def asm(binary, fn):
    md = disassembler(binary.arch)
    end = binary.function_end(fn)
    out = []
    for insn in md.disasm(binary.read(fn, end - fn), fn):
        if insn.id == 0: continue
        out.append({'address': hex(insn.address), 'bytes': insn.bytes.hex(), 'text': f'{insn.mnemonic} {insn.op_str}'.strip()})
    return out


class Namer:
    """Value text, with the layer's names for values put in."""

    def __init__(self, flow, layer):
        self.flow = flow
        names = layer.value_names() if layer else {}
        self.names = sorted(((e, n) for (f, e), n in names.items() if f == flow.start), key=lambda x: -len(x[0]))

    def __call__(self, e):
        import re
        t = text(e, self.flow) if e is not None else '?'
        for expr, name in self.names:
            t = t.replace(expr, name)
        return re.sub(r'\(sp - (\d+)\)', lambda m: f'&var_{int(m.group(1)):x}', t)


# How many arguments some imported functions take. Other imports are guessed (see call_args).
ARITY = {'CFDictionaryGetValue': 2, 'CFDictionarySetValue': 3, 'CFDictionaryCreateMutable': 4, 'CFStringCreateWithCString': 3,
         'CFNumberCreate': 3, 'CFNumberGetValue': 3, 'CFRelease': 1, 'CFRetain': 1, 'CFGetTypeID': 1, 'CFEqual': 2,
         'dlopen': 2, 'dlsym': 2, 'dlclose': 1, 'malloc': 1, 'free': 1, 'calloc': 2, 'memcpy': 3, 'memset': 3,
         'strcmp': 2, 'strncmp': 3, 'strlen': 1, 'printf': 1, 'fprintf': 2, 'puts': 1, 'atoi': 1, 'strtol': 3,
         'fopen': 2, 'fclose': 1, 'fwrite': 4, 'fread': 4, 'fgets': 3, 'sscanf': 2, 'snprintf': 3, 'sprintf': 2, 'write': 3, 'read': 3}


def arity(flow, e):
    """Arguments a call passes, if known: from ARITY, or from the inputs the called function reads (same binary)."""
    import re
    from binqlib.macho import split_name
    if e.name and split_name(e.name)[0] in ARITY: return ARITY[split_name(e.name)[0]]
    binary = getattr(flow, 'binary', None)
    target = getattr(e, 'target', None)
    address = target.value if target is not None and target.is_const else None
    if binary is None or address is None or address not in binary.function_names: return None
    cache = binary.notes.setdefault('arity', {})
    if address not in cache:
        try:
            from binqlib.flow import analyze
            callee = analyze(binary, address)
            cache[address] = None                 # while working it out (recursion)
            seen = []
            for ev in callee.events:
                values = [getattr(ev, 'value', None), getattr(ev, 'ptr', None)]
                if ev.kind == 'call':
                    k = arity(callee, ev)
                    # an argument register passed on unchanged in its own place shows nothing about what the callee reads
                    values += [a for i, a in enumerate((ev.args or [])[:k if k is not None else 8]) if text(a, callee) != f'arg{i}']
                seen += [int(n) for v in values if v is not None for n in re.findall(r'\barg(\d)\b', text(v, callee))]
            cache[address] = max(seen) + 1 if seen else 0
        except Exception:
            cache[address] = None
    return cache[address]


def call_args(args, name, count=None):
    """The arguments a call really passes. Without a known count, registers that still hold the caller's own input,
    or that a call changed, are left off the end."""
    texts = [name(a) for a in (args or [])]
    if count is not None: return texts[:count]
    while texts and (texts[-1].startswith('unknown(') or texts[-1] == f'arg{len(texts) - 1}'):
        texts.pop()
    return texts


def llil(flow, layer=None):
    name = Namer(flow, layer)
    rows = []
    for b in flow.order:
        if b not in flow.ins: continue
        s = flow.ins[b].copy()
        for insn in flow.blocks[b].insns:
            s.addr, s.last = insn.address, frozenset()
            before = dict(s.regs)
            kind, target = flow.lift.flow(insn)
            effects = []
            if kind == 'next':
                stores = flow.lift.step(insn, s)
                effects += [f'{reg} = {name(v)}' for reg, v in s.regs.items() if before.get(reg) is not v]
                effects += [f'[{name(p)}].{w} = {name(v)}' for p, v, w in stores]
            elif kind in ('call', 'icall'):
                from binqlib.values import const
                where = const(target) if kind == 'call' else flow.lift.target(insn, s)
                callee = flow.binary.code_name(where.value) if where is not None and where.is_const else None
                effects.append(f"call {short(callee) if callee else name(where)}")
                flow._call(insn, where, s, b, None)
            elif kind == 'branch':
                effects.append(f'if ({name(flow.lift.branch_condition(insn, s))}) goto {hex(target) if target is not None else "?"}')
            elif kind == 'ret':
                effects.append(f'return {name(s.get(flow.conv.ret))}')
            elif kind == 'jump':
                effects.append(f'goto {hex(target)}' if target is not None else 'goto ?')
            rows.append({'address': hex(insn.address), 'insn': f'{insn.mnemonic} {insn.op_str}'.strip(), 'effects': effects})
    return rows


IDIOMS = []          # (call pattern, fn(holes as text) -> text, fragment name), from fragments' .idiom()


def idiom_text(flow, e, name):
    if not IDIOMS: return None
    from binqlib.match import Matcher
    for pattern, fn, _ in IDIOMS:
        found = Matcher(flow).event(pattern, e, {})
        if found:
            holes = {k: (name(v) if hasattr(v, 'op') else str(v)) for k, v in found[0].items()}
            out = fn(holes)
            if isinstance(out, str): return out
    return None


def event_text(flow, e, name):
    if e.kind == 'call':
        said = idiom_text(flow, e, name)
        if said is not None: return said
        callee = short(e.name) if e.name else f'(*{name(e.target)})'
        args = ', '.join(call_args((e.args or [])[:8], name, arity(flow, e)))
        return f'{callee}({args})' + (' [tail]' if e.tail else '')
    if e.kind == 'store':
        return f'*(int{e.w}_t *)({name(e.ptr)}) = {name(e.value)}'
    if e.kind == 'branch':
        return f'branch on {name(e.value)}'
    if e.kind == 'ret':
        return f'return {name(e.value)}'
    if e.kind == 'string':
        return f'uses "{e.text}"'
    return e.kind


def mlil(flow, layer=None):
    name = Namer(flow, layer)
    return [{'address': hex(e.addr), 'kind': e.kind, 'text': event_text(flow, e, name)} for e in flow.events if e.kind != 'string']


def hlil(flow, layer=None):
    """Pseudo-C lines, one per statement, with the address each came from."""
    name = Namer(flow, layer)
    by_block = {}
    for e in flow.events:
        if e.kind != 'string': by_block.setdefault(e.block, []).append(e)
    blocks = sorted(b for b in flow.blocks if b in flow.ins)
    targeted = {t for b in blocks for t in flow.blocks[b].succs if t != _next(blocks, b) or len(flow.blocks[t].preds) > 1}
    lines = [{'address': hex(flow.start), 'text': f'{flow.binary.function_names.get(flow.start, flow.name)}'}, {'address': hex(flow.start), 'text': '{'}]
    for b in blocks:
        if b in targeted and b != flow.start:
            lines.append({'address': hex(b), 'text': f'L_{b:x}:'})
        for e in by_block.get(b, []):
            if e.kind == 'branch':
                continue
            lines.append({'address': hex(e.addr), 'text': '    ' + event_text(flow, e, name) + ';'})
        succs = flow.blocks[b].succs
        if len(succs) == 2:
            taken = [t for t in succs if t != _next(blocks, b)] or [succs[0]]
            t = taken[0]
            cond = flow.edge_condition(b, t)
            lines.append({'address': hex(flow.blocks[b].insns[-1].address), 'text': f'    if ({name(cond) if cond is not None else "?"}) goto L_{t:x};'})
            other = [s for s in succs if s != t][0]
            if other != _next(blocks, b):
                lines.append({'address': hex(flow.blocks[b].insns[-1].address), 'text': f'    goto L_{other:x};'})
        elif len(succs) == 1 and succs[0] != _next(blocks, b):
            lines.append({'address': hex(flow.blocks[b].insns[-1].address), 'text': f'    goto L_{succs[0]:x};'})
    lines.append({'address': hex(flow.end), 'text': '}'})
    return lines


def _next(blocks, b):
    i = blocks.index(b)
    return blocks[i + 1] if i + 1 < len(blocks) else None
