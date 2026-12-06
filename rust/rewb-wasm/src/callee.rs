//! `binqlib/callee.py`: what a called function does with a pointer it is given — where it may write through it,
//! whether it may keep it or return it, or why that can't be told. Functions that call each other are solved
//! together, starting from "they do nothing" and repeating until nothing changes.
use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::rc::Rc;

use indexmap::IndexMap;

use crate::binary::Binary;
use crate::ctypes::{self, short as shorten};
use crate::flow::{never_returns, Flow};
use crate::lift::{self, Kind};
use crate::state::{mark, reg, wide, Reg, State, X86_ARGS, X86_SAVED};
use crate::values::*;
use crate::x86::{Insn, OpType};

const MAX_CLOSURE: usize = 300;
const MAX_BYTES: u64 = 1 << 17;
const MAX_RANGES: usize = 48;
const GROW_AFTER: u32 = 4;

/// n if e is P + n.
pub fn pointer_offset(e: &E) -> Option<i64> {
    let p = p_();
    if *e == p { return Some(0) }
    if e.is("add") && *e.arg(0) == p && e.arg(1).is_const() { return Some(signed(e.arg(1).value(), 64) as i64) }
    None
}

/// What one function may do with one pointer.
#[derive(Clone, Default, Debug)]
pub struct Effect {
    pub writes: BTreeSet<(i64, i64)>,
    pub anywhere: bool,
    pub keeps: Option<String>,
    pub returns: bool,
    pub unknown: Option<String>,
    pub reads_stack: bool,
}

impl Effect {
    pub fn write(&mut self, start: i64, end: i64) {
        let mut ranges: Vec<(i64, i64)> = self.writes.iter().copied().collect();
        if !ranges.contains(&(start, end)) { ranges.push((start, end)) }
        ranges.sort();
        let mut out = vec![ranges[0]];
        for (a, b) in &ranges[1..] {
            let l = out.last_mut().unwrap();
            if *a <= l.1 { l.1 = (*b).max(l.1) } else { out.push((*a, *b)) }
        }
        if out.len() > MAX_RANGES || out.iter().any(|(a, b)| a.abs() > 1 << 16 || b.abs() > 1 << 16) { self.anywhere = true; out.clear() }
        self.writes = out.into_iter().collect();
    }

    fn shape(&self) -> (BTreeSet<(i64, i64)>, bool, bool, bool, bool, bool) {
        (self.writes.clone(), self.anywhere, self.keeps.is_some(), self.returns, self.unknown.is_some(), self.reads_stack)
    }

    /// Never forget what an earlier round found.
    fn merge(&mut self, old: &Effect) {
        for (a, b) in &old.writes { self.write(*a, *b) }
        self.anywhere |= old.anywhere;
        self.keeps = old.keeps.clone().or(self.keeps.clone());
        self.unknown = old.unknown.clone().or(self.unknown.clone());
        self.returns = self.returns || old.returns;
        self.reads_stack = self.reads_stack || old.reads_stack;
    }
}

/// Every register an instruction mentions, reads or writes.
pub fn registers(insn: &Insn) -> BTreeSet<Reg> {
    let mut names: Vec<&str> = insn.read.iter().chain(insn.written.iter()).copied().collect();
    for o in &insn.operands {
        if o.kind == OpType::Reg { names.push(o.reg) }
        else if o.kind == OpType::Mem { if !o.base.is_empty() { names.push(o.base) } if !o.index.is_empty() { names.push(o.index) } }
    }
    let mut out = BTreeSet::new();
    for n in names {
        let name = match lift::place(n) { Some(p) => Some(p.0), None if n.starts_with("ymm") || n.starts_with("zmm") => Some(reg(&format!("xmm{}", &n[3..]))), None => None };
        if let Some(r) = name { out.insert(r); }
    }
    out
}

fn join(s: &State, a: &E, b: &E) -> E {
    if a == b { return a.clone() }
    let ((t1, f1), (t2, f2)) = (s.flags_of(a), s.flags_of(b));
    mark(a.w(), t1 || t2, f1 || f2)
}

fn merge(states: &[State]) -> State {
    let mut s = states[0].clone();
    for x in &states[1..] {
        // the original goes through a set of names (Python's hashing picks the order); here, name order
        let names: BTreeSet<Reg> = s.regs.keys().chain(x.regs.keys()).copied().collect();
        for r in names {
            let w = if wide(r) { 128 } else { 64 };
            let (a, b) = (s.get(r, w), x.get(r, w));
            let v = join(&s, &a, &b);
            s.regs.insert(r, v);
        }
        let sw: Vec<(i64, u32)> = { let mut v: Vec<_> = s.stack.iter().map(|(o, v)| (*o, v.w())).collect(); v.sort(); v };
        let xw: Vec<(i64, u32)> = { let mut v: Vec<_> = x.stack.iter().map(|(o, v)| (*o, v.w())).collect(); v.sort(); v };
        if sw == xw {
            let mut new = IndexMap::new();
            for (o, v) in s.stack.clone() { let j = join(&s, &v, &x.stack[&o]); new.insert(o, j); }
            s.stack = new;
        } else {
            let mut edges: BTreeSet<i64> = BTreeSet::new();
            for y in [&s, x] { for (o, v) in &y.stack { edges.insert(*o); edges.insert(o + (v.w() / 8) as i64); } }
            let edges: Vec<i64> = edges.into_iter().collect();
            let covered = |y: &State, a: i64| y.stack.iter().any(|(o, v)| *o <= a && a < o + (v.w() / 8) as i64);
            let whole: HashMap<i64, i64> = s.stack.iter().filter(|(o, v)| x.stack.get(*o).is_some_and(|xv| xv.w() == v.w())).map(|(o, v)| (*o, (v.w() / 8) as i64)).collect();
            let mut new = IndexMap::new();
            let mut i = 0;
            while i + 1 < edges.len() {
                let a = edges[i];
                let mut b = edges[i + 1];
                if let Some(size) = whole.get(&a) { if *size != 0 { b = a + size } }
                if covered(&s, a) || covered(x, a) {
                    let l = s.load_stack(a, ((b - a) * 8) as u32);
                    let l = s.plain(&l);
                    let r = x.load_stack(a, ((b - a) * 8) as u32);
                    let r = s.plain(&r);
                    let j = join(&s, &l, &r);
                    new.insert(a, j);
                }
                while i + 1 < edges.len() && edges[i] < b { i += 1 }
            }
            s.stack = new;
        }
        let ex = x.track.as_ref().unwrap().exposed;
        s.track.as_mut().unwrap().exposed |= ex;
    }
    s.flags = None;
    s
}

fn same(a: &State, b: &State) -> bool {
    a.regs == b.regs && a.stack == b.stack && a.track.as_ref().unwrap().exposed == b.track.as_ref().unwrap().exposed
}

fn short(name: Option<&str>) -> String { match name { Some(n) => shorten(n), None => "a call through a pointer".into() } }

type Key = (u64, Option<Reg>);

fn key_str(k: &Key) -> String {
    match k.1 { Some(r) => format!("({}, '{}')", k.0, r), None => format!("({}, None)", k.0) }
}

/// Answers for one program file. Results are kept.
#[derive(Default)]
pub struct Checker {
    done: RefCell<HashMap<Key, Effect>>,
    deps: RefCell<HashMap<Key, Vec<Key>>>,
    too_many: RefCell<HashSet<Key>>,
    cfgs: RefCell<HashMap<u64, Result<Rc<Flow>, String>>>,
    sizes: RefCell<HashMap<Key, bool>>,
    /// (call, register) -> (name, assumption, status, reason), for the record
    pub calls: RefCell<HashMap<(u64, Reg), (Option<String>, &'static str, &'static str, Option<String>)>>,
}

struct One<'a> { b: &'a Binary, checker: &'a Checker, address: u64, reg: Option<Reg> }

impl Checker {
    /// The function's blocks, found without trusting A11 and A12.
    fn cfg(&self, b: &Binary, address: u64) -> Result<Rc<Flow>, String> {
        if let Some(f) = self.cfgs.borrow().get(&address) { return f.clone() }
        let found = if b.function_end(address) - address > MAX_BYTES { Err("it is too large".to_string()) }
                    else { Flow::new(b, address, false).map(Rc::new) };
        self.cfgs.borrow_mut().insert(address, found.clone());
        found
    }

    /// The address of the called function, if its code is in this file and nothing can replace it.
    pub fn visible(&self, b: &Binary, at: &E) -> Option<u64> {
        if at.is_const() && b.function_names.contains_key(&(at.value() as u64)) { return Some(at.value() as u64) }
        None
    }

    fn name(&self, b: &Binary, at: &E) -> Option<String> {
        if at.is_const() { return b.code_name(at.value() as u64) }
        if at.is("import") { return at.args()[0].str().map(|s| s.to_string()) }
        None
    }

    fn reason(&self, b: &Binary, at: &E) -> String {
        match self.name(b, at) { Some(n) => format!("the code of {} is not in this file", shorten(&n)), None => "a call through a pointer gets it".into() }
    }

    pub fn effect(&self, b: &Binary, address: u64, r: Option<Reg>) -> Effect {
        let root = (address, r);
        let known = self.done.borrow().contains_key(&root) || self.too_many.borrow().contains(&root);
        if !known { self.solve(b, root) }
        if self.too_many.borrow().contains(&root) || self.closure(b, root) {
            return Effect { unknown: Some("too much code is involved".into()), ..Default::default() };
        }
        self.done.borrow()[&root].clone()
    }

    fn solve(&self, b: &Binary, root: Key) {
        let mut table: IndexMap<Key, Effect> = IndexMap::new();
        table.insert(root, Effect::default());
        let mut users: HashMap<Key, BTreeSet<Key>> = HashMap::new();
        let mut todo = vec![root];
        while let Some(key) = todo.pop() {
            let mut needs: Vec<Key> = vec![];
            let mut new = {
                let mut get = |k: Key| -> Effect {
                    if !needs.contains(&k) { needs.push(k) }
                    if let Some(e) = self.done.borrow().get(&k) { return e.clone() }
                    users.entry(k).or_default().insert(key);
                    if !table.contains_key(&k) { table.insert(k, Effect::default()); todo.push(k); }
                    table[&k].clone()
                };
                One { b, checker: self, address: key.0, reg: key.1 }.run(&mut get)
            };
            new.merge(&table[&key]);
            self.deps.borrow_mut().insert(key, needs);
            if self.too_big(b, table.keys()) { self.too_many.borrow_mut().insert(root); return }
            if new.shape() != table[&key].shape() {
                table.insert(key, new);
                let mut us: Vec<Key> = users.get(&key).map(|u| u.iter().copied().collect()).unwrap_or_default();
                us.sort_by_key(key_str);
                for k in us { if !todo.contains(&k) { todo.insert(0, k) } }
            }
        }
        self.done.borrow_mut().extend(table);
    }

    fn too_big<'k>(&self, b: &Binary, keys: impl Iterator<Item = &'k Key>) -> bool {
        let keys: Vec<&Key> = keys.collect();
        if keys.len() > MAX_CLOSURE { return true }
        let addrs: BTreeSet<u64> = keys.iter().map(|k| k.0).collect();
        addrs.iter().map(|a| b.function_end(*a) - a).sum::<u64>() > MAX_BYTES
    }

    /// Is everything behind this question too big? The same answer, whatever was asked before.
    fn closure(&self, b: &Binary, root: Key) -> bool {
        if let Some(v) = self.sizes.borrow().get(&root) { return *v }
        let mut seen: IndexMap<Key, ()> = IndexMap::new();
        let mut todo = vec![root];
        while let Some(k) = todo.pop() {
            if seen.contains_key(&k) { continue }
            seen.insert(k, ());
            if seen.len() > MAX_CLOSURE { break }
            if let Some(d) = self.deps.borrow().get(&k) { todo.extend(d.iter().copied()) }
        }
        let v = self.too_big(b, seen.keys());
        self.sizes.borrow_mut().insert(root, v);
        v
    }

    /// (status, reason, effect) for a call that may write `size` bytes through register `reg`.
    pub fn check(&self, b: &Binary, at: &E, r: Reg, size: u32) -> (&'static str, Option<String>, Option<Effect>) {
        let Some(inside) = self.visible(b, at) else { return ("unchecked", Some(self.reason(b, at)), None) };
        let e = self.effect(b, inside, Some(r));
        if let Some(k) = &e.keeps { return ("unsafe", Some(k.clone()), Some(e.clone())) }
        let beyond: Vec<(i64, i64)> = e.writes.iter().copied().filter(|(a, z)| *a < 0 || *z > size as i64).collect();
        if e.anywhere { return ("unsafe", Some("it writes through the pointer at places that are not known".into()), Some(e)) }
        if let Some(first) = beyond.first() { return ("unsafe", Some(format!("it writes bytes {} to {} from the pointer", first.0, first.1 - 1)), Some(e)) }
        if let Some(u) = &e.unknown { return ("unchecked", Some(u.clone()), Some(e.clone())) }
        ("safe", None, Some(e))
    }
}

impl<'a> One<'a> {
    fn run(&self, get: &mut dyn FnMut(Key) -> Effect) -> Effect {
        let effect = Rc::new(RefCell::new(Effect::default()));
        match self.checker.cfg(self.b, self.address) {
            Err(e) => { effect.borrow_mut().unknown = Some(e) }
            Ok(cfg) => {
                if let Some(first) = cfg.incomplete.first() { effect.borrow_mut().unknown = Some(first.clone()) }
                if let Err(why) = self.follow(&cfg, effect.clone(), get) { effect.borrow_mut().unknown = Some(why) }
            }
        }
        let e = effect.borrow().clone();
        e
    }

    fn follow(&self, cfg: &Flow, effect: Rc<RefCell<Effect>>, get: &mut dyn FnMut(Key) -> Effect) -> Result<(), String> {
        let first = State::new_track(self.reg, effect);
        let mut outs: HashMap<u64, State> = HashMap::new();
        let position: HashMap<u64, usize> = cfg.order.iter().enumerate().map(|(i, b)| (*b, i)).collect();
        let mut came: HashMap<u64, State> = HashMap::new();
        let mut visits: HashMap<u64, u32> = HashMap::new();
        let mut pending: BTreeSet<u64> = [cfg.start].into();
        let mut rounds = 0;
        while !pending.is_empty() {
            rounds += 1;
            if rounds > 40 * cfg.order.len() + 200 { return Err("its values did not settle".into()) }
            let bk = *pending.iter().min_by_key(|x| position.get(x).copied().unwrap_or(usize::MAX)).unwrap();
            pending.remove(&bk);
            let mut states: Vec<State> = cfg.blocks[&bk].preds.iter().filter_map(|p| outs.get(p).cloned()).collect();
            if bk == cfg.start { states.push(first.clone()) }
            let mut s = merge(&states);
            let v = visits.entry(bk).or_insert(0);
            *v += 1;
            if *v > GROW_AFTER.max(1) { s = merge(&[came[&bk].clone(), s]) }
            came.insert(bk, s.clone());
            if s.track.as_ref().unwrap().exposed && s.tainted_slots() { s.fail("it keeps the pointer on the stack while others may read there") }
            self.block(cfg, bk, &mut s, get)?;
            let changed = match outs.get(&bk) { None => true, Some(o) => !same(o, &s) };
            if changed {
                outs.insert(bk, s);
                pending.extend(cfg.blocks[&bk].succs.iter().copied());
            }
        }
        Ok(())
    }

    fn block(&self, cfg: &Flow, bk: u64, s: &mut State, get: &mut dyn FnMut(Key) -> Effect) -> Result<(), String> {
        let b = self.b;
        let no_succs = cfg.blocks[&bk].succs.is_empty();
        for insn in cfg.blocks[&bk].insns.clone() {
            s.addr = insn.address;
            {
                let before = s.regs.clone();
                let t = s.track.as_mut().unwrap();
                t.insn = Some(insn.clone());
                t.before = before;
            }
            let (kind, target) = lift::flow(&insn);
            match kind {
                Kind::Next => { lift::step(b, &insn, s); }
                Kind::Call => { if !never_returns(b, target.unwrap(), 3) { self.call(s, &c64(target.unwrap() as i128), false, get) } }
                Kind::ICall => { let t = lift::target(b, &insn, s); let w = s.plain(&t); self.call(s, &w, false, get) }
                Kind::Jump if !cfg.inside(target.unwrap()) => self.call(s, &c64(target.unwrap() as i128), true, get),
                Kind::IJump => {
                    let at = lift::target(b, &insn, s);
                    if no_succs { let w = s.plain(&at); self.call(s, &w, true, get) }
                }
                Kind::Branch => {
                    lift::branch_condition(&insn, s);
                    if !cfg.inside(target.unwrap()) { s.fail(&format!("a branch at {:#x} leaves the function", insn.address)) }
                }
                Kind::Ret => self.leave(s),
                _ => {}
            }
            if stack_offset(&s.regs[&reg("rsp")]).is_none() { return Err(format!("the stack pointer is not followed after {:#x}", insn.address)) }
            if s.track.as_ref().unwrap().exposed && s.tainted_slots() { s.fail("it keeps the pointer on the stack while others may read there") }
        }
        Ok(())
    }

    fn leave(&self, s: &mut State) {
        for r in ["rax", "rdx", "xmm0", "xmm1"] {
            let v = s.get(r, if wide(r) { 128 } else { 64 });
            if s.flags_of(&v).0 { s.track.as_ref().unwrap().effect.borrow_mut().returns = true; return }
        }
    }

    fn call(&self, s: &mut State, at: &E, tail: bool, get: &mut dyn FnMut(Key) -> Effect) {
        let b = self.b;
        let inside = self.checker.visible(b, at);
        let name = self.checker.name(b, at);
        let mut args: Vec<&'static str> = X86_ARGS.iter().map(|r| reg(r)).collect();
        let bottom = stack_offset(&s.regs[&reg("rsp")]).unwrap_or(0);
        s.stack.retain(|o, v| o + (v.w() / 8) as i64 > bottom);
        if inside.is_none() {
            if let Some(most) = ctypes::registers(name.as_deref(), "x86_64") { args.truncate(most) }
        }
        let mut taint: IndexMap<Reg, E> = IndexMap::new();
        for r in &args {
            let v = s.get(r, 64);
            if s.flags_of(&v).0 { taint.insert(r, s.get(r, 64)); }
        }
        let mut loose = false;
        for i in 0..8 {
            let v = s.get(&format!("xmm{i}"), 128);
            if s.flags_of(&v).0 { loose = true; break }
        }
        let own_rules = name.as_deref().is_some_and(|n| ["OUTLINED_FUNCTION", "_OUTLINED_FUNCTION", "objc_retain_x", "objc_release_x", "swift_"].iter().any(|p| n.starts_with(p)));
        let mut returned = false;
        if s.flags_of(at).0 { s.fail("it calls through the pointer") }
        for r in &args {
            let v = s.get(r, 64);
            if s.flags_of(&v).1 { let v = s.get(r, 64); s.expose(&v) }
        }
        if own_rules && (loose || s.regs.values().any(|v| s.flags_of(v).0)) { s.fail(&format!("{} follows its own calling rules", short(name.as_deref()))) }
        if inside.is_none() {
            if !taint.is_empty() { s.fail(&self.checker.reason(b, at)) }
            else if s.tainted_slots() { s.fail(&format!("{} may read the pointer from the stack", short(name.as_deref()))) }
        }
        let effect = s.track.as_ref().unwrap().effect.clone();
        if let Some(inside) = inside {
            for (r, value) in &taint {
                let e = get((inside, Some(*r)));
                let at = pointer_offset(value);
                for (a, z) in &e.writes {
                    match at { None => effect.borrow_mut().anywhere = true, Some(at) => effect.borrow_mut().write(a + at, z + at) }
                }
                effect.borrow_mut().anywhere |= e.anywhere;
                if let Some(k) = &e.keeps {
                    let mut ef = effect.borrow_mut();
                    if ef.keeps.is_none() { ef.keeps = Some(if k.matches(": ").count() > 4 { k.clone() } else { format!("{}: {}", short(name.as_deref()), k) }) }
                }
                if let Some(u) = &e.unknown { s.fail(&if u.matches(": ").count() > 4 { u.clone() } else { format!("{}: {}", short(name.as_deref()), u) }) }
                returned |= e.returns;
            }
            if s.tainted_slots() || tail {
                let e = get((inside, taint.keys().next().copied()));
                if e.reads_stack || e.unknown.is_some() {
                    if s.tainted_slots() { s.fail(&format!("{} may read the pointer from the stack", short(name.as_deref()))) }
                    if tail { effect.borrow_mut().reads_stack = true }
                }
            }
        }
        if loose { s.fail(&format!("it may pass the pointer to {} in a vector register", short(name.as_deref()))) }
        if tail {
            if inside.is_none() { effect.borrow_mut().reads_stack = true }
            if returned { effect.borrow_mut().returns = true }
            return;
        }
        if s.track.as_ref().unwrap().exposed { s.weaken() }
        for r in s.regs.keys().copied().collect::<Vec<_>>() {
            if X86_SAVED.contains(&r) || r == "df" { continue }
            let v = s.regs[&r].clone();
            let (t, f) = s.flags_of(&v);
            if inside.is_some() || !(t || f) { s.regs.shift_remove(&r); }
        }
        let exposed = s.track.as_ref().unwrap().exposed;
        for r in ["rax", "rdx"] { s.regs.insert(reg(r), mark(64, returned, exposed)); }
        for r in ["xmm0", "xmm1"] { s.regs.insert(reg(r), mark(128, returned, exposed)); }
        s.flags = None;
    }
}
