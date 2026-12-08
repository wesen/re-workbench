//! `binqlib/state.py`: machine state — what each register and memory place holds, as expressions. With the
//! `callee.py: Track` variant folded in (`State::track`): a state that only holds the few kinds of value the
//! callee check follows (the pointer, frame addresses, marks).
use std::cell::RefCell;
use std::collections::{BTreeSet, HashSet};
use std::rc::Rc;

use indexmap::IndexMap;

use crate::binary::Binary;
use crate::callee::{self, Effect};
use crate::ctypes;
use crate::values::*;
use crate::x86::Insn;

pub type Reg = &'static str;

thread_local! { static NAMES: RefCell<HashSet<&'static str>> = RefCell::new(HashSet::new()); }

/// A register name that lives as long as the module.
pub fn reg(name: &str) -> Reg {
    NAMES.with(|n| {
        let mut n = n.borrow_mut();
        if let Some(r) = n.get(name) { return *r }
        let r: &'static str = Box::leak(name.to_string().into_boxed_str());
        n.insert(r);
        r
    })
}

pub const X86_ARGS: [&str; 6] = ["rdi", "rsi", "rdx", "rcx", "r8", "r9"];
pub const X86_SAVED: [&str; 7] = ["rbx", "rbp", "rsp", "r12", "r13", "r14", "r15"];
pub const ANYWHERE: i64 = -(1 << 20);
pub const RESULTS: [&str; 8] = ["x1", "rdx", "v0", "v1", "v2", "v3", "xmm0", "xmm1"];
const INDEX: [&str; 8] = ["mul", "shl", "lshr", "ashr", "zext", "sext", "udiv", "sdiv"];

pub fn wide(r: &str) -> bool { r.starts_with('v') || r.starts_with("xmm") }

/// An unchecked call: (where, name, argument, assumption, why).
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct Call { pub at: u64, pub name: Option<Rc<str>>, pub arg: usize, pub assumption: &'static str, pub why: Rc<str> }

/// What a region of the stack holds: a call's output through argument n (or None), a phi, or lost bytes.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum RArg { I(i64), N, Phi, Lost }

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Region { pub start: i64, pub end: i64, pub key: u64, pub arg: RArg, pub origin: i64 }

#[derive(Clone, PartialEq, Debug)]
pub enum Flags { Unknown(u64), Sub(E, E), Add(E, E), Logic(E), Inc(E, E), Result(E) }

/// callee.py: Track's own fields.
#[derive(Clone)]
pub struct Track {
    pub effect: Rc<RefCell<Effect>>,
    pub exposed: bool,
    pub before: IndexMap<Reg, E>,
    pub insn: Option<Rc<Insn>>,
}

#[derive(Clone)]
pub struct State {
    pub bounds: Rc<BTreeSet<i64>>,
    pub regs: IndexMap<Reg, E>,
    pub stack: IndexMap<i64, E>,
    pub regions: Vec<Region>,
    pub heap: IndexMap<E, E>,
    pub mem: E,
    pub local: E,
    pub flags: Option<Flags>,
    pub addr: u64,
    pub escaped: BTreeSet<i64>,
    pub trust: bool,
    pub doubts: BTreeSet<(i64, i64, Call)>,
    pub fresh: Vec<(i64, i64)>,
    pub rewritten: BTreeSet<Call>,
    pub used: BTreeSet<Call>,
    pub last: BTreeSet<Call>,
    pub returned: BTreeSet<(u64, i64)>,
    pub track: Option<Box<Track>>,
}

pub fn not1(c: E) -> E { m1("not", 1, c) }

/// True if this address cannot point to a local variable of the running function.
pub fn outside(e: &E) -> bool {
    match e.op() {
        "const" | "import" | "fn" => true,
        "reg" => *e != sp0(),
        "load" => e.arg(1).args().first().and_then(|a| a.str()) == Some("start"),
        "stack0" => e.args()[0].int().unwrap_or(-1) >= 0,
        "ite" => outside(e.arg(1)) && outside(e.arg(2)),
        "add" | "sub" | "and" | "or" => {
            let bases: Vec<E> = children(e).into_iter().filter(|a| !a.is_const() && !INDEX.contains(&a.op())).collect();
            !bases.is_empty() && bases.iter().all(outside)
        }
        _ => false,
    }
}

/// Where a local array starts, if this is the address of one of its items.
pub fn local_base(e: &E) -> Option<i64> {
    if *e == sp0() { return Some(0) }
    if LEAVES.contains(&e.op()) { return None }
    if !(e.is("add") || e.is("or")) {
        return if children(e).iter().any(|a| local_base(a).is_some()) { Some(ANYWHERE) } else { None };
    }
    let (a, b) = (e.arg(0), e.arg(1));
    if b.is_const() {
        let inner = local_base(a);
        return match inner {
            None => None,
            Some(ANYWHERE) => Some(ANYWHERE),
            Some(i) => if e.is("or") { Some(i) } else { Some(i + signed(b.value(), 64) as i64) },
        };
    }
    let found: Vec<i64> = [a, b].iter().filter_map(|x| local_base(x)).collect();
    match found.len() { 0 => None, 1 => Some(found[0]), _ => Some(ANYWHERE) }
}

/// callee.py: mark — a value of one of the kinds the callee check follows.
pub fn mark(w: u32, taint: bool, frame: bool) -> E {
    let m = match (taint, frame) { (false, false) => "~clean", (true, false) => "~taint", (false, true) => "~frame", (true, true) => "~both" };
    leaf("unknown", w, vec![Arg::s(m)])
}

fn mark_flags(m: &str) -> Option<(bool, bool)> {
    Some(match m { "~clean" => (false, false), "~taint" => (true, false), "~frame" => (false, true), "~both" => (true, true), _ => return None })
}

impl State {
    pub fn new(bounds: Rc<BTreeSet<i64>>) -> State {
        let mut regs = IndexMap::new();
        regs.insert(reg("rsp"), sp0());
        for (i, r) in X86_ARGS.iter().enumerate() { regs.insert(reg(r), leaf("reg", 64, vec![Arg::s(&format!("arg{i}"))])); }
        let mem = leaf("mem", 0, vec![Arg::s("start")]);
        State {
            bounds, regs, stack: IndexMap::new(), regions: vec![], heap: IndexMap::new(), mem: mem.clone(), local: mem, flags: None,
            addr: 0, escaped: BTreeSet::new(), trust: true, doubts: BTreeSet::new(), fresh: vec![], rewritten: BTreeSet::new(),
            used: BTreeSet::new(), last: BTreeSet::new(), returned: BTreeSet::new(), track: None,
        }
    }

    /// callee.py: Track(conv, binary, reg, effect)
    pub fn new_track(r: Option<Reg>, effect: Rc<RefCell<Effect>>) -> State {
        let mut s = State::new(Rc::new(BTreeSet::new()));
        s.regs = IndexMap::new();
        s.regs.insert(reg("rsp"), sp0());
        s.regs.insert(reg("df"), c64(0));
        if let Some(r) = r { s.regs.insert(r, p_()); }
        s.track = Some(Box::new(Track { effect, exposed: false, before: IndexMap::new(), insn: None }));
        s
    }

    pub fn unknown(&self, w: u32, why: &str) -> E { leaf("unknown", w, vec![Arg::s(why), Arg::I(self.addr as i128)]) }

    // --- registers -------------------------------------------------------------------------------------------
    pub fn get(&self, r: &str, w: u32) -> E {
        let e = match self.regs.get(r) {
            Some(e) => e.clone(),
            None => {
                if self.track.is_some() { mark(if wide(r) { 128 } else { 64 }, false, false) }
                else { leaf("reg", if wide(r) { 128 } else { 64 }, vec![Arg::s(r)]) }
            }
        };
        rs(&e, w)
    }

    pub fn set(&mut self, r: &str, value: E) {
        let full = if wide(r) { 128 } else { 64 };
        let v = rs(&value, full);
        let v = if self.track.is_some() { self.plain(&v) } else { v };
        self.regs.insert(reg(r), v);
    }

    // --- memory ----------------------------------------------------------------------------------------------
    pub fn load(&mut self, b: &Binary, addr: &E, w: u32) -> E {
        if self.track.is_some() { return self.t_load(b, addr, w) }
        if let Some(off) = stack_offset(addr) {
            let value = self.load_stack(off, w);
            let kept = value.is("reg") && !value.args()[0].str().unwrap_or("").starts_with("arg");
            if !self.doubts.is_empty() && !kept {
                let end = off + (w / 8) as i64;
                let calls: BTreeSet<Call> = self.doubts.iter()
                    .filter(|(a, bb, _)| *a < end && off < *bb && !self.is_fresh((*a).max(off), (*bb).min(end)))
                    .map(|(_, _, c)| c.clone()).collect();
                self.rely(calls);
            }
            return value;
        }
        if addr.is_const() {
            if let Some(f) = self.load_fixed(b, addr.value() as u64, w) { return f }
        }
        if !self.returned.is_empty() { self.give_away(addr) }
        if !self.rewritten.is_empty() && !outside(addr) {
            let calls: BTreeSet<Call> = self.doubts.iter().filter(|(_, _, c)| self.rewritten.contains(c)).map(|(_, _, c)| c.clone()).collect();
            self.rely(calls);
        }
        if let Some(hit) = self.heap.get(addr) {
            if hit.w() >= w { return rs(hit, w) }
        }
        if local_base(addr).is_some() { return self.unknown(w, "an item of a local array") }
        let mut mem = self.mem.clone();
        if !self.escaped.is_empty() && !outside(addr) {
            mem = leaf("mem", 0, vec![Arg::s("local"), Arg::E(self.mem.clone()), Arg::E(self.local.clone())]);
        }
        leaf("load", w, vec![Arg::E(addr.clone()), Arg::E(mem)])
    }

    pub fn rely(&mut self, calls: BTreeSet<Call>) {
        if !calls.is_subset(&self.used) { self.used.extend(calls.iter().cloned()) }
        self.last.extend(calls);
    }

    pub fn is_fresh(&self, start: i64, end: i64) -> bool {
        let mut at = start;
        for (a, b) in &self.fresh { if *a <= at && at < *b { at = *b } }
        at >= end
    }

    pub fn refresh(&mut self, start: i64, end: i64) {
        let mut all = self.fresh.clone();
        all.push((start, end));
        all.sort();
        let mut out: Vec<(i64, i64)> = vec![];
        for (a, b) in all {
            if let Some(l) = out.last_mut() { if a <= l.1 { l.1 = b.max(l.1); continue } }
            out.push((a, b));
        }
        self.fresh = out;
    }

    pub fn load_fixed(&self, b: &Binary, address: u64, w: u32) -> Option<E> {
        if w == 64 {
            if let Some(name) = b.pointer_imports.get(&address) {
                return Some(match b.local_target(name) { Some(l) => cu(l as u128, 64), None => leaf("import", 64, vec![Arg::s(name)]) });
            }
        }
        let data = b.constant(address, (w / 8) as u64)?;
        let mut v = 0u128;
        for (i, x) in data.iter().enumerate().take(16) { v |= (*x as u128) << (8 * i) }
        Some(cu(v, w))
    }

    pub fn load_stack(&self, off: i64, w: u32) -> E {
        let size = (w / 8) as i64;
        if let Some(hit) = self.stack.get(&off) {
            if hit.w() >= w { return rs(hit, w) }
        }
        let mut pieces: Vec<(E, i64)> = vec![];
        let mut pos = off;
        while pos < off + size {
            let mut found = None;
            for (start, value) in &self.stack {
                let vend = start + (value.w() / 8) as i64;
                if *start <= pos && pos < vend {
                    let take = vend.min(off + size) - pos;
                    found = Some((extract(value, ((pos - start) * 8) as u32, (take * 8) as u32), take));
                    break;
                }
            }
            if found.is_none() {
                let mut stop = self.stack.keys().filter(|s| **s > pos).copied().min().unwrap_or(off + size).min(off + size);
                for r in &self.regions {
                    if r.start <= pos && pos < r.end {
                        let take = stop.min(r.end) - pos;
                        let e = match &r.arg {
                            RArg::Phi => leaf("phi", (take * 8) as u32, vec![Arg::I(r.key as i128), Arg::T(vec![Arg::s("s"), Arg::I(pos as i128), Arg::I(take as i128)])]),
                            RArg::Lost => leaf("unknown", (take * 8) as u32, vec![Arg::s("a write through a pointer may have changed it"), Arg::I(r.key as i128), Arg::I(pos as i128)]),
                            RArg::I(i) => leaf("out", (take * 8) as u32, vec![Arg::I(r.key as i128), Arg::I(*i as i128), Arg::I((pos - r.origin) as i128)]),
                            RArg::N => leaf("out", (take * 8) as u32, vec![Arg::I(r.key as i128), Arg::N, Arg::I((pos - r.origin) as i128)]),
                        };
                        found = Some((e, take));
                        break;
                    }
                    if r.start > pos { stop = stop.min(r.start) }
                }
                if found.is_none() {
                    let take = stop - pos;
                    found = Some((leaf("stack0", (take * 8) as u32, vec![Arg::I(pos as i128)]), take));
                }
            }
            let f = found.unwrap();
            pos += f.1;
            pieces.push(f);
        }
        if pieces.len() == 1 { return pieces.pop().unwrap().0 }
        let mut total = cu(0, w);
        let mut shift = 0i64;
        for (value, take) in pieces {
            let part = m1("zext", w, value);
            total = if shift != 0 {
                let k = cu(shift as u128, w);
                let sh = m2("shl", w, part, k);
                m2("or", w, total, sh)
            } else { part };
            shift += take * 8;
        }
        total
    }

    pub fn store(&mut self, b: &Binary, addr: &E, value: &E, w: u32) {
        if self.track.is_some() { return self.t_store(addr, value, w) }
        let value = rs(value, w);
        let off = stack_offset(addr);
        if w == 64 && value != sp0() { self.give_away(&value) }
        if off.is_none() && !self.returned.is_empty() { self.give_away(addr) }
        let bytes = (w / 8) as i64;
        if !self.doubts.is_empty() {
            if let Some(off) = off {
                self.refresh(off, off + bytes);
                let hit: Vec<Call> = self.doubts.iter().filter(|(a, bb, _)| *a < off + bytes && off < *bb).map(|(_, _, c)| c.clone()).collect();
                self.rewritten.extend(hit);
            } else if !outside(addr) {
                self.fresh = vec![];
            }
        }
        if let Some(off) = off {
            self.store_stack(off, value);
            if self.escaped.iter().any(|o| *o <= off && off < self.extent(*o)) {
                self.local = leaf("mem", 0, vec![Arg::s("store"), Arg::I(self.addr as i128)]);
                self.heap.retain(|a, _| outside(a));
            }
            return;
        }
        if let Some(base) = local_base(addr) {
            let end = if base == ANYWHERE { 0 } else { self.extent(base) };
            self.fill_region(base, end, self.addr, RArg::Lost, None);
            self.local = leaf("mem", 0, vec![Arg::s("store"), Arg::I(self.addr as i128)]);
            self.heap.retain(|a, _| outside(a));
            return;
        }
        if !self.escaped.is_empty() && !outside(addr) {
            for o in self.escaped.clone() { let e = self.extent(o); self.fill_region(o, e, self.addr, RArg::Lost, None) }
        }
        let _ = b;
        let (base, at) = parts(addr);
        let end = at + bytes as i128;
        let mut heap: IndexMap<E, E> = IndexMap::new();
        for (a, v) in self.heap.clone() {
            let vb = (v.w() / 8) as i128;
            if apart(&a, vb, addr, bytes as i128) { heap.insert(a, v); continue }
            let (other, i) = parts(&a);
            if other != base { continue }
            if i < at { let x = extract(&v, 0, ((at - i) * 8) as u32); heap.insert(a.clone(), x); }
            if i + vb > end {
                let x = extract(&v, ((end - i) * 8) as u32, ((i + vb - end) * 8) as u32);
                let k = match &base { Some(bs) => { let k = c64(end); m2("add", 64, bs.clone(), k) } None => c64(end) };
                heap.insert(k, x);
            }
        }
        self.heap = heap;
        self.heap.insert(addr.clone(), value);
        self.mem = leaf("mem", 0, vec![Arg::s("store"), Arg::I(self.addr as i128)]);
    }

    pub fn store_stack(&mut self, off: i64, value: E) {
        let end = off + (value.w() / 8) as i64;
        for (start, old) in self.stack.clone() {
            let stop = start + (old.w() / 8) as i64;
            if start < end && off < stop {
                self.stack.shift_remove(&start);
                if start < off { let x = extract(&old, 0, ((off - start) * 8) as u32); self.stack.insert(start, x); }
                if stop > end { let x = extract(&old, ((end - start) * 8) as u32, ((stop - end) * 8) as u32); self.stack.insert(end, x); }
            }
        }
        self.stack.insert(off, value);
    }

    // --- calls -----------------------------------------------------------------------------------------------
    pub fn arguments(&self) -> Vec<E> { X86_ARGS.iter().map(|r| self.get(r, 64)).collect() }

    /// Remember stack addresses inside `value`: later calls may write there.
    pub fn give_away(&mut self, value: &E) {
        if !self.returned.is_empty() { for off in self.came_back(value) { self.escape(off) } }
        if let Some(off) = stack_offset(value) { self.escape(off) }
        else if !value.args().is_empty() && !["load", "result", "out", "reg", "const", "unknown", "stack0", "phi", "input"].contains(&value.op()) {
            for x in walk(value) { if let Some(off) = stack_offset(&x) { self.escape(off) } }
        }
    }

    pub fn came_back(&self, value: &E) -> BTreeSet<i64> {
        let mut out = BTreeSet::new();
        for x in walk(value) {
            if x.is("result") {
                let k = x.args()[0].int();
                out.extend(self.returned.iter().filter(|(key, _)| Some(*key as i128) == k).map(|(_, o)| *o));
            } else if x.is("unknown") && x.args().len() > 2 && x.args()[2].str().is_some_and(|r| RESULTS.contains(&r)) {
                let k = x.args()[1].int();
                out.extend(self.returned.iter().filter(|(key, _)| Some(*key as i128) == k).map(|(_, o)| *o));
            }
        }
        out
    }

    pub fn escape(&mut self, off: i64) { self.escaped.insert(off); }

    /// Forget what a call may change (assumptions A1 and A2).
    pub fn after_call(&mut self, b: &Binary, key: u64, name: Option<&str>, target: Option<&E>) {
        let at = key;
        let hidden = stack_offset(&self.get("rdi", 64)).is_some();
        let plain = ctypes::write_sizes(name, false);
        let careful = ctypes::write_sizes(name, hidden);
        let most = ctypes::registers(name, "x86_64").unwrap_or(X86_ARGS.len());
        let mut passed = BTreeSet::new();
        let earlier = self.escaped.clone();
        self.fresh = vec![];
        let mut fresh = vec![];
        let mut doubts = vec![];
        for (i, value) in self.arguments().into_iter().enumerate() {
            let off = stack_offset(&value);
            let mut size = if off.is_some() { plain.size(i) } else { None };
            let unsure = size.is_some() && i > 0 && careful.size(i).is_none();
            if (off.is_some() && earlier.contains(&off.unwrap())) || !self.trust { size = None }
            if let Some(sz) = size {
                let (status, why, effect) = self.check_call(b, at, name, target, X86_ARGS[i], sz);
                if effect.as_ref().is_some_and(|e| e.returns) { self.returned.insert((key, off.unwrap())); }
                if status == "unsafe" || (unsure && status != "safe") { size = None }
                else if status == "unchecked" {
                    let call = Call { at, name: name.map(Rc::from), arg: i, assumption: if sz != 0 { "A12" } else { "A11" }, why: Rc::from(why.unwrap_or_default().as_str()) };
                    doubts.push((ANYWHERE, 0, call));
                }
            }
            let Some(off) = off else {
                if i >= most && !self.returned.is_empty() && !self.came_back(&value).is_empty() { continue }
                let before = self.escaped.clone();
                self.give_away(&value);
                let extra: Vec<i64> = self.escaped.difference(&before).copied().collect();
                for x in extra { let e = self.extent(x); self.fill_region(x, e, key, RArg::N, None) }
                continue;
            };
            if size == Some(0) { continue }
            passed.insert(off);
            match size {
                None => {
                    self.escape(off);
                    let end = self.extent(off);
                    self.fill_region(off, end, key, RArg::I(i as i64), None);
                    for (a, bb) in self.known_writes(b, target, X86_ARGS[i]) {
                        if off + a < off || off + bb > end { self.fill_region(off + a, off + bb, key, RArg::I(i as i64), Some(off)) }
                    }
                }
                Some(sz) => {
                    self.fill_region(off, off + sz as i64, key, RArg::I(i as i64), None);
                    fresh.push((off, off + sz as i64));
                }
            }
        }
        for off in earlier.difference(&passed).copied().collect::<Vec<_>>() { let e = self.extent(off); self.fill_region(off, e, key, RArg::N, None) }
        if !doubts.is_empty() { self.doubts.extend(doubts) }
        if !self.doubts.is_empty() { for (a, bb) in fresh { self.refresh(a, bb) } }
        self.clobber_registers(key);
    }

    fn known_writes(&self, b: &Binary, target: Option<&E>, r: &str) -> Vec<(i64, i64)> {
        let Some(target) = target else { return vec![] };
        if !self.trust { return vec![] }
        let c = &b.notes.checker;
        let _ = p_();
        match c.visible(b, target) {
            Some(inside) => c.effect(b, inside, Some(reg(r))).writes.iter().copied().collect(),
            None => vec![],
        }
    }

    fn check_call(&self, b: &Binary, at: u64, name: Option<&str>, target: Option<&E>, r: &str, size: u32) -> (&'static str, Option<String>, Option<Effect>) {
        let Some(target) = target else { return ("unchecked", Some("a call through a pointer gets it".into()), None) };
        let _ = p_();
        let c = &b.notes.checker;
        let found = c.check(b, target, reg(r), size);
        c.calls.borrow_mut().insert((at, reg(r)), (name.map(|n| n.to_string()), if size != 0 { "A12" } else { "A11" }, found.0, found.1.clone()));
        found
    }

    /// Where a variable whose address was given away ends.
    pub fn extent(&self, off: i64) -> i64 {
        let fallback = if off < 0 { 0 } else { off + 4096 };
        self.bounds.iter().filter(|b| **b > off).copied().min().unwrap_or(fallback).min(fallback)
    }

    pub fn clobber_registers(&mut self, key: u64) {
        self.regs.retain(|r, _| X86_SAVED.contains(r));
        for r in X86_ARGS.iter().chain(["rax", "r10", "r11"].iter()) {
            if !X86_SAVED.contains(r) {
                let v = leaf("unknown", 64, vec![Arg::s("register changed by call"), Arg::I(key as i128), Arg::s(r)]);
                self.regs.insert(reg(r), v);
            }
        }
        for i in 0..16 {
            let r = format!("xmm{i}");
            let v = leaf("unknown", 128, vec![Arg::s("register changed by call"), Arg::I(key as i128), Arg::s(&r)]);
            self.regs.insert(reg(&r), v);
        }
        let res = leaf("result", 64, vec![Arg::I(key as i128)]);
        self.regs.insert(reg("rax"), res);
        self.heap = IndexMap::new();
        let m = leaf("mem", 0, vec![Arg::s("call"), Arg::I(key as i128)]);
        self.mem = m.clone();
        self.local = m;
        self.flags = None;
    }

    pub fn fill_region(&mut self, start: i64, end: i64, key: u64, arg: RArg, origin: Option<i64>) {
        for (off, value) in self.stack.clone() {
            let stop = off + (value.w() / 8) as i64;
            if off < end && start < stop {
                self.stack.shift_remove(&off);
                if off < start { let x = extract(&value, 0, ((start - off) * 8) as u32); self.stack.insert(off, x); }
                if stop > end { let x = extract(&value, ((end - off) * 8) as u32, ((stop - end) * 8) as u32); self.stack.insert(end, x); }
            }
        }
        let mut kept = vec![];
        for r in &self.regions {
            if r.end <= start || r.start >= end { kept.push(r.clone()); continue }
            if r.start < start { kept.push(Region { end: start, ..r.clone() }) }
            if r.end > end { kept.push(Region { start: end, ..r.clone() }) }
        }
        kept.push(Region { start, end, key, arg, origin: origin.unwrap_or(start) });
        kept.sort_by_key(|r| r.start);
        self.regions = kept;
    }

    pub fn havoc_memory(&mut self, why: &str) {
        if self.track.is_some() { return self.weaken() }
        self.heap = IndexMap::new();
        let m = leaf("mem", 0, vec![Arg::s(why), Arg::I(self.addr as i128)]);
        self.mem = m.clone();
        self.local = m;
        let addr = self.addr;
        self.regions = self.regions.iter().map(|r| Region { start: r.start, end: r.end, key: addr, arg: RArg::Lost, origin: r.start }).collect();
        for (off, value) in self.stack.clone() {
            let v = leaf("unknown", value.w(), vec![Arg::s(why), Arg::I(self.addr as i128), Arg::I(off as i128)]);
            self.stack.insert(off, v);
        }
    }

    // --- conditions --------------------------------------------------------------------------------------------
    pub fn condition(&self, code: &str) -> E {
        match &self.flags { Some(f) => condition(f, code), None => self.unknown(1, &format!("condition {code}")) }
    }

    // --- callee.py: Track ----------------------------------------------------------------------------------------
    fn tr(&self) -> &Track { self.track.as_ref().unwrap() }
    fn tr_mut(&mut self) -> &mut Track { self.track.as_mut().unwrap() }

    /// Could this instruction have read the pointer, or a frame address?
    pub fn input_flags(&self) -> (bool, bool) {
        let (mut taint, mut frame) = (false, false);
        let t = self.tr();
        let Some(insn) = &t.insn else { return (false, false) };
        for r in callee::registers(insn) {
            let Some(e) = t.before.get(r) else { continue };
            if *e == sp0() || stack_offset(e).is_some() { frame = frame || r != "rsp" } else {
                let (a, b) = self.flags_of(e);
                taint |= a;
                frame |= b;
            }
        }
        (taint, frame)
    }

    /// (may be made from the pointer, may be a frame address)
    pub fn flags_of(&self, e: &E) -> (bool, bool) {
        let (mut taint, mut frame) = (false, false);
        let (p, sp) = (p_(), sp0());
        let mut todo = vec![e.clone()];
        let mut seen = HashSet::new();
        while let Some(x) = todo.pop() {
            if !seen.insert(x.uid()) { continue }
            if x == p { taint = true }
            else if x == sp { frame = true }
            else if x.is("unknown") {
                let (t, f) = match x.args()[0].str().and_then(mark_flags) { Some(tf) => tf, None => self.input_flags() };
                taint |= t;
                frame |= f;
            } else if ["eq", "ult", "slt"].contains(&x.op()) {
            } else if x.is("ite") { todo.push(x.arg(1).clone()); todo.push(x.arg(2).clone()) }
            else { todo.extend(children(&x)) }
        }
        (taint, frame)
    }

    pub fn plain(&self, e: &E) -> E {
        let (p, sp) = (p_(), sp0());
        if e.is_const() || e.is("import") || *e == p || *e == sp { return e.clone() }
        if e.w() == 64 && e.is("add") && e.arg(1).is_const() && (*e.arg(0) == p || *e.arg(0) == sp) { return e.clone() }
        if e.is("unknown") && e.args()[0].str().and_then(mark_flags).is_some() { return e.clone() }
        let (t, f) = self.flags_of(e);
        mark(e.w(), t, f)
    }

    pub fn weaken(&mut self) {
        for (off, v) in self.stack.clone() {
            let (t, f) = self.flags_of(&v);
            let m = mark(v.w(), t, f);
            self.stack.insert(off, m);
        }
    }

    pub fn tainted_slots(&self) -> bool { self.stack.values().any(|v| self.flags_of(v).0) }

    pub fn expose(&mut self, value: &E) {
        let t = self.tr_mut();
        t.exposed = true;
        let off = stack_offset(value);
        if off.is_none() || off.unwrap() >= 0 { t.effect.borrow_mut().reads_stack = true }
    }

    pub fn fail(&self, why: &str) {
        let mut e = self.tr().effect.borrow_mut();
        if e.unknown.is_none() { e.unknown = Some(why.to_string()) }
    }

    fn t_load(&mut self, b: &Binary, addr: &E, w: u32) -> E {
        let addr = self.plain(addr);
        if let Some(off) = stack_offset(&addr) {
            if off + (w / 8) as i64 > 8 { self.tr().effect.borrow_mut().reads_stack = true }
            let v = self.load_stack(off, w);
            return self.plain(&v);
        }
        if addr.is_const() {
            if let Some(f) = self.load_fixed(b, addr.value() as u64, w) { return f }
        }
        let (_, frame) = self.flags_of(&addr);
        if !frame { return mark(w, false, self.tr().exposed) }
        self.tr().effect.borrow_mut().reads_stack = true;
        let any = self.stack.values().map(|v| self.flags_of(v)).collect::<Vec<_>>().iter().any(|(t, _)| *t);
        mark(w, any, true)
    }

    fn t_store(&mut self, addr: &E, value: &E, w: u32) {
        let v = rs(value, w);
        let value = self.plain(&v);
        let addr = self.plain(addr);
        let (taint, frame) = self.flags_of(&value);
        if let Some(off) = stack_offset(&addr) { self.store_stack(off, value); return }
        let (to_pointer, to_frame) = self.flags_of(&addr);
        let at = callee::pointer_offset(&addr);
        {
            let mut e = self.tr().effect.borrow_mut();
            if let Some(at) = at { e.write(at, at + (w / 8) as i64) } else if to_pointer { e.anywhere = true }
        }
        if to_frame || self.tr().exposed {
            self.weaken();
            if taint { self.fail("it saves the pointer at a place on the stack that is not known") }
        }
        if to_frame && !to_pointer { return }
        {
            let mut e = self.tr().effect.borrow_mut();
            if taint && e.keeps.is_none() { e.keeps = Some(format!("it stores the pointer in memory at {:#x}", self.addr)) }
        }
        if frame { self.expose(&value) }
    }

    /// callee.py: Track.gave_up — an instruction the translation does not know.
    pub fn gave_up(&mut self, insn: &Insn) {
        let (taint, frame) = self.input_flags();
        let last = insn.mnemonic.split(' ').last().unwrap_or("");
        let memory = insn.operands.iter().any(|o| o.kind == crate::x86::OpType::Mem)
            || ["st", "ld", "cas", "swp", "dc", "sys", "at", "ic", "prf", "svc"].iter().any(|p| insn.mnemonic.starts_with(p))
            || ["movs", "stos", "ins", "outs", "lods", "scas", "cmps"].iter().any(|p| last.starts_with(p));
        let base_sp = insn.operands.iter().any(|o| o.kind == crate::x86::OpType::Mem && ["sp", "rsp", "esp"].contains(&o.base));
        if taint && memory { self.fail(&format!("instruction {} at {:#x} is not understood", insn.mnemonic, insn.address)) }
        if memory && (frame || base_sp) {
            if self.tainted_slots() { self.fail(&format!("instruction {} at {:#x} is not understood", insn.mnemonic, insn.address)) }
            self.tr_mut().exposed = true;
            self.tr().effect.borrow_mut().reads_stack = true;
        }
        if ["svc", "syscall", "sysenter", "int"].contains(&insn.mnemonic.as_str()) && (taint || frame || self.tainted_slots()) {
            self.fail("it calls the system directly")
        }
        self.weaken();
    }
}

/// An address as (base, offset). A fixed address has no base.
fn parts(e: &E) -> (Option<E>, i128) {
    if e.is("add") && e.arg(1).is_const() { return (Some(e.arg(0).clone()), signed(e.arg(1).value(), 64)) }
    if e.is_const() { (None, e.value() as i128) } else { (Some(e.clone()), 0) }
}

/// Can two addresses never overlap? Only known for the same base.
fn apart(a: &E, asize: i128, b: &E, bsize: i128) -> bool {
    let ((x, i), (y, j)) = (parts(a), parts(b));
    x == y && (i + asize <= j || j + bsize <= i)
}

fn inverse(code: &str) -> Option<&'static str> {
    Some(match code { "ne" => "eq", "uge" => "ult", "ugt" => "ule", "sge" => "slt", "sgt" => "sle", "pos" => "neg", "novf" => "ovf", _ => return None })
}

/// A 1-bit expression for a condition such as 'eq' or 'slt'.
pub fn condition(flags: &Flags, code: &str) -> E {
    if let Some(base) = inverse(code) { let x = condition(flags, base); return not1(x) }
    match flags {
        Flags::Unknown(at) => leaf("unknown", 1, vec![Arg::s("flags"), Arg::I(*at as i128), Arg::s(code)]),
        Flags::Sub(a, b) => {
            let zero = cu(0, a.w());
            match code {
                "eq" => m2("eq", 1, a.clone(), b.clone()),
                "ult" => m2("ult", 1, a.clone(), b.clone()),
                "ule" => { let x = m2("ult", 1, b.clone(), a.clone()); not1(x) }
                "slt" => m2("slt", 1, a.clone(), b.clone()),
                "sle" => { let x = m2("slt", 1, b.clone(), a.clone()); not1(x) }
                "neg" => { let d = m2("sub", a.w(), a.clone(), b.clone()); m2("slt", 1, d, zero) }
                _ => {
                    let w = a.w() + 1;
                    let sa = m1("sext", w, a.clone());
                    let sb = m1("sext", w, b.clone());
                    let diff = m2("sub", w, sa, sb);
                    let d = m2("sub", a.w(), a.clone(), b.clone());
                    let sd = m1("sext", w, d);
                    let eq = m2("eq", 1, diff, sd);
                    not1(eq)
                }
            }
        }
        Flags::Add(a, b) | Flags::Inc(a, b) => {
            let r = m2("add", a.w(), a.clone(), b.clone());
            let w = a.w() + 1;
            let sa = m1("sext", w, a.clone());
            let sb = m1("sext", w, b.clone());
            let wide_ = m2("add", w, sa, sb);
            match code {
                "eq" => { let z = cu(0, a.w()); m2("eq", 1, r, z) }
                "neg" => { let z = cu(0, a.w()); m2("slt", 1, r, z) }
                "slt" => { let z = cu(0, w); m2("slt", 1, wide_, z) }
                "sle" => {
                    let z = cu(0, w);
                    let x = m2("slt", 1, wide_, z);
                    let z2 = cu(0, a.w());
                    let y = m2("eq", 1, r, z2);
                    m2("or", 1, x, y)
                }
                "ovf" => { let s = m1("sext", w, r); let e = m2("eq", 1, wide_, s); not1(e) }
                _ => {
                    if matches!(flags, Flags::Inc(..)) {
                        return leaf("unknown", 1, vec![Arg::s("carry after inc or dec"), Arg::E(r), Arg::s(code)]);
                    }
                    let below = m2("ult", 1, r.clone(), a.clone());
                    if code == "ult" { below } else { let z = cu(0, a.w()); let e = m2("eq", 1, r, z); m2("or", 1, below, e) }
                }
            }
        }
        Flags::Logic(r) | Flags::Result(r) => {
            let zero = cu(0, r.w());
            match code {
                "eq" => return m2("eq", 1, r.clone(), zero),
                "neg" => return m2("slt", 1, r.clone(), zero),
                _ => {}
            }
            if matches!(flags, Flags::Result(_)) { return leaf("unknown", 1, vec![Arg::s("flag"), Arg::E(r.clone()), Arg::s(code)]) }
            match code {
                "slt" => m2("slt", 1, r.clone(), zero),
                "sle" => { let x = m2("slt", 1, zero, r.clone()); not1(x) }
                "ovf" => f_(),
                "ult" => f_(),
                _ => m2("eq", 1, r.clone(), zero),       // 'ule'
            }
        }
    }
}
