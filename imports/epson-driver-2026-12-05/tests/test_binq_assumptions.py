"""Small programs that break binq's assumptions on purpose.

binq may answer "unknown". It must not give a wrong number, except where an
assumption from the spec (section 4.4) is broken. Those cases are listed here
too, so that the list stays honest.
"""
import platform
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip('lief'), pytest.importorskip('quickjs'), pytest.importorskip('capstone')
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from binqlib.engine import Summary, Unknown  # noqa: E402
from binqlib.macho import MachFile  # noqa: E402

pytestmark = pytest.mark.skipif(platform.system() != 'Darwin' or not shutil.which('c++'), reason='needs a Mac C++ compiler')
both = pytest.mark.parametrize('arch', ['arm64', 'x86_64'])

OTHER = '''
int *saved;
extern "C" void keep(int *p) { saved = p; }
extern "C" int *get() { return saved; }
extern "C" void nothing() {}
void keep_number(int *p) { saved = p; }
void later() { *saved = 5; }
void look(const int *p) { *const_cast<int *>(p) = 9; }
'''
MAIN = '''
#include <stdio.h>
extern "C" void keep(int *p);
extern "C" int *get();
extern "C" void nothing();
extern int *saved;
void keep_number(int *p); void later(); void look(const int *p);
struct Box { int a, b; };
extern "C" {
int saved_write() { int x; keep(&x); int *q = get(); x = 7; *q = 5; return x; }
int global_write() { int x; keep(&x); int **g = &saved; x = 7; **g = 5; return x; }
int saved_read() { int x; keep(&x); int *q = get(); x = 1; int a = *q; x = 2; return *q - a; }
int array_write(unsigned i) { volatile int a[4] = {1, 2, 3, 4}; a[i & 3] = 5; return a[1]; }
int array_read(unsigned i) { volatile int a[4] = {1, 2, 3, 4}; int b = a[i & 3]; a[1] = 9; return a[i & 3] - b; }
int argument_write(Box *p) { int x; keep(&x); x = 7; p->b = 5; return x; }
int before_write(int **p) { int *q = *p; int x; keep(&x); x = 7; *q = 5; return x; }
int loop_read(int *p) { int total = 0; for (int i = 0; i < 2; i++) { int a = *p; *p = a + 1; nothing(); total += *p - a; } return total; }
int loop_alias(int *p, int *q) { int a = 0, b = 0; for (int i = 0; i < 3; i++) { *q = i; if (i == 1) a = *p; if (i == 2) b = *p; } return b - a; }
int const_write() { int x = 7; look(&x); return x; }
int kept_number() { int x; keep_number(&x); x = 7; later(); return x; }
}
int main() {
  Box b = {0, 0}; int n = 0; int *p = &n;
  printf("%d %d %d %d %d %d %d %d %d %d %d", saved_write(), global_write(), saved_read(), array_write(1), array_read(1), argument_write(&b),
         before_write(&p), loop_read(&n), loop_alias(&n, &n), const_write(), kept_number());
}
'''
NAMES = ['saved_write', 'global_write', 'saved_read', 'array_write', 'array_read', 'argument_write', 'before_write', 'loop_read', 'loop_alias',
         'const_write', 'kept_number']


@pytest.fixture(scope='session')
def programs(tmp_path_factory):
    folder, out = tmp_path_factory.mktemp('assumptions'), {}
    (folder / 'other.cpp').write_text(OTHER)
    (folder / 'main.cpp').write_text(MAIN)
    for arch in ('arm64', 'x86_64'):
        for level in ('-O0', '-O1', '-O2'):
            path = folder / f'{arch}{level}'
            done = subprocess.run(['c++', '-arch', arch, '-mmacosx-version-min=11.0', level, '-fno-inline', '-fno-unroll-loops', '-fno-vectorize', '-o', str(path),
                                   str(folder / 'main.cpp'), str(folder / 'other.cpp')], capture_output=True, text=True)
            if done.returncode: pytest.skip(done.stderr[-200:])
            out[arch, level] = path
    return out


def ask(path, arch, name):
    b = MachFile(path).arch(arch)
    fn = type('F', (), {'binary': b, 'address': b.function(name)})()
    s = Summary(fn, {'kind': 'ret', 'bytes': 4}, {}, [], None)
    x = s.explore()
    got = [s.outcome(x, kind, value) for _, kind, value, _ in x.outcomes]
    return got[0] if len(got) == 1 else got


def real(path, arch):
    """What the program really returns. None if this Mac can't run it."""
    try:
        done = subprocess.run(['arch', '-' + arch, str(path)], capture_output=True, text=True)
    except OSError:
        return None
    return dict(zip(NAMES, map(int, done.stdout.split()))) if done.returncode == 0 else None


@both
@pytest.mark.parametrize('level', ['-O0', '-O1', '-O2'])
@pytest.mark.parametrize('name', NAMES[:9])
def test_never_a_wrong_number(programs, arch, level, name):
    truth = real(programs[arch, level], arch)
    if truth is None: pytest.skip(f'this Mac cannot run {arch}')
    got = ask(programs[arch, level], arch, name)
    if isinstance(got, int): assert got == truth[name]


@both
@pytest.mark.parametrize('name', ['argument_write', 'before_write'])
def test_pointers_from_outside_change_nothing(programs, arch, name):
    assert ask(programs[arch, '-O1'], arch, name) == 7


@both
@pytest.mark.parametrize('name,truth', [('const_write', 9), ('kept_number', 5)])
def test_visible_calls_are_checked(programs, arch, name, truth):
    """A11 and A12 are wrong here. The called code is in the same file, so binq sees that."""
    found = real(programs[arch, '-O1'], arch)
    if found is None: pytest.skip(f'this Mac cannot run {arch}')
    assert found[name] == truth
    assert isinstance(ask(programs[arch, '-O1'], arch, name), Unknown)
