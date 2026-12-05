"""binq base layer: expressions, instruction translation, whole-function analysis."""
import random
import sys
from pathlib import Path

import pytest

pytest.importorskip('lief'), pytest.importorskip('capstone'), pytest.importorskip('unicorn')
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from binqlib import emucheck, epson  # noqa: E402
from binqlib.errors import BinqError  # noqa: E402
from binqlib.flow import analyze  # noqa: E402
from binqlib.macho import MachFile, name_matches  # noqa: E402
from binqlib.values import const, fold, leaf, make, mask, text  # noqa: E402

LIBS = '/Library/Printers/EPSON/InkjetPrinter2/Libraries/'
ESCP = LIBS + 'ESCPLib.framework/Versions/A/ESCPLib'
CONV = LIBS + 'EPConvertManager.framework/Versions/A/EPConvertManager'
needs_epson = pytest.mark.skipif(not (Path(ESCP).exists() and Path(CONV).exists()), reason='Epson driver not installed')
both = pytest.mark.parametrize('arch', ['arm64', 'x86_64'])

rng=random.Random(7)
OPS=['add','sub','mul','and','or','xor','shl','lshr','ashr','udiv','sdiv','mulhu','mulhs']
leaves={w:[leaf('input',w,f'i{w}_{k}') for k in range(3)] for w in (8,16,32,64)}
def ev(e,env):   # direct evaluation using fold only
    if e.op=='const': return e.value
    if e.op=='input': return env[e]
    if e.op=='ite': return ev(e.args[1],env) if ev(e.args[0],env) else ev(e.args[2],env)
    ks=[const(ev(a,env),a.w) for a in e.args]
    return fold(e.op,e.w,*ks).value
def gen(w,d):
    """(simplified expression, function that computes the true value)"""
    if d==0 or rng.random()<.15:
        if rng.random()<.4:
            c=rng.choice([0,1,2,3,4,8,16,24,31,32,0xff,0xffff,0xffffffff,(1<<w)-1,rng.getrandbits(w)])&mask(w); k=const(c,w); return k,lambda env:c
        l=rng.choice(leaves[w]); return l,lambda env:env[l]
    r=rng.random()
    if r<.2:
        src=rng.choice([x for x in (8,16,32,64) if x!=w]); a,fa=gen(src,d-1)
        if src>w: op='trunc'
        else: op=rng.choice(['zext','sext'])
        return make(op,w,a),lambda env:fold(op,w,const(fa(env),src)).value
    if r<.27:
        op=rng.choice(['not','neg']); a,fa=gen(w,d-1); return make(op,w,a),lambda env:fold(op,w,const(fa(env),w)).value
    if r<.37:
        cw=rng.choice([8,16,32,64]); x,fx=gen(cw,d-1); y,fy=gen(cw,d-1); cmp=rng.choice(['eq','ult','slt']); inv=rng.random()<.4
        c=make(cmp,1,x,y); c=make('not',1,c) if inv else c
        a,fa=gen(w,d-1); b,fb=gen(w,d-1)
        def f(env):
            v=fold(cmp,1,const(fx(env),cw),const(fy(env),cw)).value ^ inv
            return fa(env) if v else fb(env)
        return make('ite',w,c,a,b),f
    op=rng.choice(OPS); a,fa=gen(w,d-1)
    if op in('shl','lshr','ashr') and rng.random()<.8:
        n=rng.choice([0,1,4,8,16,24,31,32,48,56,63,64])&mask(w); b,fb=const(n,w),(lambda env,n=n:n)
    else: b,fb=gen(w,d-1)
    return make(op,w,a,b),lambda env:fold(op,w,const(fa(env),w),const(fb(env),w)).value


def test_simplification_never_changes_a_value():
    for _ in range(6000):
        e, true = gen(rng.choice([8, 16, 32, 64]), rng.randint(1, 5))
        for _ in range(3):
            env = {l: (rng.choice([0, 1, 255, mask(l.w), 1 << (l.w - 1)]) if rng.random() < .4 else rng.getrandbits(l.w))
                   for ls in leaves.values() for l in ls}
            assert ev(e, env) == true(env), e


@needs_epson
@both
def test_lifter_never_disagrees_with_unicorn(arch):
    insns = emucheck.collect(MachFile(ESCP).arch(arch), per_shape=1, limit=200000)
    exact, unknown, wrong, skipped = emucheck.run(arch, insns, rounds=2)
    assert wrong == []
    assert sum(exact.values()) > 2 * sum(unknown.values())


def test_block_copies_agree_with_unicorn():
    from binqlib.lifters import lifter
    codes = ['f348a5', 'f3a4', 'f366a5', 'f3a5', 'f348ab', 'f3aa']       # rep movsq/b/w/d, rep stosq/b
    insns = [lifter('x86_64').decode(bytes.fromhex(c), 0) for c in codes]
    exact, unknown, wrong, skipped = emucheck.run('x86_64', insns, rounds=40)
    assert wrong == [] and not skipped
    assert sum(exact.values()) == 240 and not unknown


@pytest.mark.skipif(not Path(epson.FILES['NativeEngine']).exists(), reason='needs Print Layout')
def test_a_large_function_settles():
    b = MachFile(epson.FILES['NativeEngine']).arch('x86_64')
    assert analyze(b, b.function('ColorChange::GetAppliedMatchingColor')).incomplete == []


def test_short_names():
    assert name_matches('SetGamma', 'A::SetGamma()')
    assert not name_matches('Gamma', 'A::SetGamma()')
    assert name_matches('Set*', 'A::SetGamma()')
    assert name_matches('A::f(int)', 'A::f(int)') and not name_matches('A::f(int)', 'A::f(long)')


@needs_epson
@both
def test_gamma_goes_to_parameter_18(arch):
    b = MachFile(ESCP).arch(arch)
    f = analyze(b, b.function('CESCPRABWPSetting::SetGamma'))
    call = next(e for e in f.events if e.kind == 'call' and e.name and 'SetESCPRParameter' in e.name)
    assert call.args[1].value & 0xffffffff == 18
    assert text(call.args[2], f) == 'out(CSettingManager::GetData("ABWPGamma"), 2)'
    assert [e.text for e in f.events if e.kind == 'string'] == ['ABWPGamma']


@needs_epson
@both
def test_advanced_bw_command_is_guarded_by_color_mode(arch):
    b = MachFile(ESCP).arch(arch)
    f = analyze(b, b.function('CConsumerESCPRLv1CommandManager::SendABWPSettingCommand'))
    send = next(e for e in f.events if e.kind == 'call' and e.name and 'CIOManager::SendCommand' in e.name)
    assert 'out(CSettingManager::GetData("ColorID"), 2) == 3' in [text(g, f) for g in f.guard_conditions(send.block)]


@needs_epson
@both
def test_jump_table_is_followed(arch):
    b = MachFile(CONV).arch(arch)
    f = analyze(b, b.function('ConvertFilterABWPGammaParameterValue'))
    assert f.incomplete == []
    (index, targets), = f.cases.values()
    assert text(index, f) == 'load64(arg1)' and sorted(k for ks in targets.values() for k in ks) == [0, 1, 2, 3, 4]


@needs_epson
def test_wrong_names_get_suggestions():
    b = MachFile(ESCP).arch('arm64')
    with pytest.raises(BinqError) as e:
        b.function('SetGama')
    assert 'SetGamma' in e.value.hint
    with pytest.raises(BinqError, match='matches 2 functions'):
        b.function('SetGamma')


@pytest.mark.parametrize('code,changed', [('c5fdefc0', {'xmm0'}), ('c5fd6fca', {'xmm1'}), ('c5fc77', {f'xmm{i}' for i in range(16)}), ('c5f877', set())],
                         ids=['vpxor', 'vmovdqa', 'vzeroall', 'vzeroupper'])
def test_wide_x86_registers_are_not_stale(code, changed):
    """A 256-bit register and the 128-bit one are the same place."""
    import capstone
    from binqlib.lifters import lifter
    from binqlib.state import CONVENTIONS, State
    from binqlib.values import const
    md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
    md.detail = True
    s = State(CONVENTIONS['x86_64'])
    for i in range(16): s.set(f'xmm{i}', const(i + 1, 128))
    (insn,) = md.disasm(bytes.fromhex(code), 0x1000)
    lifter('x86_64').step(insn, s)
    stale = {f'xmm{i}' for i in range(16) if s.get(f'xmm{i}', 128) == const(i + 1, 128)}
    assert not stale & changed
    if not changed: assert len(stale) == 16
