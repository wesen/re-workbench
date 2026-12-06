//! `binqlib/lift_x86.py`: x86-64 instructions as state changes, on Capstone's description of each instruction
//! (`x86.rs`). Line for line: the order expressions are made in is part of the text (see `values.rs`).
use crate::binary::Binary;
use crate::state::{reg, Flags, State};
use crate::values::*;
use crate::x86::{Insn, Op, OpType};

/// A store an instruction made: (address, value, bits).
pub type Store = (E, E, u32);

pub fn cond(suffix: &str) -> Option<&'static str> {
    Some(match suffix {
        "e" | "z" => "eq", "ne" | "nz" => "ne", "b" | "c" | "nae" => "ult", "ae" | "nb" | "nc" => "uge", "a" | "nbe" => "ugt",
        "be" | "na" => "ule", "l" | "nge" => "slt", "ge" | "nl" => "sge", "g" | "nle" => "sgt", "le" | "ng" => "sle",
        "s" => "neg", "ns" => "pos", "o" => "ovf", "no" => "novf",
        _ => return None,
    })
}

/// FULL: a register name -> (the full register, low bit, bits).
pub fn full(n: &str) -> Option<(&'static str, u32, u32)> {
    const T: &[(&str, &str)] = &[("rax", "eax ax al ah"), ("rbx", "ebx bx bl bh"), ("rcx", "ecx cx cl ch"), ("rdx", "edx dx dl dh"),
                                  ("rsi", "esi si sil"), ("rdi", "edi di dil"), ("rbp", "ebp bp bpl"), ("rsp", "esp sp spl")];
    for (base, names) in T {
        if n == *base { return Some((reg(base), 0, 64)) }
        for (k, part) in names.split(' ').enumerate() {
            if n == part { return Some((reg(base), if k == 3 { 8 } else { 0 }, [32, 16, 8, 8][k])) }
        }
    }
    for i in 8..16 {
        for (suffix, w) in [("", 64), ("d", 32), ("w", 16), ("b", 8)] {
            if n == format!("r{i}{suffix}") { return Some((reg(&format!("r{i}")), 0, w)) }
        }
    }
    None
}

pub fn place(n: &str) -> Option<(&'static str, u32, u32)> {
    if let Some(p) = full(n) { return Some(p) }
    if n.starts_with("xmm") { return Some((reg(n), 0, 128)) }
    None
}

/// Like place, also for a 256-bit or 512-bit register: only its lowest 128 bits are kept.
pub fn holder(n: &str) -> Option<(&'static str, u32, u32)> {
    if n.starts_with("ymm") || n.starts_with("zmm") { return Some((reg(&format!("xmm{}", &n[3..])), 0, 128)) }
    place(n)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind { Jump, IJump, Call, ICall, Ret, Stop, Branch, Next }

/// What an instruction does to the order of execution, and its target.
pub fn flow(insn: &Insn) -> (Kind, Option<u64>) {
    let m = insn.mnemonic.as_str();
    let imm0 = || insn.operands.first().filter(|o| o.kind == OpType::Imm).map(|o| o.imm as u64);
    match m {
        "jmp" => return if imm0().is_some() { (Kind::Jump, imm0()) } else { (Kind::IJump, None) },
        "call" => return if imm0().is_some() { (Kind::Call, imm0()) } else { (Kind::ICall, None) },
        "ret" | "retq" => return (Kind::Ret, None),
        "ud2" | "hlt" | "int3" => return (Kind::Stop, None),
        _ => {}
    }
    if m.starts_with('j') { return (Kind::Branch, insn.operands.first().map(|o| o.imm as u64)) }
    (Kind::Next, None)
}

pub fn target(b: &Binary, insn: &Insn, s: &mut State) -> E { read(b, insn, &insn.operands[0], s, None) }

pub fn branch_condition(insn: &Insn, s: &State) -> E {
    match cond(&insn.mnemonic[1..]) { Some(c) => s.condition(c), None => s.unknown(1, &insn.mnemonic) }
}

fn reg_value(n: &str, s: &State) -> Option<E> {
    let (name, low, w) = place(n)?;
    let full = s.get(name, if name.starts_with("xmm") { 128 } else { 64 });
    Some(extract(&full, low, w))
}

pub fn address(insn: &Insn, op: &Op, s: &State) -> E {
    let mut total = c64(op.disp as i128);
    if !op.segment.is_empty() { return s.unknown(64, "segment address") }
    if !op.base.is_empty() {
        if op.base == "rip" {
            total = c64(op.disp as i128 + insn.address as i128 + insn.size as i128);
        } else {
            let base = reg_value(op.base, s);
            let base = match base { Some(b) => rs(&b, 64), None => s.unknown(64, "base") };
            total = m2("add", 64, base, total);
        }
    }
    if !op.index.is_empty() {
        let index = reg_value(op.index, s);
        let mut index = match index { Some(i) => rs(&i, 64), None => s.unknown(64, "index") };
        if op.scale != 1 { let k = c64(op.scale as i128); index = m2("mul", 64, index, k) }
        total = m2("add", 64, total, index);
    }
    total
}

pub fn read(b: &Binary, insn: &Insn, op: &Op, s: &mut State, w: Option<u32>) -> E {
    let w = w.unwrap_or(op.size as u32 * 8);
    match op.kind {
        OpType::Imm => c(op.imm as i128, w),
        OpType::Reg => match reg_value(op.reg, s) { Some(e) => rs(&e, w), None => s.unknown(w, "register") },
        OpType::Mem => { let a = address(insn, op, s); s.load(b, &a, w) }
    }
}

pub fn write(b: &Binary, insn: &Insn, op: &Op, value: E, s: &mut State) -> Vec<Store> {
    if op.kind == OpType::Mem {
        let w = op.size as u32 * 8;
        let addr = address(insn, op, s);
        let value = rs(&value, w);
        s.store(b, &addr, &value, w);
        return vec![(addr, value, w)];
    }
    let Some((name, low, w)) = place(op.reg) else { return vec![] };
    if name.starts_with("xmm") { let v = rs(&value, 128); s.set(name, v); return vec![] }
    let value = rs(&value, w);
    if w == 64 { s.set(name, value) }
    else if w == 32 { let v = m1("zext", 64, value); s.set(name, v) }
    else {
        let old = s.get(name, 64);
        let k = cu(!(mask(w) << low), 64);
        let hole = m2("and", 64, old, k);
        let z = m1("zext", 64, value);
        let k = c64(low as i128);
        let sh = m2("shl", 64, z, k);
        let v = m2("or", 64, hole, sh);
        s.set(name, v);
    }
    vec![]
}

const NOPS: &[&str] = &["nop", "endbr64", "pause", "lfence", "mfence", "sfence", "prefetcht0", "prefetchnta"];
const STRING: &[&str] = &["movs", "stos", "ins", "outs", "lods", "scas", "cmps"];
const READ_ONLY: &[&str] = &["div", "idiv", "mul", "imul", "bt", "fld", "fild", "comisd", "ucomisd", "comiss", "ucomiss", "fadd", "fmul", "fsub", "fdiv",
                             "ldmxcsr", "fldcw", "cmp", "test", "push", "jmp", "call"];

/// One instruction's state change; the stores it made.
pub fn step(b: &Binary, insn: &Insn, s: &mut State) -> Vec<Store> {
    let m = insn.mnemonic.as_str();
    let first = m.split(' ').next().unwrap_or("");
    if [0xf2, 0xf3, 0xf0].contains(&insn.prefix[0]) && ["rep", "repe", "repne", "lock"].contains(&first) {
        return match block(b, insn, s) { Some(st) => st, None => give_up(insn, s) };
    }
    if let Some(done) = handler(b, insn, s) {
        return match done { Some(st) => st, None => give_up(insn, s) };
    }
    if NOPS.contains(&m) { return vec![] }
    let ops = &insn.operands;
    if let Some(cnd) = m.strip_prefix("set").and_then(cond) {
        let x = s.condition(cnd);
        let v = m1("zext", 8, x);
        return write(b, insn, &ops[0], v, s);
    }
    if let Some(cnd) = m.strip_prefix("cmov").and_then(cond) {
        let w = ops[0].size as u32 * 8;
        let x = s.condition(cnd);
        let y = read(b, insn, &ops[1], s, None);
        let z = read(b, insn, &ops[0], s, None);
        let v = make("ite", w, &[x, y, z]);
        return write(b, insn, &ops[0], v, s);
    }
    give_up(insn, s)
}

fn block(b: &Binary, insn: &Insn, s: &mut State) -> Option<Vec<Store>> {
    let kind = insn.mnemonic.as_str();
    let count = s.get("rcx", 64);
    let size: u32 = match kind.chars().last()? { 'b' => 1, 'w' => 2, 'd' => 4, 'q' => 8, _ => 0 };
    let stem = &kind[..kind.len() - 1];
    if !(stem == "rep movs" || stem == "rep stos") || size == 0 || !count.is_const() || count.value() > 64 { return None }
    let df = s.get("df", 64);
    let (x, y) = (leaf("reg", 64, vec![Arg::s("df")]), c64(0));
    if df != x && df != y { return None }
    let movs = kind.contains("movs");
    let mut stores = vec![];
    for _ in 0..count.value() {
        let to = s.get("rdi", 64);
        let value = if movs { let src = s.get("rsi", 64); s.load(b, &src, size * 8) } else { s.get("rax", size * 8) };
        s.store(b, &to, &value, size * 8);
        stores.push((to, value, size * 8));
        for r in if movs { &["rdi", "rsi"][..] } else { &["rdi"][..] } {
            let old = s.get(r, 64);
            let k = c64(size as i128);
            let v = m2("add", 64, old, k);
            s.set(r, v);
        }
    }
    let z = c64(0);
    s.set("rcx", z);
    Some(stores)
}

/// Unknown instruction: forget everything it may change.
pub fn give_up(insn: &Insn, s: &mut State) -> Vec<Store> {
    if s.track.is_some() { s.gave_up(insn) }
    for r in &insn.read {
        if let Some((p, _, _)) = holder(r) {
            if let Some(v) = s.regs.get(p).cloned() { if v != sp0() { s.give_away(&v) } }
        }
    }
    let name = insn.mnemonic.split(' ').last().unwrap_or("");
    let mems = insn.operands.iter().filter(|o| o.kind == OpType::Mem).count();
    let string = STRING.iter().any(|p| name.starts_with(p))
        && (insn.operands.is_empty() || mems == 2 || ["ins", "sto", "out", "lod", "sca"].contains(&name.get(..3).unwrap_or("")));
    let memory = string || (!insn.operands.is_empty() && insn.operands[0].kind == OpType::Mem && !READ_ONLY.contains(&name))
        || insn.operands.iter().any(|o| o.kind == OpType::Mem && o.access & 2 != 0);
    let mut touched: std::collections::BTreeSet<&'static str> = insn.written.iter().filter_map(|r| holder(r).map(|p| p.0)).collect();
    if let Some(o) = insn.operands.first() {
        if o.kind == OpType::Reg { if let Some(p) = holder(o.reg) { touched.insert(p.0); } }
    }
    if name.starts_with("xchg") || name.starts_with("xadd") || name.starts_with("cmpxchg") {
        for o in &insn.operands { if o.kind == OpType::Reg { if let Some(p) = holder(o.reg) { touched.insert(p.0); } } }
        touched.insert(reg("rax"));
    }
    if name == "vzeroupper" { touched.clear() }
    if name == "vzeroall" { for i in 0..16 { touched.insert(reg(&format!("xmm{i}"))); } }
    if string { for r in ["rsi", "rdi", "rcx"] { touched.insert(reg(r)); } }
    if ["lodsb", "lodsd", "lodsq"].contains(&name) { touched.insert(reg("rax")); }
    // the original walks a set of names (an order Python's string hashing picks); here they go in name order
    for r in touched {
        let v = leaf("unknown", if r.starts_with("xmm") { 128 } else { 64 }, vec![Arg::s(&insn.mnemonic), Arg::I(insn.address as i128), Arg::s(r)]);
        s.set(r, v);
    }
    s.flags = Some(Flags::Unknown(insn.address));
    if memory { s.havoc_memory(&insn.mnemonic) }
    vec![]
}

/// The `op_<mnemonic>` handlers: None when there is none, Some(None) when it gives up (Python's False).
fn handler(b: &Binary, insn: &Insn, s: &mut State) -> Option<Option<Vec<Store>>> {
    let ops = &insn.operands;
    let sz0 = || ops[0].size as u32 * 8;
    let done = |v: Vec<Store>| Some(Some(v));
    let none = || Some(Some(vec![]));
    match insn.mnemonic.as_str() {
        "std" => { s.set("df", c64(1)); none() }
        "cld" => { s.set("df", c64(0)); none() }
        "mov" | "movabs" => { let v = read(b, insn, &ops[1], s, Some(sz0())); done(write(b, insn, &ops[0], v, s)) }
        "movzx" | "movsx" => {
            let x = read(b, insn, &ops[1], s, None);
            let v = m1(if insn.mnemonic == "movzx" { "zext" } else { "sext" }, sz0(), x);
            done(write(b, insn, &ops[0], v, s))
        }
        "movsxd" => { let x = read(b, insn, &ops[1], s, None); let v = resize(&x, sz0(), true); done(write(b, insn, &ops[0], v, s)) }
        "lea" => { let a = address(insn, &ops[1], s); let v = rs(&a, sz0()); done(write(b, insn, &ops[0], v, s)) }
        "xchg" => {
            let x = read(b, insn, &ops[0], s, None);
            let y = read(b, insn, &ops[1], s, None);
            let mut st = write(b, insn, &ops[0], y, s);
            st.extend(write(b, insn, &ops[1], x, s));
            done(st)
        }
        "push" => {
            let value = if ops[0].kind == OpType::Imm { let x = read(b, insn, &ops[0], s, None); resize(&x, 64, true) } else { read(b, insn, &ops[0], s, None) };
            let rsp = s.get("rsp", 64);
            let k = c64(-8);
            let sp = m2("add", 64, rsp, k);
            s.set("rsp", sp.clone());
            s.store(b, &sp, &value, 64);
            done(vec![(sp, rs(&value, 64), 64)])
        }
        "pop" => {
            let sp = s.get("rsp", 64);
            let value = s.load(b, &sp, 64);
            let k = c64(8);
            let n = m2("add", 64, sp, k);
            s.set("rsp", n);
            done(write(b, insn, &ops[0], value, s))
        }
        "leave" => {
            let bp = s.get("rbp", 64);
            let v = s.load(b, &bp, 64);
            s.set("rbp", v);
            let k = c64(8);
            let n = m2("add", 64, bp, k);
            s.set("rsp", n);
            none()
        }
        m @ ("add" | "sub" | "and" | "or" | "xor") => {
            let w = sz0();
            let a = read(b, insn, &ops[0], s, None);
            let bb = read(b, insn, &ops[1], s, Some(w));
            let op: &'static str = match m { "add" => "add", "sub" => "sub", "and" => "and", "or" => "or", _ => "xor" };
            let r = m2(op, w, a.clone(), bb.clone());
            s.flags = Some(match m { "sub" => Flags::Sub(a, bb), "add" => Flags::Add(a, bb), _ => Flags::Logic(r.clone()) });
            done(write(b, insn, &ops[0], r, s))
        }
        "cmp" => {
            let a = read(b, insn, &ops[0], s, None);
            let bb = read(b, insn, &ops[1], s, Some(a.w()));
            s.flags = Some(Flags::Sub(a, bb));
            none()
        }
        "test" => {
            let a = read(b, insn, &ops[0], s, None);
            let bb = read(b, insn, &ops[1], s, Some(a.w()));
            let r = m2("and", a.w(), a, bb);
            s.flags = Some(Flags::Logic(r));
            none()
        }
        m @ ("inc" | "dec") => {
            let by: i128 = if m == "inc" { 1 } else { -1 };
            let a = read(b, insn, &ops[0], s, None);
            let k = c(by, a.w());
            s.flags = Some(Flags::Inc(a.clone(), k));
            let k = c(by, a.w());
            let v = m2("add", a.w(), a, k);
            done(write(b, insn, &ops[0], v, s))
        }
        "sbb" => {
            if ops[0].kind == OpType::Reg && ops[1].kind == OpType::Reg && ops[0].reg == ops[1].reg {
                let w = sz0();
                let carry = s.condition("ult");
                s.flags = Some(Flags::Unknown(insn.address));
                let (x, y) = (c(-1, w), c(0, w));
                let v = make("ite", w, &[carry, x, y]);
                done(write(b, insn, &ops[0], v, s))
            } else { Some(None) }
        }
        "neg" => {
            let a = read(b, insn, &ops[0], s, None);
            let z = cu(0, a.w());
            s.flags = Some(Flags::Sub(z, a.clone()));
            let v = m1("neg", a.w(), a);
            done(write(b, insn, &ops[0], v, s))
        }
        "not" => { let a = read(b, insn, &ops[0], s, None); let v = m1("not", a.w(), a); done(write(b, insn, &ops[0], v, s)) }
        "imul" => {
            if ops.len() == 1 {
                let a = read(b, insn, &ops[0], s, None);
                let w = sz0();
                if w != 32 && w != 64 { return Some(None) }
                let bb = s.get("rax", w);
                s.flags = Some(Flags::Unknown(insn.address));
                let hi = m2("mulhs", w, a.clone(), bb.clone());
                let lo = m2("mul", w, a, bb);
                set_pair(s, hi, lo);
                return none();
            }
            let w = sz0();
            let a = read(b, insn, if ops.len() == 2 { &ops[0] } else { &ops[1] }, s, None);
            let bb = read(b, insn, if ops.len() == 2 { &ops[1] } else { &ops[2] }, s, Some(w));
            s.flags = Some(Flags::Unknown(insn.address));
            let v = m2("mul", w, a, bb);
            done(write(b, insn, &ops[0], v, s))
        }
        "mul" => {
            let a = read(b, insn, &ops[0], s, None);
            let w = sz0();
            if w != 32 && w != 64 { return Some(None) }
            let bb = s.get("rax", w);
            s.flags = Some(Flags::Unknown(insn.address));
            let hi = m2("mulhu", w, a.clone(), bb.clone());
            let lo = m2("mul", w, a, bb);
            set_pair(s, hi, lo);
            none()
        }
        m @ ("shl" | "sal" | "shr" | "sar") => {
            let op = match m { "shr" => "lshr", "sar" => "ashr", _ => "shl" };
            let a = read(b, insn, &ops[0], s, None);
            let w = a.w();
            let n = if ops.len() == 1 { cu(1, 8) } else { read(b, insn, &ops[1], s, Some(8)) };
            let k = cu(if w == 64 { 63 } else { 31 }, 8);
            let n = m2("and", 8, n, k);
            if n.is_const() && n.value() == 0 { return done(write(b, insn, &ops[0], a, s)) }
            if w < 32 && !n.is_const() { return Some(None) }
            let nn = rs(&n, w);
            let r = m2(op, w, a, nn);
            s.flags = Some(if n.is_const() { Flags::Result(r.clone()) } else { Flags::Unknown(insn.address) });
            done(write(b, insn, &ops[0], r, s))
        }
        m @ ("rol" | "ror") => {
            if ops.len() < 2 || ops[1].kind != OpType::Imm { return Some(None) }
            let a = read(b, insn, &ops[0], s, None);
            let n = (ops[1].imm as i128).rem_euclid(a.w() as i128) as u32;
            if n == 0 { return none() }
            let n = if m == "rol" { n } else { a.w() - n };
            s.flags = Some(Flags::Unknown(insn.address));
            let k = cu(n as u128, a.w());
            let l = m2("shl", a.w(), a.clone(), k);
            let k = cu((a.w() - n) as u128, a.w());
            let r = m2("lshr", a.w(), a.clone(), k);
            let v = m2("or", a.w(), l, r);
            done(write(b, insn, &ops[0], v, s))
        }
        "cdq" => {
            let x = s.get("rax", 32);
            let k = cu(31, 32);
            let y = m2("ashr", 32, x, k);
            let v = m1("zext", 64, y);
            s.set("rdx", v);
            none()
        }
        "cqo" => { let x = s.get("rax", 64); let k = cu(63, 64); let v = m2("ashr", 64, x, k); s.set("rdx", v); none() }
        "cdqe" => { let x = s.get("rax", 32); let v = m1("sext", 64, x); s.set("rax", v); none() }
        "cwde" => { let x = s.get("rax", 16); let y = m1("sext", 32, x); let v = m1("zext", 64, y); s.set("rax", v); none() }
        "movaps" | "movups" | "movapd" | "movupd" | "movdqa" | "movdqu" => {
            let v = read(b, insn, &ops[1], s, Some(128));
            done(write(b, insn, &ops[0], v, s))
        }
        "xorps" | "xorpd" | "pxor" => {
            if ops[1].kind == OpType::Reg && ops[0].reg == ops[1].reg { let z = cu(0, 128); done(write(b, insn, &ops[0], z, s)) } else { Some(None) }
        }
        m @ ("movsd" | "movss") => Some(scalar(b, insn, s, if m == "movsd" { 64 } else { 32 })),
        m @ ("movd" | "movq") => {
            let w = if m == "movd" { 32 } else { 64 };
            let x = read(b, insn, &ops[1], s, None);
            let value = rs(&x, w);
            if ops[0].kind == OpType::Reg && ops[0].reg.starts_with("xmm") {
                let v = m1("zext", 128, value);
                s.set(ops[0].reg, v);
                return none();
            }
            done(write(b, insn, &ops[0], value, s))
        }
        "cvtsi2sd" => {
            let src = read(b, insn, &ops[1], s, None);
            let cur = reg_value(ops[0].reg, s).unwrap();
            let k = cu(!mask(64), 128);
            let hole = m2("and", 128, cur, k);
            let wide = resize(&src, 64, true);
            let d = m1("i2d", 64, wide);
            let z = m1("zext", 128, d);
            let v = m2("or", 128, hole, z);
            s.set(ops[0].reg, v);
            none()
        }
        "cvttsd2si" => {
            if ops[0].size != 8 { return Some(None) }
            let x = read(b, insn, &ops[1], s, Some(64));
            let v = m1("d2i", 64, x);
            done(write(b, insn, &ops[0], v, s))
        }
        _ => None,
    }
}

fn set_pair(s: &mut State, high: E, low: E) {
    let h = m1("zext", 64, high);
    s.set("rdx", h);
    let l = m1("zext", 64, low);
    s.set("rax", l);
}

fn scalar(b: &Binary, insn: &Insn, s: &mut State, w: u32) -> Option<Vec<Store>> {
    let ops = &insn.operands;
    if ops.len() != 2 || (ops[0].kind == OpType::Mem && ops[1].kind == OpType::Mem) { return None }
    if ops[0].kind == OpType::Reg && ops[1].kind == OpType::Reg {
        let (a, bb) = (place(ops[0].reg), place(ops[1].reg));
        let (Some(a), Some(_)) = (a, bb) else { return None };
        let src = reg_value(ops[1].reg, s).unwrap();
        let low = m1("trunc", w, src);
        let dst = reg_value(ops[0].reg, s).unwrap();
        let k = cu(!mask(w), 128);
        let hole = m2("and", 128, dst, k);
        let z = m1("zext", 128, low);
        let v = m2("or", 128, hole, z);
        s.set(a.0, v);
        return Some(vec![]);
    }
    if ops[0].kind == OpType::Mem { let v = read(b, insn, &ops[1], s, Some(w)); return Some(write(b, insn, &ops[0], v, s)) }
    let x = read(b, insn, &ops[1], s, Some(w));
    let v = m1("zext", 128, x);
    Some(write(b, insn, &ops[0], v, s))
}
