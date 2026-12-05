"""ninqlib.binja against a stand-in for Binary Ninja's Python API (the real one needs a license).

The stand-in has only the names binja.py uses, with the shapes Binary Ninja's
API documents: load(), BinaryView.start / get_function_at /
get_functions_containing / parse_types_from_string / define_user_type /
tag_types / create_tag_type / add_tag / set_comment_at /
update_analysis_and_wait / create_database, Function.name / llil / mlil /
hlil / set_comment_at / add_tag / set_user_instr_highlight, and
HighlightStandardColor.
"""
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
pytest.importorskip('lief'), pytest.importorskip('capstone')


class Insn:
    def __init__(self, address, text): self.address, self.text = address, text
    def __str__(self): return self.text


class IL:
    def __init__(self, rows): self.rows = rows
    @property
    def instructions(self): return iter(self.rows)


class Function:
    def __init__(self, view, start, name):
        self.view, self.start, self.name = view, start, name
        self.hlil = IL([Insn(start, 'return 0')])
        self.mlil = IL([Insn(start, 'rax = 0')])
        self.llil = IL([Insn(start, 'rax = 0'), Insn(start + 2, '<return> jump(pop)')])
        self.comments, self.tags, self.highlights = {}, [], {}

    def set_comment_at(self, addr, text): self.comments[addr] = text
    def add_tag(self, kind, data, addr=None, auto=False, arch=None): self.tags.append((kind, data, addr))
    def set_user_instr_highlight(self, addr, color): self.highlights[addr] = color


class View:
    def __init__(self, start):
        self.start = start
        self.functions = {start + 0x1330: Function(self, start + 0x1330, 'sub_1330')}
        self.tag_types, self.types, self.saved = {}, {}, None

    def get_function_at(self, a): return self.functions.get(a)
    def get_functions_containing(self, a): return [f for s, f in self.functions.items() if s <= a < s + 0x100]
    def parse_types_from_string(self, text): return types.SimpleNamespace(types={'CCFDictionary': object()} if 'CCFDictionary' in text else {})
    def define_user_type(self, name, t): self.types[name] = t
    def create_tag_type(self, name, icon): self.tag_types[name] = icon
    def add_tag(self, addr, kind, data): pass
    def set_comment_at(self, addr, text): pass
    def update_analysis_and_wait(self): pass
    def create_database(self, path): self.saved = path; return True


@pytest.fixture
def bn(monkeypatch):
    module = types.ModuleType('binaryninja')
    views = {}
    module.load = lambda path, update_analysis=True: views.setdefault(path, View(0x400000))
    module.enums = types.SimpleNamespace(HighlightStandardColor=types.SimpleNamespace(RedHighlightColor='red!', OrangeHighlightColor='orange!'))
    monkeypatch.setitem(sys.modules, 'binaryninja', module)
    monkeypatch.setenv('NINQ_BACKEND', 'binja')
    from ninqlib import binja
    binja._views.clear()
    return binja, views


def test_listing_moves_addresses(bn, tmp_path):
    binja, _ = bn
    f = tmp_path / 'prog'
    f.write_bytes(b'')
    rows = binja.listing(f, 0x1330, 'llil', base=0)
    assert rows == [{'address': '0x1330', 'text': 'rax = 0', 'backend': 'binja'}, {'address': '0x1332', 'text': '<return> jump(pop)', 'backend': 'binja'}]
    assert binja.wanted()


def test_write_layer(bn, tmp_path):
    binja, views = bn
    f = tmp_path / 'prog'
    f.write_bytes(b'')
    layer = types.SimpleNamespace(changes=[
        {'kind': 'types', 'c': 'struct CCFDictionary { void *vtable; void *ref; };', 'fn': None, 'at': None},
        {'kind': 'rename', 'fn': 0x1330, 'at': None, 'name': 'CRasterToESCP::Skip()', 'by': 'wesen'},
        {'kind': 'comment', 'fn': 0x1330, 'at': 0x1383, 'text': 'first read', 'by': 'wesen'},
        {'kind': 'tag', 'fn': 0x1330, 'at': None, 'name': 'accessor', 'by': 'agent-7'},
        {'kind': 'highlight', 'fn': 0x1330, 'at': 0x1383, 'color': 'orange'},
    ])
    counts = binja.write_layer(layer, f, tmp_path / 'out.bndb', base=0)
    assert counts == {'types': 1, 'rename': 1, 'comment': 1, 'tag': 1, 'highlight': 1}
    view = views[str(f.resolve())]
    fn = view.functions[0x401330]
    assert fn.name == 'CRasterToESCP::Skip()'
    assert fn.comments == {0x401383: 'first read (wesen)'}
    assert fn.tags == [('accessor', ' (agent-7)', None)]
    assert fn.highlights == {0x401383: 'orange!'}
    assert 'CCFDictionary' in view.types and view.saved.endswith('out.bndb')


def test_missing_api_says_so(monkeypatch):
    monkeypatch.setitem(sys.modules, 'binaryninja', None)
    from binqlib.errors import BinqError
    from ninqlib import binja
    binja._views.clear()
    with pytest.raises(BinqError, match="can't be imported"):
        binja.view('/bin/true')
