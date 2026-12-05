"""Checking the called function: compiled programs, run for real and compared.

One program has the called functions inside the same file. The other has them in
a separate library, where binq can't see their code.
"""
import json
import platform
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip('lief'), pytest.importorskip('quickjs'), pytest.importorskip('capstone')
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from binqlib.callee import checker  # noqa: E402
from binqlib.engine import Summary  # noqa: E402
from binqlib.host import Host  # noqa: E402
from binqlib.macho import MachFile  # noqa: E402
from binqlib.values import const  # noqa: E402

pytestmark = pytest.mark.skipif(platform.system() != 'Darwin' or not shutil.which('c++'), reason='needs a Mac C++ compiler')
ARCHS, LEVELS = ('arm64', 'x86_64'), ('-O0', '-O1', '-O2', '-Os')
both = pytest.mark.parametrize('arch', ARCHS)
every = pytest.mark.parametrize('level', LEVELS)

HEADER = '''
#include <stdarg.h>
#include <string.h>
struct Pair { int a, b; };
struct Big { int v[8]; };
struct Box { int x; Big get(const int *k); };
struct Node { virtual void take(int *p); virtual ~Node(); };
struct Taker : Node { void take(int *p) override; };
namespace ns { void two(const int *a, int *b); struct Tool { static void copy(const int *a, int *b); }; }
void look(const int *p); int peek(const int *p); int peek_deep(const int *p, int n); void touch(int *p);
void keep(int *p); void keep_two_down(int *p); void keep_three(int *p); void keep_in_struct(int *p); void keep_pair(int *p, int *q);
void later(); void later_big();
int *same(int *p); int *same_two_down(int *p);
void count_down(int *p, int n); void count_and_keep(int *p, int n); int even(const int *p, int n); int odd(const int *p, int n);
void walk_off(int *p, int n); void write_far(int *p); void write_before(int *p);
void fp(double d, const int *a, int *b);
void set_b(Pair *p); void set_one(int *p);
Big make(int n);
void by_pointer(void (*f)(int *), int *p); void by_method(Node *n, int *p);
void vararg(int n, ...); void pass_vararg(int *p);
void many(int a, int b, int c, int d, int e, int f, int g, int h, int i, int *p); void pass_tenth(int *p);
void copy_pointer(int *p); void in_struct(int *p); void swap_in(int *p, int *q);
void sometimes(int *p, int n); int *pick(int *p, int *q, int n); void through_choice(int *p, int *q, int n); void as_number(int *p);
void store_pair(int *p); extern int *saved, *saved2; extern Big slot; extern int *volatile vsaved;
struct Holder { int *p; int n; }; extern Holder held;
'''
OTHER = HEADER + '''
int *saved, *saved2; Big slot; Holder held; int *volatile vsaved; unsigned long number;
void look(const int *p) { *const_cast<int *>(p) = 9; }
int peek(const int *p) { return *p + 1; }
int peek_deep(const int *p, int n) { return n > 0 ? peek_deep(p, n - 1) + 1 : peek(p); }
void touch(int *p) { *p = 5; }
void keep(int *p) { saved = p; }
void keep_two_down(int *p) { keep(p); }
void keep_three(int *p) { touch(p); keep_two_down(p); }
void keep_in_struct(int *p) { held.n = 3; held.p = p; }
void keep_pair(int *p, int *q) { saved = p; saved2 = q; }
void later() { if (saved) *saved = 5; if (held.p) *held.p = 5; if (vsaved) *vsaved = 5; if (number) *(int *)(number ^ 0x55) = 5; }
int *same(int *p) { return p; }
int *same_two_down(int *p) { touch(p); return same(p); }
void count_down(int *p, int n) { *p = n; if (n > 0) count_down(p, n - 1); }
void count_and_keep(int *p, int n) { *p = n; if (n > 0) count_and_keep(p, n - 1); else saved = p; }
int even(const int *p, int n) { return n == 0 ? *p : odd(p, n - 1); }
int odd(const int *p, int n) { return n == 0 ? 0 : even(p, n - 1); }
void walk_off(int *p, int n) { for (int i = 0; i < n; i++) p[i] = 5; }
void write_far(int *p) { p[1] = 5; }
void write_before(int *p) { p[-1] = 5; }
namespace ns { void two(const int *a, int *b) { *b = *a + 4; } void Tool::copy(const int *a, int *b) { *b = *a + 4; } }
void fp(double d, const int *a, int *b) { *b = *a + (int)d; }
void set_b(Pair *p) { p->b = 5; }
void set_one(int *p) { *p = 1; }
Big make(int n) { Big b; for (int i = 0; i < 8; i++) b.v[i] = n + i; return b; }
Big Box::get(const int *k) { x = 5; return make(*k); }
void Node::take(int *p) { *p = 1; }
Node::~Node() {}
void Taker::take(int *p) { saved = p; }
void by_pointer(void (*f)(int *), int *p) { f(p); }
void by_method(Node *n, int *p) { n->take(p); }
void vararg(int n, ...) { va_list ap; va_start(ap, n); saved = va_arg(ap, int *); va_end(ap); }
void pass_vararg(int *p) { vararg(1, p); }
void many(int a, int b, int c, int d, int e, int f, int g, int h, int i, int *p) { slot.v[0] = a + b + c + d + e + f + g + h + i; saved = p; }
void pass_tenth(int *p) { many(1, 2, 3, 4, 5, 6, 7, 8, 9, p); }
void copy_pointer(int *p) { memcpy(&saved, &p, sizeof p); }
static void __attribute__((noinline)) keep_holder(const Holder *h) { saved = h->p; }
void in_struct(int *p) { Holder h = {p, 3}; keep_holder(&h); }
void swap_in(int *p, int *q) { int t = *p; *p = *q; *q = t; }
void sometimes(int *p, int n) { if (n == 12345) saved = p; *p = n; }
int *pick(int *p, int *q, int n) { return n ? p : q; }
void through_choice(int *p, int *q, int n) { int *r = n ? p : q; *r = 5; }
void as_number(int *p) { number = (unsigned long)p ^ 0x55; }
void store_pair(int *p) { int *both[2] = {p, p}; memcpy(&held, both, sizeof both); held.n = 1; }
'''
MAIN = HEADER + '''
#include <stdio.h>
extern "C" {
int const_write() { int x = 7; look(&x); return x; }
int const_safe() { int x = 7; int y = peek(&x); return x * 10 + y * 0; }
int const_deep() { int x = 7; peek_deep(&x, 3); return x; }
int const_loop() { int x = 7; even(&x, 4); return x; }
int kept() { int x; keep(&x); x = 7; later(); return x; }
int kept_two_down() { int x; keep_two_down(&x); x = 7; later(); return x; }
int kept_three() { int x; keep_three(&x); x = 7; later(); return x; }
int kept_in_struct() { int x; keep_in_struct(&x); x = 7; later(); return x; }
int kept_recursive() { int x; count_and_keep(&x, 3); x = 7; later(); return x; }
int not_kept() { int x; touch(&x); x = 7; later(); return x; }
int not_kept_recursive() { int x; count_down(&x, 3); x = 7; later(); return x; }
int returned() { int x; int *q = same(&x); x = 7; *q = 5; return x; }
int returned_two_down() { int x; int *q = same_two_down(&x); x = 7; *q = 5; return x; }
int returned_read() { int x; int *q = same(&x); x = 1; int a = *q; x = 2; return *q - a; }
int picked() { int x, y; int *q = pick(&x, &y, 1); x = 7; *q = 5; return x; }
int choice() { int x = 7, y = 7; through_choice(&x, &y, 1); return x; }
int walked() { volatile int a[4] = {7, 7, 7, 7}; walk_off((int *)&a[0], 3); return a[1]; }
int far() { Pair p = {7, 7}; write_far(&p.a); return p.b; }
int before() { Pair p = {7, 7}; write_before(&p.b); return p.a; }
int namespace_write() { int a = 1, b = 7; ns::two(&a, &b); return b; }
int static_write() { int a = 1, b = 7; ns::Tool::copy(&a, &b); return b; }
int float_write() { int a = 1, b = 7; fp(2.0, &a, &b); return b; }
int interior() { Pair s; s.a = 1; s.b = 2; set_b(&s); int r = s.b; set_one(&s.b); return r; }
int hidden_result() { Box b; b.x = 7; int k = 1; Big g = b.get(&k); return b.x + 0 * g.v[0]; }
int reuse() { Big b; b.v[0] = 7; b = make(3); return b.v[0]; }
int function_pointer() { int x; by_pointer(keep, &x); x = 7; later(); return x; }
int method_call() { Taker t; int x; by_method(&t, &x); x = 7; later(); return x; }
int variable_arguments() { int x; pass_vararg(&x); x = 7; later(); return x; }
int tenth_argument() { int x; pass_tenth(&x); x = 7; later(); return x; }
int copied() { int x; copy_pointer(&x); x = 7; later(); return x; }
int through_struct() { int x; in_struct(&x); x = 7; later(); return x; }
int swapped() { int x = 7, y = 5; swap_in(&x, &y); return x; }
int rarely() { int x; sometimes(&x, 2); x = 7; later(); return x; }
int disguised() { int x; as_number(&x); x = 7; later(); return x; }
int stored_twice() { int x; store_pair(&x); x = 7; later(); return x; }
int neighbour() { int x = 7, y = 3; touch(&y); peek(&x); return x; }
}
int main() {
  const struct { const char *n; int (*f)(); } all[] = {
#define T(f) {#f, f},
    T(const_write) T(const_safe) T(const_deep) T(const_loop) T(kept) T(kept_two_down) T(kept_three) T(kept_in_struct) T(kept_recursive) T(not_kept)
    T(not_kept_recursive) T(returned) T(returned_two_down) T(returned_read) T(picked) T(choice) T(walked) T(far) T(before) T(namespace_write) T(static_write)
    T(float_write) T(interior) T(hidden_result) T(reuse) T(function_pointer) T(method_call) T(variable_arguments) T(tenth_argument) T(copied) T(through_struct)
    T(swapped) T(rarely) T(disguised) T(stored_twice) T(neighbour) };
  for (auto &t : all) { saved = saved2 = nullptr; vsaved = nullptr; held.p = nullptr; extern unsigned long number; number = 0; printf("%s %d\\n", t.n, t.f()); }
}
'''
NAMES = [x[2:-1] for x in MAIN.replace('\n', ' ').split() if x.startswith('T(') and x != 'T(f)']
# what must stay exact, at every optimization level
EXACT = ('const_safe', 'const_deep', 'const_loop', 'neighbour')


@pytest.fixture(scope='session')
def programs(tmp_path_factory):
    folder, out = tmp_path_factory.mktemp('calls'), {}
    (folder / 'other.cpp').write_text(OTHER)
    (folder / 'main.cpp').write_text(MAIN)
    for arch in ARCHS:
        for level in LEVELS:
            flags = ['c++', '-arch', arch, '-mmacosx-version-min=11.0', '-std=c++17', level, '-fno-inline', '-fno-unroll-loops', '-fno-vectorize']
            one, split, lib = folder / f'one{arch}{level}', folder / f'split{arch}{level}', folder / f'lib{arch}{level}.dylib'
            for command in ([*flags, '-o', str(one), str(folder / 'main.cpp'), str(folder / 'other.cpp')],
                            [*flags, '-dynamiclib', '-o', str(lib), str(folder / 'other.cpp')],
                            [*flags, '-o', str(split), str(folder / 'main.cpp'), str(lib)]):
                done = subprocess.run(command, capture_output=True, text=True)
                if done.returncode: pytest.skip(done.stderr[-300:])
            out[arch, level, 'one'], out[arch, level, 'split'] = one, split
    return out


def summary(path, arch, name):
    b = MachFile(path).arch(arch)
    fn = type('F', (), {'binary': b, 'address': b.function(name)})()
    s = Summary(fn, {'kind': 'ret', 'bytes': 4, 'signed': True}, {}, [], None)
    return s, s.explore()


def ask(path, arch, name):
    s, x = summary(path, arch, name)
    got = [s.outcome(x, kind, value) for _, kind, value, _ in x.outcomes]
    return got[0] if len(got) == 1 else got


TRUTH = {}


def real(path, arch):
    if path not in TRUTH:
        try:
            done = subprocess.run(['arch', '-' + arch, str(path)], capture_output=True, text=True)
            lines = done.stdout.split()
            TRUTH[path] = dict(zip(lines[::2], map(int, lines[1::2]))) if done.returncode == 0 else None
        except OSError:
            TRUTH[path] = None
    if TRUTH[path] is None: pytest.skip(f'this Mac cannot run {arch}')
    return TRUTH[path]


# --- the called code is visible ------------------------------------------------------------------------------------
@both
@every
def test_never_a_wrong_number(programs, arch, level):
    path = programs[arch, level, 'one']
    truth = real(path, arch)
    assert len(truth) == len(NAMES) == 36
    for name in NAMES:
        s, x = summary(path, arch, name)
        got = [s.outcome(x, kind, value) for _, kind, value, _ in x.outcomes]
        if len(got) == 1 and isinstance(got[0], int) and got[0] != truth[name]:
            # can't be followed (a call through a pointer, or the pointer lies on the stack), and the answer says so
            assert name in ('method_call', 'variable_arguments', 'tenth_argument', 'through_struct') and x.used(), name


@both
@every
@pytest.mark.parametrize('name', EXACT)
def test_safe_cases_stay_exact(programs, arch, level, name):
    if (name, level) == ('neighbour', '-O0'): pytest.skip('without optimization the compiler saves the address itself on the stack')
    path = programs[arch, level, 'one']
    s, x = summary(path, arch, name)
    assert [s.outcome(x, kind, value) for _, kind, value, _ in x.outcomes] == [real(path, arch)[name]]
    assert not x.used()


@both
@every
@pytest.mark.parametrize('name', ['not_kept', 'not_kept_recursive'])
def test_a_safe_number_survives_a_later_call(programs, arch, level, name):
    path = programs[arch, level, 'one']
    assert ask(path, arch, name) == real(path, arch)[name] == 7


def status(path, arch, function, reg, size):
    b = MachFile(path).arch(arch)
    found = checker(b).check(const(b.function(function)), reg, size)
    return found[0]


CASES = [('peek', 0, 0, 'safe'), ('peek_deep', 0, 0, 'safe'), ('even', 0, 0, 'safe'), ('touch', 0, 4, 'safe'), ('count_down', 0, 4, 'safe'),
         ('same', 0, 4, 'safe'), ('swap_in', 0, 4, 'safe'), ('swap_in', 1, 4, 'safe'), ('ns::two', 0, 0, 'safe'), ('ns::two', 1, 4, 'safe'),
         ('look', 0, 0, 'unsafe'), ('keep', 0, 4, 'unsafe'), ('keep_two_down', 0, 4, 'unsafe'), ('keep_three', 0, 4, 'unsafe'),
         ('keep_in_struct', 0, 4, 'unsafe'), ('count_and_keep', 0, 4, 'unsafe'), ('write_far', 0, 4, 'unsafe'), ('write_before', 0, 4, 'unsafe'),
         ('sometimes', 0, 4, 'unsafe'), ('as_number', 0, 4, 'unsafe')]


@both
@every
@pytest.mark.parametrize('function,arg,size,want', CASES, ids=[f'{c[0]}-{c[1]}' for c in CASES])
def test_what_the_check_says(programs, arch, level, function, arg, size, want):
    reg = (['x0', 'x1'] if arch == 'arm64' else ['rdi', 'rsi'])[arg]
    assert status(programs[arch, level, 'one'], arch, function, reg, size) == want


@both
@every
@pytest.mark.parametrize('function', ['by_method', 'by_pointer', 'walk_off', 'in_struct', 'pass_vararg', 'pass_tenth', 'copy_pointer', 'store_pair'])
def test_never_called_safe_without_proof(programs, arch, level, function):
    reg = {'by_method': 1, 'by_pointer': 1}.get(function, 0)
    assert status(programs[arch, level, 'one'], arch, function, (['x0', 'x1'] if arch == 'arm64' else ['rdi', 'rsi'])[reg], 4) != 'safe'


# --- the called code is in another file ------------------------------------------------------------------------------
@both
@every
def test_a_wrong_number_is_always_marked(programs, arch, level):
    """Without the called code, A11 and A12 are taken for granted. Every answer that relies on them says so."""
    path = programs[arch, level, 'split']
    truth, wrong = real(path, arch), []
    for name in NAMES:
        s, x = summary(path, arch, name)
        got = [s.outcome(x, kind, value) for _, kind, value, _ in x.outcomes]
        if len(got) == 1 and isinstance(got[0], int) and got[0] != truth[name]:
            wrong.append(name)
            if name == 'interior': continue          # see test_known_wrong_answers
            assert x.used(), name
    assert 'const_write' in wrong and 'kept' in wrong         # the assumptions still matter there


def run(code, path, **more):
    host = Host(out=lambda s: None, read=[path.parent], **more)
    problem = host.execute(code)
    assert problem is None, problem
    return host


@both
@pytest.mark.parametrize('name', ['const_write', 'kept'])
def test_strict_mode_and_why(programs, arch, name):
    path = programs[arch, '-O1', 'split']
    q = f"bin('{path}').fn('{name}').summarize(f => f.ret({{bytes: 4}})).output()"
    host = run(f'report({q}); report({q}.why()); report({q}.strict())', path)
    assert host.reports[0] == 7
    called, rule = {'const_write': ('look', 'A11'), 'kept': ('keep', 'A12')}[name]
    (text,) = host.reports[1]['not_checked']
    assert f'the call to {called} at 0x' in text and rule in text and f'the code of {called} is not in this file' in text
    assert called in host.reports[2]['unknown']
    assert host.notes == [f'Report 1 relies on {text}', f'Report 2 relies on {text}', f'Report 3 relies on {text}']
    assert run(f'report({q})', path, strict=True).reports == host.reports[2:]
    # with the code at hand, the same question needs no assumption
    path = programs[arch, '-O1', 'one']
    q = f"bin('{path}').fn('{name}').summarize(f => f.ret({{bytes: 4}})).output()"
    plain, why = run(f'report({q}); report({q}.why())', path).reports
    assert 'unknown' in plain and why['not_checked'] == []


@both
def test_verdicts_and_claims_name_the_call(programs, arch):
    path = programs[arch, '-O1', 'split']
    start = f"const s = bin('{path}').fn('kept').summarize(f => f.ret({{bytes: 4}}))\nconst e = s.equals(sym.fn({{x: 8}}, c => c.x.mul(0).add(7)))\n"
    verdict, claim, strict, strict_claim = run(start + "report(e); report(claim('c').step('a', e)); report(e.strict()); report(claim('c').step('a', e).strict())", path).reports
    assert verdict['answer'] == 'yes' and 'keep' in verdict['not_checked'][0]
    assert claim['steps'][0]['not_checked'] == verdict['not_checked']
    assert strict['answer'] == 'unknown' and strict_claim['answer'] == 'unknown'


@both
def test_matches_and_guards_are_marked(programs, arch, tmp_path):
    (tmp_path / 'other.c').write_text('void use(int n) {} int more(int n) { return n; }')
    (tmp_path / 'main.cpp').write_text('''
extern "C" void use(int); extern "C" int more(int); void fill(int *p); void later();
extern "C" void f() { int x, y = 3; fill(&x); y = more(y); use(x); }
extern "C" void g() { int x; fill(&x); use(x); }
extern "C" void h() { int x; fill(&x); later(); if (x == 5) use(1); }
int main() { f(); g(); h(); }''')
    flags = ['-arch', arch, '-mmacosx-version-min=11.0', '-O1', '-fno-inline']
    subprocess.run(['cc', *flags, '-dynamiclib', '-o', str(tmp_path / 'lib.dylib'), str(tmp_path / 'other.c')], check=True)
    (tmp_path / 'fill.cpp').write_text('void fill(int *p) { *p = 1; } void later() {}')
    subprocess.run(['c++', *flags, '-dynamiclib', '-o', str(tmp_path / 'fill.dylib'), str(tmp_path / 'fill.cpp')], check=True)
    path = tmp_path / 'main'
    subprocess.run(['c++', *flags, '-o', str(path), str(tmp_path / 'main.cpp'), str(tmp_path / 'lib.dylib'), str(tmp_path / 'fill.dylib')], check=True)
    ask = lambda name, tail: run(f"report(bin('{path}').fn('{name}').calls(code.call('use', $.n)){tail}.why())", path).reports[0]['not_checked']
    assert len(ask('f', ".pick('n').text ? '' : ''") if False else ask('f', '.count()')) == 1     # another call came between
    assert ask('g', '.count()') == []                           # what fill wrote, read at once
    assert len(ask('h', '.one().guard()')) == 1
    host = Host(out=lambda s: None, read=[tmp_path], strict=True)
    assert 'relies on the call to fill' in host.execute(f"report(bin('{path}').fn('f').calls(code.call('use', $.n)).count())")


@both
def test_values_taken_out_with_run_are_marked_too(programs, arch):
    path = programs[arch, '-O1', 'split']
    q = f"bin('{path}').fn('kept').summarize(f => f.ret({{bytes: 4}})).output()"
    host = run(f'report(1); const x = {q}.run(); report({{x: x + 1}})', path)
    assert host.reports == [1, {'x': 8}]
    (note,) = host.notes
    assert note.startswith('Report 2 may rely on the call to keep at 0x')
    assert run(f'const x = {q}.run(); report({q})', path).notes[0].startswith('Report 1 relies on the call to keep at 0x')


@both
def test_strict_says_where_it_belongs(programs, arch):
    path = programs[arch, '-O1', 'one']
    host = Host(out=lambda s: None, read=[path.parent])
    assert 'strict() comes after the question' in host.execute(f"report(bin('{path}').fn('kept').strict().calls())")


@both
def test_known_wrong_answers(programs, arch):
    """Kept honest: these are still wrong when the called code is not visible (spec, section 15)."""
    for level in LEVELS:
        path = programs[arch, level, 'split']
        truth = real(path, arch)
        for name in ('interior',):
            got = ask(path, arch, name)
            if isinstance(got, int) and got != truth[name]: return
    pytest.fail('interior is no longer wrong: update the spec')


# --- loops ------------------------------------------------------------------------------------------------------------
LOOPS = '''
int *saved; int total;
void late(int *p, int n) {                    // keeps the pointer, but only in the sixth round
  int *volatile a = 0, *volatile b = 0, *volatile c = 0, *volatile d = 0, *volatile e = 0;
  for (int i = 0; i < n; i++) { if (e) saved = e; e = d; d = c; c = b; b = a; a = p; }
}
void late_write(int *p, int n) {              // writes next to the number, but only in the fifth round
  int *volatile a = p, *volatile b = p, *volatile c = p, *volatile d = p;
  for (int i = 0; i < n; i++) { *d = 1; d = c; c = b; b = a; a = p + 1; }
}
int *late_return(int *p, int n) {
  int *volatile a = 0, *volatile b = 0, *volatile c = 0, *volatile d = 0;
  for (int i = 0; i < n; i++) { d = c; c = b; b = a; a = p; }
  return d;
}
void pieces(int *p, int n) {                  // the same stack bytes as one number, and as two
  union { long whole; int half[2]; } volatile u; u.whole = 0;
  for (int i = 0; i < n; i++) { if (i & 1) u.whole = i; else if (i & 2) { u.half[0] = i; u.half[1] = *p; } else total += u.half[1]; }
  *p = (int)u.whole;
}
int plain(const int *p, int n) { int s = 0; for (int i = 0; i < n; i++) for (int j = 0; j < i; j++) s += *p; return s; }
int main(int n, char **v) { int x = 7; late(&x, n); late_write(&x, n); pieces(&x, n); return late_return(&x, n) ? plain(&x, n) : 0; }
'''


@pytest.fixture(scope='session')
def loops(tmp_path_factory):
    folder, out = tmp_path_factory.mktemp('loops'), {}
    (folder / 'a.c').write_text(LOOPS)
    for arch in ARCHS:
        for level in LEVELS:
            out[arch, level] = folder / f'a{arch}{level}'
            done = subprocess.run(['cc', '-arch', arch, '-mmacosx-version-min=11.0', level, '-fno-inline', '-fno-unroll-loops', '-fno-vectorize',
                                   '-o', str(out[arch, level]), str(folder / 'a.c')], capture_output=True, text=True)
            if done.returncode: pytest.skip(done.stderr[-300:])
    return out


def all_effects(path, arch, after, monkeypatch):
    from binqlib import callee
    monkeypatch.setattr(callee, 'GROW_AFTER', after)
    b = MachFile(path).arch(arch)
    return {(name, reg): checker(b).effect(a, reg) for a, name in b.function_names.items()
            for reg in (('x0', 'x1') if arch == 'arm64' else ('rdi', 'rsi')) if b.function_end(a) > a}


@both
@every
@pytest.mark.parametrize('which', ['calls', 'loops'])
def test_growing_only_loses_precision(request, programs, loops, monkeypatch, arch, level, which):
    """What comes into a block may only grow after some visits. That must never hide a write or a kept pointer."""
    path = programs[arch, level, 'one'] if which == 'calls' else loops[arch, level]
    never, now, always = (all_effects(path, arch, n, monkeypatch) for n in (10 ** 9, 4, 0))
    assert len(never) > (60 if which == 'calls' else 9)
    for key, exact in never.items():
        for grown in (now[key], always[key]):
            if grown.unknown: continue                  # can't tell
            assert not exact.unknown, key
            if exact.keeps: assert grown.keeps, key
            if exact.returns: assert grown.returns, key
            if exact.reads_stack: assert grown.reads_stack, key
            if not grown.anywhere:
                assert not exact.anywhere, key
                for a, b in exact.writes: assert any(c <= a and b <= d for c, d in grown.writes), key


@both
@every
@pytest.mark.parametrize('after', [0, 4, 10 ** 9])
def test_slow_loops_are_seen(loops, monkeypatch, arch, level, after):
    from binqlib import callee
    monkeypatch.setattr(callee, 'GROW_AFTER', after)
    b = MachFile(loops[arch, level]).arch(arch)
    reg = 'x0' if arch == 'arm64' else 'rdi'
    said = {name: checker(b).check(const(b.function(name)), reg, size)[0] for name, size in
            (('late', 4), ('late_write', 4), ('pieces', 4), ('plain', 0))}
    assert said['late'] == said['late_write'] == 'unsafe'
    assert said['plain'] == 'safe'
    if after: assert said['pieces'] != 'unsafe'
    back = checker(b).effect(b.function('late_return'), reg)
    assert back.returns or back.unknown


# --- limits --------------------------------------------------------------------------------------------------------------
def test_too_many_functions_is_not_safe(tmp_path, monkeypatch):
    from binqlib import callee
    body = ''.join(f'int f{i}(const int *p) {{ return f{i - 1}(p) + {i}; }}\n' for i in range(1, 30))
    (tmp_path / 'a.c').write_text('int f0(const int *p) { return *p; }\n' + body + 'int main() { int x = 7; return f29(&x); }')
    subprocess.run(['cc', '-arch', 'arm64', '-O1', '-fno-inline', '-fno-optimize-sibling-calls', '-o', str(tmp_path / 'a'), str(tmp_path / 'a.c')], check=True)

    def answer(limit, *warm):
        monkeypatch.setattr(callee, 'MAX_CLOSURE', limit)
        b = MachFile(tmp_path / 'a').arch('arm64')
        for name in warm: checker(b).check(const(b.function(name)), 'x0', 0)
        return checker(b).check(const(b.function('f29')), 'x0', 0)[0]
    assert answer(100) == 'safe'
    assert answer(10) == 'unchecked'
    assert answer(10, 'f5', 'f12', 'f20') == 'unchecked'         # the answer does not depend on what was asked before
    monkeypatch.setattr(callee, 'MAX_BYTES', 60)
    assert answer(100) == answer(100, 'f5', 'f12', 'f20') == 'unchecked'


@pytest.mark.parametrize('name,reg,size', [
    ('int const&', 1, 0)])
def test_names_do_not_show_registers(name, reg, size):
    from binqlib.ctypes_ import registers, write_sizes
    assert write_sizes('ns::f(int const*, int*)')(1) == 4
    assert write_sizes('f(double, int const*, int*)')(1) == 4 and write_sizes('f(double, int const*, int*)')(0) == 0
    assert write_sizes('A::f(int const*)', hidden=True)(1) is None
    assert write_sizes('A::A(int const*, int*)')(1) == 0
    assert write_sizes('f(E, int*)')(1) is None
    assert write_sizes('f(int, ...)')(1) is None
    assert write_sizes('A::f(int const*) const')(0) == 0
    assert registers('operator new(unsigned long)', 'arm64') == 1 and registers('A::f(int)', 'x86_64') == 3
    assert registers('f(int, ...)', 'arm64') is None and registers('memcpy', 'arm64') is None
    assert json.dumps([name, reg, size])
