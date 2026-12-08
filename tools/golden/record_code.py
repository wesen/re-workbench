#!/usr/bin/env python3
"""Record what the original's analysis says about every function of the bundled ELF files (REWB-004).

    .venv-golden/bin/python -I tools/golden/record_code.py            # writes golden/code.json

For each program file below golden/bundle/state (the demos and the toy driver), in a fresh process per file:

    names       ElfBinary: functions, function_names, stubs, pointer_imports, main_address, entry, text_end, strings
    insns       every instruction Capstone decodes for an asm listing (and the PLT entries elf.py reads), with the
                details the lifter uses: mnemonic, op_str, prefix, operands (type, size, access, reg, imm, mem),
                regs_access() (read, written) and groups
    fns         for every function, in order: fn.info, fn.il at the four levels, fn.cfg, fn.context, fn.callers,
                fn.callees, each as the op answers it (Engine.json) with the warnings and unchecked calls it adds
    edges       graph.edges for the whole file

The order matters, and is part of the recording: expressions are hash-consed in one pool per process, and the order
they were first made decides the order of a commutative operation's operands in the text (values.py: make). The
port's test (rust/rewb-wasm/tests/code.rs) does the same things in the same order, from an empty pool.

Some of the original's orders follow Python's string hashing (flow.py: _merge iterates a set of register names), so
every file is recorded under several PYTHONHASHSEED values: `seeded` lists what came out differently, which the
test then does not hold the port to. A seed can only be set for a new process, and -I ignores PYTHONHASHSEED, so the
children run with -s -B -P and a minimal environment (they read the program files built from the original's own
sources, nothing downloaded).
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'
STATE = REPO / 'golden' / 'bundle' / 'state'
SEEDS = (0, 1, 2)


def files():
    return sorted(p.relative_to(STATE).as_posix() for part in ('demos', 'toy') for p in (STATE / part).rglob('*') if p.is_file())


def details(insn):
    """The parts of a Capstone instruction the original's lifter, flow and index read."""
    import capstone
    from capstone import x86 as X
    ops = []
    for o in insn.operands:
        d = {'type': {X.X86_OP_REG: 'reg', X.X86_OP_IMM: 'imm', X.X86_OP_MEM: 'mem'}.get(o.type, str(o.type)), 'size': o.size, 'access': o.access}
        if o.type == X.X86_OP_REG: d['reg'] = insn.reg_name(o.reg)
        elif o.type == X.X86_OP_IMM: d['imm'] = o.imm
        elif o.type == X.X86_OP_MEM:
            m = o.mem
            d['mem'] = {'segment': insn.reg_name(m.segment) if m.segment else None, 'base': insn.reg_name(m.base) if m.base else None,
                        'index': insn.reg_name(m.index) if m.index else None, 'scale': m.scale, 'disp': m.disp}
        ops.append(d)
    read, written = insn.regs_access()
    return {'address': hex(insn.address), 'bytes': insn.bytes.hex(), 'size': insn.size, 'mnemonic': insn.mnemonic, 'op_str': insn.op_str,
            'prefix': list(insn.prefix), 'operands': ops, 'read': [insn.reg_name(r) for r in read],
            'written': [insn.reg_name(r) for r in written], 'groups': sorted(insn.group_name(g) for g in insn.groups)}


def one(rel):
    """Everything about one file, in a fixed order (see the module's doc)."""
    sys.path.insert(0, str(ORIGINAL / 'tools'))
    os.chdir(ORIGINAL)
    import capstone
    from binqlib import engine as E
    from binqlib.elf import ElfFile
    from binqlib.engine import OPS, Fn
    from ninqlib import listing, ops  # noqa: F401  (registers ninq's ops)
    from ninqlib.index import disassembler

    class G(E.Engine):
        """The engine, with values handed over directly ({'k': 'py', 'v': object})."""
        def value(self, a):
            return a['v'] if a.get('k') == 'py' else super().value(a)

    g = G(None)

    def ask(name, **args):
        g.stack = [E.Evidence()]
        try:
            value = g.json(OPS[name](g, {k: ({'k': 'py', 'v': v} if not isinstance(v, str) else {'k': 'lit', 'v': v}) for k, v in args.items()}))
        except Exception as exc:                       # an answer, too: the port must fail the same way
            return {'error': f'{type(exc).__name__}: {exc}'}
        ev = g.stack[0]
        return {'value': value, 'assumes': sorted(ev.assumptions), 'warnings': ev.warnings, 'unchecked': sorted(ev.unchecked)}

    b = ElfFile(STATE / rel).arch()
    h = lambda d: {hex(a): n for a, n in sorted(d.items())}
    out = {'arch': b.arch,
           'names': {'functions': [hex(a) for a in b.functions], 'function_names': h(b.function_names), 'names': h(b.names),
                     'stubs': h(b.stubs), 'pointer_imports': h(b.pointer_imports),
                     'main': hex(b.main_address) if b.main_address is not None else None, 'entry': hex(b.image.entrypoint),
                     'text_end': hex(b.text_end), 'strings': [[hex(a), t] for a, t in b.all_strings()],
                     'relative': h(b.relative)}}
    md = disassembler(b.arch)
    insns = []
    for fn in b.functions:
        for insn in md.disasm(b.read(fn, b.function_end(fn) - fn), fn):
            if insn.id: insns.append(details(insn))
    plain = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
    plain.detail = True
    for start, end, name, *_ in b.sections:
        if name not in ('.plt', '.plt.sec', '.plt.got'): continue
        data = b.read(start, end - start)
        for at in range(0, end - start, 16):
            insns += [{**details(i), 'plt': True} for i in plain.disasm(data[at:at + 16], start + at)]
    out['insns'] = insns
    fns = {}
    for fn in b.functions:
        f = Fn(b, fn)
        fns[hex(fn)] = {
            'info': ask('fn.info', of=f),
            **{level: ask('fn.il', of=f, level=level) for level in ('asm', 'llil', 'mlil', 'hlil')},
            'cfg': ask('fn.cfg', of=f), 'context': ask('fn.context', of=f),
            'callers': ask('fn.callers', of=f), 'callees': ask('fn.callees', of=f),
        }
    out['fns'] = fns
    out['edges'] = ask('graph.edges', of=b)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--one', help='record one file (relative to the bundle state folder) and print it')
    ap.add_argument('--out', default=str(REPO / 'golden' / 'code.json'))
    args = ap.parse_args(argv)
    if args.one:
        print(json.dumps(one(args.one), ensure_ascii=False))
        return 0
    recorded = {}
    for rel in files():
        runs = []
        for seed in SEEDS:
            env = {'PATH': os.environ.get('PATH', '/usr/bin:/bin'), 'PYTHONHASHSEED': str(seed), 'LANG': 'C.UTF-8'}
            text = subprocess.run([sys.executable, '-s', '-B', '-P', __file__, '--one', rel], env=env, capture_output=True, text=True, check=True).stdout
            runs.append(json.loads(text))
        first = runs[0]
        seeded = sorted({f'{fn}:{part}' for r in runs[1:] for fn in first['fns'] for part in first['fns'][fn]
                         if r['fns'][fn][part] != first['fns'][fn][part]})
        if any(r['edges'] != first['edges'] or r['names'] != first['names'] or r['insns'] != first['insns'] for r in runs[1:]):
            seeded.append('file')
        recorded[rel] = {**first, 'seeded': seeded}
        print(f"{rel:50} {len(first['fns']):4} functions {len(first['insns']):5} instructions  seeded: {len(seeded)}", flush=True)
    Path(args.out).write_text(json.dumps({'seeds': list(SEEDS), 'files': recorded}, ensure_ascii=False, indent=None))
    return 0


if __name__ == '__main__':
    sys.exit(main())
