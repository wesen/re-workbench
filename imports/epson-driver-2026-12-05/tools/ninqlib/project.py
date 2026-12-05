"""Several binaries as one project: imports land on exports, and by-name pointers become links.

A link by name: some method stores the result of dlsym(…, "Name") or
CFBundleGetFunctionPointerForName(…, CFSTR("Name")) into a member of its
object, and a method of the same class later calls through that member.
The call is then taken to go to the export called Name, wherever it is in
the project. Answers that use such a link list assumption L1.
"""
from __future__ import annotations

from pathlib import Path

from binqlib import epson
from binqlib.engine import Fn
from binqlib.errors import BinqError, closest
from binqlib.macho import split_name
from binqlib.values import strip, text

from . import index as X

# calls that turn a name into a function pointer: name -> which argument is the name (fragments add more with .link())
BY_NAME = {'dlsym': 1, 'CFBundleGetFunctionPointerForName': 1}


class Project:
    def __init__(self, files, arch=None):
        self.files, self.arch_name = files, arch       # [(label, MachFile or ElfFile)]
        self._graph = None

    def binaries(self):
        out = []
        for label, f in self.files:
            name = self.arch_name if self.arch_name in f.slices else (next(iter(f.slices)) if len(f.slices) == 1 else None)
            if name is None: raise BinqError(f'{f.path.name} holds {len(f.slices)} processor versions', "Choose one: project(...).arch('arm64')")
            b = f.arch(name)
            b.notes['project'] = self
            out.append((label, b))
        return out

    def bin(self, name):
        found = [b for label, b in self.binaries() if name in (label, b.file.path.name, b.file.path.stem.removeprefix('lib'))]
        if not found:
            labels = [label for label, _ in self.binaries()]
            near = closest(name, labels)
            raise BinqError(f"The project has no binary '{name}'", ('Did you mean ' + ' or '.join(near) + '?') if near else 'It has: ' + ', '.join(labels))
        return found[0]

    def exports(self):
        out = {}
        for label, b in self.binaries():
            for s in b.image.exported_symbols:
                n = s.name[1:] if getattr(b, 'format', None) != 'elf' and s.name.startswith('_') else s.name
                if s.value: out.setdefault(n, (b, s.value))
        return out

    # --- links by name -------------------------------------------------------------------------------------
    def name_links(self):
        """{(binary, class, offset): name} from stores of by-name pointers into members."""
        out = {}
        for label, b in self.binaries():
            idx = X.build(b)
            for fn, sites in idx.calls.items():
                if not any(s.name in BY_NAME for s in sites): continue
                flow = Fn(b, fn).flow
                cls = split_name(b.function_names.get(fn, ''))[0].rpartition('::')[0]
                for e in flow.events:
                    if e.kind != 'store': continue
                    v = strip(e.value)
                    if v.op != 'result': continue
                    call = flow.calls.get(v.args[0])
                    if call is None or call.name not in BY_NAME or len(call.args or []) <= BY_NAME[call.name]: continue
                    arg = strip(call.args[BY_NAME[call.name]])
                    name = b.string_at(arg.value) if arg.is_const else None
                    offset = member_offset(e.ptr)
                    if name and offset is not None and cls:
                        out[(b, cls, offset)] = name
        return out

    def link_of(self, b, fn, event):
        """Where a call through a member goes, if a link names it: (binary, address, name) or None."""
        if event.target is None or event.name: return None
        t = strip(event.target)
        if t.op != 'load': return None
        offset = member_offset(t.args[0])
        cls = split_name(b.function_names.get(fn, ''))[0].rpartition('::')[0]
        name = self.name_links().get((b, cls, offset))
        if not name: return None
        found = self.exports().get(name)
        return (found[0], found[1], name) if found else (None, None, name)

    # --- one call graph over every binary ----------------------------------------------------------------------
    def graph(self, g):
        if self._graph: return self._graph
        nodes, edges, owner = {}, {}, {}
        exports = self.exports()
        for label, b in self.binaries():
            g.uses(b)
            idx = X.build(b)
            for f in b.functions:
                key = (b.file.path.name, f)
                nodes[key] = b.function_names.get(f, f'sub_{f:x}')
                owner[key] = b
            for f, sites in idx.calls.items():
                for s in sites:
                    if s.target in b.function_names:
                        edges.setdefault((b.file.path.name, f), []).append(((b.file.path.name, s.target), s.at, 'direct'))
                    elif s.name and s.name in exports:
                        ob, addr = exports[s.name]
                        edges.setdefault((b.file.path.name, f), []).append(((ob.file.path.name, addr), s.at, 'import'))
                    elif s.kind == 'icall':
                        flow = Fn(b, f).flow
                        e = flow.calls.get(s.at)
                        found = self.link_of(b, f, e) if e is not None else None
                        if found and found[0] is not None:
                            edges.setdefault((b.file.path.name, f), []).append(((found[0].file.path.name, found[1]), s.at, 'link'))
                        elif e is not None and e.vcall() is not None:
                            # a virtual call: any class's method in that slot (assumption V1)
                            for target in slot_methods(b, e.vcall()[1]):
                                edges.setdefault((b.file.path.name, f), []).append(((b.file.path.name, target), s.at, 'virtual'))
                                g.evidence.assumptions['V1'] = "A virtual call can reach the method in its slot of any class in the same file"
        self._graph = (nodes, edges, owner)
        return self._graph


def slot_methods(b, slot):
    """Functions of this file found at `slot` in its vtables."""
    cache = b.notes.setdefault('slots', {})
    if slot not in cache:
        from binqlib.engine import VTable
        found = set()
        for name in list(b.by_name):
            if not name.startswith('vtable for '): continue
            try: target = VTable(b, name[len('vtable for '):]).slot(slot)
            except Exception: continue
            if isinstance(target, str) and target in b.by_name and b.by_name[target] in b.function_names: found.add(b.by_name[target])
        cache[slot] = sorted(found)
    return cache[slot]


def is_this(e):
    e = strip(e)
    return e.op in ('reg', 'input') and e.args and e.args[0] == 'arg0'


def member_offset(e):
    """n for an address 'arg0 + n' (0 for arg0 itself): a member of the object a method works on."""
    e = strip(e)
    if is_this(e): return 0
    if e.op == 'add' and len(e.args) == 2:
        x, y = e.args
        if y.is_const and is_this(x): return y.value
        if x.is_const and is_this(y): return x.value
    return None


def open_project(g, spec):
    from binqlib.elf import open_program
    files = []
    for item in spec:
        if isinstance(item, str) and item.startswith('epson:') and item[6:] in ('driver',) or (isinstance(item, str) and item.startswith('epson:driver')):
            version = item.partition('@')[2]
            for name in ('rastertoescpII', 'EPConvertManager', 'ESCPLib'):
                key = f'{name}@{version}' if version else name
                path = g.host.may_read(epson.resolve(f'epson:{key}', g.host.swaps))
                if path.is_file(): files.append((name, path))
            continue
        path = g.host.may_read(epson.resolve(item, g.host.swaps))
        files.append((Path(item).name.split('@')[0].removeprefix('epson:'), path))
    out, seen = [], set()
    for label, path in files:
        if path in seen: continue
        seen.add(path)
        if path not in g.files: g.files[path] = open_program(path)
        out.append((label, g.files[path]))
    return Project(out)
