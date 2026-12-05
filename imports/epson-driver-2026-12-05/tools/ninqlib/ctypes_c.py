"""C declarations: struct layouts for patterns, tables and field references.

Declarations come from scripts (bin.types.declare), fragments (.types) and
the annotation layer. They're parsed with pycparser; sizes and alignment are
those of 64-bit macOS and Linux (LP64). C only: write `struct`, not `class`.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from binqlib.errors import BinqError, closest

PRELUDE = '''
typedef signed char int8_t; typedef unsigned char uint8_t; typedef short int16_t; typedef unsigned short uint16_t;
typedef int int32_t; typedef unsigned int uint32_t; typedef long long int64_t; typedef unsigned long long uint64_t;
typedef unsigned long size_t; typedef long ssize_t; typedef long intptr_t; typedef unsigned long uintptr_t; typedef _Bool bool;
typedef const void *CFTypeRef; typedef const void *CFStringRef; typedef const void *CFDictionaryRef; typedef void *CFMutableDictionaryRef;
typedef const void *CFArrayRef; typedef const void *CFNumberRef; typedef const void *CFDataRef; typedef long CFIndex;
'''
PRELUDE_LINES = PRELUDE.count('\n')
BASIC = {('char',): (1, True), ('signed', 'char'): (1, True), ('unsigned', 'char'): (1, False), ('_Bool',): (1, False),
         ('short',): (2, True), ('short', 'int'): (2, True), ('unsigned', 'short'): (2, False), ('unsigned', 'short', 'int'): (2, False),
         ('int',): (4, True), ('signed',): (4, True), ('signed', 'int'): (4, True), ('unsigned',): (4, False), ('unsigned', 'int'): (4, False),
         ('long',): (8, True), ('long', 'int'): (8, True), ('unsigned', 'long'): (8, False), ('unsigned', 'long', 'int'): (8, False),
         ('long', 'long'): (8, True), ('long', 'long', 'int'): (8, True), ('unsigned', 'long', 'long'): (8, False),
         ('unsigned', 'long', 'long', 'int'): (8, False), ('float',): (4, True), ('double',): (8, True), ('void',): (1, False)}


@dataclass
class Member:
    name: str
    offset: int
    size: int
    type: str
    kind: str                 # 'int', 'float', 'ptr', 'cstr', 'cfstr', 'struct', 'array'
    signed: bool = True
    inner: object = None      # Struct for 'struct'; (Member, count) for 'array'


@dataclass
class Struct:
    name: str
    size: int
    align: int
    members: list = field(default_factory=list)

    def json(self):
        return {'name': self.name, 'size': self.size, 'fields': [{'name': m.name, 'offset': m.offset, 'size': m.size, 'type': m.type} for m in self.members]}


class Types:
    def __init__(self):
        self.structs, self.typedefs, self.texts = {}, {}, []

    def declare(self, text):
        if text in self.texts: return
        from pycparser import c_ast, c_parser
        try:
            ast = c_parser.CParser().parse(PRELUDE + ''.join(t + '\n' for t in self.texts) + text)
        except Exception as exc:
            msg = str(exc)
            raise BinqError(f'This C declaration could not be read: {msg}', 'ninq reads C structs and typedefs (write struct, not class)')
        self.texts.append(text)
        self.structs, self.typedefs = {}, {}
        for node in ast.ext:
            if isinstance(node, c_ast.Typedef):
                self.typedefs[node.name] = node.type
            elif isinstance(node, c_ast.Decl) and isinstance(node.type, c_ast.Struct) and node.type.decls is not None:
                self.structs[node.type.name] = node.type
        self._layouts = {}

    # --- layouts ---------------------------------------------------------------------------------------------
    def layout(self, name):
        if name not in self._layouts:
            node = self.structs.get(name)
            if node is None and name in self.typedefs:
                from pycparser import c_ast
                t = self.typedefs[name]
                if isinstance(t, c_ast.TypeDecl) and isinstance(t.type, c_ast.Struct):
                    node = t.type if t.type.decls is not None else self.structs.get(t.type.name)
            if node is None:
                near = closest(name, list(self.structs) + list(self.typedefs))
                raise BinqError(f"No struct '{name}' has been declared", ('Did you mean ' + ' or '.join(near) + '?') if near else "Declare it with bin.types.declare('struct …')")
            self._layouts[name] = self._struct(name, node)
        return self._layouts[name]

    def _struct(self, name, node):
        offset, align, members = 0, 1, []
        for d in node.decls or []:
            m = self._member(d.name, d.type)
            offset = (offset + m[1] - 1) // m[1] * m[1]
            members.append(Member(d.name, offset, m[0], m[2], m[3], m[4], m[5]))
            offset += m[0]
            align = max(align, m[1])
        size = (offset + align - 1) // align * align
        return Struct(name, size, align, members)

    def _member(self, name, t):
        """(size, align, type text, kind, signed, inner)"""
        from pycparser import c_ast
        if isinstance(t, c_ast.PtrDecl):
            inner = t.type
            text = self._text(t)
            if isinstance(inner, c_ast.TypeDecl) and isinstance(inner.type, c_ast.IdentifierType) and inner.type.names[-1] == 'char':
                return 8, 8, text, 'cstr', False, None
            return 8, 8, text, 'ptr', False, None
        if isinstance(t, c_ast.ArrayDecl):
            count = int(t.dim.value, 0) if t.dim is not None else 0
            size, align, text, kind, signed, inner = self._member(name, t.type)
            return size * count, align, f'{text}[{count}]', 'array', signed, (Member(name, 0, size, text, kind, signed, inner), count)
        if isinstance(t, c_ast.TypeDecl):
            base = t.type
            if isinstance(base, c_ast.Struct):
                s = self.layout(base.name) if base.decls is None else self._struct(base.name or '(anonymous)', base)
                return s.size, s.align, f'struct {s.name}', 'struct', False, s
            if isinstance(base, c_ast.IdentifierType):
                names = tuple(base.names)
                if names in BASIC:
                    size, signed = BASIC[names]
                    return size, size, ' '.join(names), 'float' if names[-1] in ('float', 'double') else 'int', signed, None
                if len(names) == 1 and names[0] in self.typedefs:
                    target = self.typedefs[names[0]]
                    size, align, text, kind, signed, inner = self._member(name, target)
                    if names[0] == 'CFStringRef': kind = 'cfstr'
                    return size, align, names[0], kind, signed, inner
                raise BinqError(f"Unknown type '{' '.join(names)}' for '{name}'")
        if isinstance(t, c_ast.FuncDecl):
            return 8, 8, 'function', 'ptr', False, None
        raise BinqError(f"ninq can't lay out '{name}' ({type(t).__name__})")

    def _text(self, t):
        from pycparser import c_generator
        return c_generator.CGenerator().visit(t).strip() or 'pointer'

    # --- questions ---------------------------------------------------------------------------------------------
    def offset(self, path):
        """'Struct.member.inner' -> byte offset."""
        name, *rest = path.split('.')
        if not rest: raise BinqError(f"'{path}' needs a member: Struct.member")
        s, total = self.layout(name), 0
        for part in rest:
            m = next((m for m in s.members if m.name == part), None)
            if m is None:
                near = closest(part, [m.name for m in s.members])
                raise BinqError(f"struct {s.name} has no member '{part}'", ('Did you mean ' + ' or '.join(near) + '?') if near else 'It has: ' + ', '.join(m.name for m in s.members))
            total += m.offset
            s = m.inner if m.kind == 'struct' else s
        return total

    def binq_type(self, text):
        """A C type (perhaps ending in [] or [N]) as binq's table type, and its count (None if none given)."""
        import re
        text = text.strip()
        count = None
        m = re.search(r'\[(\d*)\]\s*$', text)
        if m:
            count = int(m.group(1)) if m.group(1) else None
            text = text[:m.start()].strip()
        if text.startswith('struct') and '{' in text:
            self.declare(f'{text.rstrip(";")} ;'.replace('struct {', 'struct __ninq_row {', 1) if 'struct {' in text else text + ';')
            name = '__ninq_row' if 'struct {' in text else text.split()[1]
            return self._binq(self.layout(name)), count
        if text.startswith('struct '):
            return self._binq(self.layout(text.split()[1])), count
        return self._binq(self.layout(text)), count

    def _binq(self, s):
        fields, at = [], 0
        for m in s.members:
            if m.offset > at: fields.append([f'_pad{at}', {'t': 'pad', 'n': m.offset - at}])
            fields.append([m.name, self._field(m)])
            at = m.offset + m.size
        if s.size > at: fields.append([f'_pad{at}', {'t': 'pad', 'n': s.size - at}])
        return {'t': 'struct', 'fields': fields}

    def _field(self, m):
        if m.kind == 'struct': return self._binq(m.inner)
        if m.kind == 'array': return {'t': 'array', 'of': self._field(m.inner[0]), 'n': m.inner[1]}
        if m.kind in ('cstr', 'cfstr'): return {'t': m.kind}
        if m.kind == 'ptr': return {'t': 'ptr'}
        if m.kind == 'float': return {'t': 'bytes', 'n': m.size}
        return {'t': ('i' if m.signed else 'u') + str(m.size * 8)}


TYPES = Types()
