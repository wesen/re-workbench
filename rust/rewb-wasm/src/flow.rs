//! `binqlib/flow.py`: whole-function analysis — blocks, merged values, events, guards. Line for line, with two
//! deliberate differences, both where the original's order comes from Python's string hashing (a different order
//! in every process): registers are merged in name order (`_merge`), and phis are tried for triviality in the order
//! they were found (`_values`). Jump tables are looked for only in sections the original names `__text`/`__const`,
//! which an ELF file does not have, so `cases` stays empty here as it does in the original.
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::rc::Rc;

use indexmap::IndexSet;

use crate::binary::Binary;
use crate::callee::Checker;
use crate::ctypes::short;
use crate::index::Index;
use crate::lift::{self, Kind};
use crate::state::{reg, Call, Flags, RArg, Region, State};
use crate::values::*;
use crate::x86::{self, Insn};

const NORETURN: &[&str] = &["__assert_fail", "__fortify_fail", "pthread_exit", "siglongjmp", "abort", "exit", "_exit", "__cxa_throw", "__cxa_rethrow",
    "__stack_chk_fail", "_Unwind_Resume", "__assert_rtn", "objc_exception_throw", "std::terminate()", "std::__throw_length_error(char const*)",
    "std::__1::__throw_length_error(char const*)", "__clang_call_terminate", "__cxa_bad_cast", "__cxa_call_unexpected", "longjmp",
    "__cxa_throw_bad_array_new_length"];

const MAX_INSNS: usize = 60000;

/// What the analysis keeps per file (elf.py: `flow_cache` and `notes`).
#[derive(Default)]
pub struct Notes {
    pub flows: RefCell<HashMap<u64, Rc<Flow>>>,
    pub noreturn: RefCell<HashMap<u64, bool>>,
    pub arity: RefCell<HashMap<u64, Option<usize>>>,
    pub index: RefCell<Option<Rc<Index>>>,
    pub checker: Checker,
}

/// flow.py: analyze — one function's analysis, kept with the file.
pub fn analyze(b: &Binary, address: u64) -> Result<Rc<Flow>, String> {
    if let Some(f) = b.notes.flows.borrow().get(&address) { return Ok(f.clone()) }
    let f = Rc::new(Flow::new(b, address, true)?);
    b.notes.flows.borrow_mut().insert(address, f.clone());
    Ok(f)
}

pub fn call_name(b: &Binary, target: &E) -> Option<String> {
    if target.is_const() { return b.code_name(target.value() as u64) }
    if target.is("import") { return target.args()[0].str().map(|s| s.to_string()) }
    None
}

/// Does this function have no way to return?
pub fn never_returns(b: &Binary, address: u64, depth: u32) -> bool {
    if let Some(v) = b.notes.noreturn.borrow().get(&address) { return *v }
    let name = b.code_name(address);
    if name.as_deref().is_some_and(|n| NORETURN.contains(&n)) { b.notes.noreturn.borrow_mut().insert(address, true); return true }
    if b.stubs.contains_key(&address) || depth == 0 || !b.function_names.contains_key(&address) { return false }
    b.notes.noreturn.borrow_mut().insert(address, false);
    let (start, end) = (address, b.function_end(address));
    let data = b.read(start, end - start).unwrap_or_default();
    let mut todo = vec![start];
    let mut seen = BTreeSet::new();
    let mut returns = false;
    while let Some(mut pc) = todo.pop() {
        while start <= pc && pc < end && !seen.contains(&pc) {
            seen.insert(pc);
            let off = (pc - start) as usize;
            let insn = x86::decode(&data[off..(off + 16).min(data.len())], pc);
            let Some(insn) = insn else { returns = true; break };
            let (kind, target) = lift::flow(&insn);
            let nxt = pc + insn.size;
            match kind {
                Kind::Next | Kind::ICall => pc = nxt,
                Kind::Call => { if never_returns(b, target.unwrap(), depth - 1) { break } pc = nxt }
                Kind::Jump => {
                    let t = target.unwrap();
                    if start <= t && t < end { pc = t } else { returns = !never_returns(b, t, depth - 1); break }
                }
                Kind::Branch => {
                    let t = target.unwrap();
                    if start <= t && t < end { todo.push(t) } else { returns = true }
                    pc = nxt;
                }
                Kind::Stop => break,
                _ => { returns = true; break }
            }
        }
        if returns { break }
    }
    b.notes.noreturn.borrow_mut().insert(address, !returns);
    !returns
}

pub struct Block {
    pub start: u64,
    pub insns: Vec<Rc<Insn>>,
    pub end_kind: Kind,
    pub succs: Vec<u64>,
    pub preds: Vec<u64>,
    pub target: Option<u64>,
}

/// A place a phi stands for: a register, stack bytes, a region of the stack, memory, local memory or the flags.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub enum Loc { R(&'static str), S(i64, i64), G(i64, i64), M, L, F }

impl Loc {
    fn arg(&self) -> Arg {
        match self {
            Loc::R(r) => Arg::T(vec![Arg::s("r"), Arg::s(r)]),
            Loc::S(o, s) => Arg::T(vec![Arg::s("s"), Arg::I(*o as i128), Arg::I(*s as i128)]),
            Loc::G(o, s) => Arg::T(vec![Arg::s("g"), Arg::I(*o as i128), Arg::I(*s as i128)]),
            Loc::M => Arg::T(vec![Arg::s("m")]),
            Loc::L => Arg::T(vec![Arg::s("l")]),
            Loc::F => Arg::T(vec![Arg::s("f")]),
        }
    }
    fn from_arg(a: &Arg) -> Option<Loc> {
        let Arg::T(v) = a else { return None };
        Some(match v.first()?.str()? {
            "r" => Loc::R(reg(v.get(1)?.str()?)),
            "s" => Loc::S(v.get(1)?.int()? as i64, v.get(2)?.int()? as i64),
            "g" => Loc::G(v.get(1)?.int()? as i64, v.get(2)?.int()? as i64),
            "m" => Loc::M,
            "l" => Loc::L,
            _ => Loc::F,
        })
    }
}

#[derive(Clone)]
pub struct Event {
    pub kind: &'static str,
    pub addr: u64,
    pub block: u64,
    pub order: usize,
    pub key: u64,
    pub name: Option<String>,
    pub target: Option<E>,
    pub args: Vec<E>,
    pub value: Option<E>,
    pub ptr: Option<E>,
    pub w: u32,
    pub tail: bool,
    pub text: Option<String>,
    pub used: BTreeSet<Call>,
}

impl Event {
    fn new(kind: &'static str, addr: u64, block: u64) -> Event {
        Event { kind, addr, block, order: 0, key: 0, name: None, target: None, args: vec![], value: None, ptr: None, w: 0, tail: false, text: None, used: BTreeSet::new() }
    }

    /// (object, slot) for a call through a method table.
    pub fn vcall(&self) -> Option<(E, u128)> {
        let t = self.target.as_ref()?;
        if self.name.is_none() && t.is("load") && t.w() == 64 {
            let (table, slot) = offset(t.arg(0));
            if table.is("load") && table.w() == 64 { return Some((table.arg(0).clone(), slot)) }
        }
        None
    }
}

pub struct Flow {
    pub start: u64,
    pub end: u64,
    pub trust: bool,
    pub name: String,
    pub incomplete: Vec<String>,
    pub cases: HashMap<u64, (E, BTreeMap<u64, Vec<i128>>)>,
    pub bounds: Rc<BTreeSet<i64>>,
    decode_cache: RefCell<HashMap<u64, Option<Rc<Insn>>>>,
    pub blocks: BTreeMap<u64, Block>,
    pub order: Vec<u64>,
    phis: IndexSet<(u64, Loc)>,
    pub outs: HashMap<u64, State>,
    pub ins: HashMap<u64, State>,
    taken: BTreeSet<i64>,
    pub events: Vec<Event>,
    pub calls: HashMap<u64, usize>,
    pub shape_used: BTreeSet<Call>,
}

impl Flow {
    pub fn new(b: &Binary, address: u64, trust: bool) -> Result<Flow, String> {
        let mut f = Flow {
            start: address, end: b.function_end(address), trust, name: b.function_name(address), incomplete: vec![], cases: HashMap::new(),
            bounds: Rc::new(BTreeSet::new()), decode_cache: RefCell::new(HashMap::new()), blocks: BTreeMap::new(), order: vec![],
            phis: IndexSet::new(), outs: HashMap::new(), ins: HashMap::new(), taken: BTreeSet::new(), events: vec![], calls: HashMap::new(),
            shape_used: BTreeSet::new(),
        };
        f.run(b)?;
        Ok(f)
    }

    pub fn decode(&self, b: &Binary, pc: u64) -> Option<Rc<Insn>> {
        if let Some(i) = self.decode_cache.borrow().get(&pc) { return i.clone() }
        let size = 16.min(self.end - pc);
        let insn = b.read(pc, size).and_then(|d| x86::decode(&d, pc)).map(Rc::new);
        self.decode_cache.borrow_mut().insert(pc, insn.clone());
        insn
    }

    pub fn inside(&self, pc: u64) -> bool { self.start <= pc && pc < self.end }

    fn build_blocks(&mut self, b: &Binary) -> Result<(), String> {
        let mut starts: BTreeSet<u64> = [self.start].into();
        let mut todo = vec![self.start];
        let mut ends: HashMap<u64, (Kind, Vec<u64>, Option<u64>)> = HashMap::new();
        let mut visited = BTreeSet::new();
        while let Some(mut pc) = todo.pop() {
            while !visited.contains(&pc) {
                if visited.len() > MAX_INSNS { return Err(format!("{} is too large to analyze", self.name)) }
                let insn = if self.inside(pc) { self.decode(b, pc) } else { None };
                let Some(insn) = insn else { self.incomplete.push(format!("code at {pc:#x} could not be read")); break };
                visited.insert(pc);
                let (kind, target) = lift::flow(&insn);
                let nxt = pc + insn.size;
                let out: Option<Vec<u64>> = match kind {
                    Kind::Branch => Some(vec![target.unwrap(), nxt]),
                    Kind::Jump => Some(vec![target.unwrap()]),
                    Kind::Ret | Kind::Stop => Some(vec![]),
                    Kind::IJump => Some(self.cases.get(&pc).map(|c| c.1.keys().copied().collect()).unwrap_or_default()),
                    Kind::Call if never_returns(b, target.unwrap(), 3) => Some(vec![]),
                    _ => None,
                };
                if let Some(out) = out {
                    ends.insert(pc, (kind, out.iter().copied().filter(|t| self.inside(*t)).collect(), target));
                    for t in out {
                        if self.inside(t) { starts.insert(t); todo.push(t) }
                    }
                    break;
                }
                pc = nxt;
            }
        }
        let mut blocks = BTreeMap::new();
        for s in starts.iter().copied() {
            if !visited.contains(&s) { continue }
            let mut blk = Block { start: s, insns: vec![], end_kind: Kind::Next, succs: vec![], preds: vec![], target: None };
            let mut pc = s;
            loop {
                let insn = self.decode(b, pc).unwrap();
                let size = insn.size;
                blk.insns.push(insn);
                if let Some((k, succs, t)) = ends.get(&pc) { blk.end_kind = *k; blk.succs = succs.clone(); blk.target = *t; break }
                pc += size;
                if starts.contains(&pc) || !visited.contains(&pc) {
                    blk.end_kind = Kind::Next;
                    blk.succs = if starts.contains(&pc) { vec![pc] } else { vec![] };
                    break;
                }
            }
            blocks.insert(s, blk);
        }
        let keys: Vec<u64> = blocks.keys().copied().collect();
        for k in &keys {
            let succs: Vec<u64> = blocks[k].succs.iter().copied().filter(|t| blocks.contains_key(t)).collect();
            blocks.get_mut(k).unwrap().succs = succs.clone();
            let mut seen = vec![];
            for t in succs { if !seen.contains(&t) { seen.push(t); blocks.get_mut(&t).unwrap().preds.push(*k) } }
        }
        self.blocks = blocks;
        self.order = self.rpo()?;
        Ok(())
    }

    fn rpo(&self) -> Result<Vec<u64>, String> {
        let Some(first) = self.blocks.get(&self.start) else { return Err(format!("KeyError: {}", self.start)) };
        let mut seen: BTreeSet<u64> = [self.start].into();
        let mut out = vec![];
        let mut stack: Vec<(u64, usize)> = vec![(self.start, 0)];
        let _ = first;
        while let Some((bk, i)) = stack.last().copied() {
            let succs = &self.blocks[&bk].succs;
            let mut j = i;
            let mut pushed = false;
            while j < succs.len() {
                let t = succs[j];
                j += 1;
                if !seen.contains(&t) {
                    seen.insert(t);
                    stack.last_mut().unwrap().1 = j;
                    stack.push((t, 0));
                    pushed = true;
                    break;
                }
            }
            if !pushed { out.push(bk); stack.pop(); }
        }
        out.reverse();
        Ok(out)
    }

    fn run(&mut self, b: &Binary) -> Result<(), String> {
        for _ in 0..12 {
            self.build_blocks(b)?;
            for _ in 0..4 {
                self.values(b)?;
                let taken = self.taken.clone();
                if taken == *self.bounds { break }
                self.bounds = Rc::new(taken);
            }
            if !self.jump_tables(b) { break }
        }
        self.make_events(b);
        for blk in self.blocks.values() {
            let last = blk.insns.last().unwrap().address;
            if blk.end_kind == Kind::IJump && blk.succs.is_empty() && !self.cases.contains_key(&last) {
                if !self.events.iter().any(|e| e.block == blk.start && e.tail) {
                    self.incomplete.push(format!("the jump at {last:#x} could not be resolved"));
                }
            }
        }
        Ok(())
    }

    fn values(&mut self, b: &Binary) -> Result<(), String> {
        self.phis = IndexSet::new();
        for attempt in 0..4 {
            self.fixpoint(b)?;
            let all: Vec<(u64, Loc)> = self.phis.iter().cloned().collect();
            let trivial: Vec<(u64, Loc)> = all.into_iter().filter(|p| self.trivial(p)).collect();
            if trivial.is_empty() { break }
            let keep: IndexSet<(u64, Loc)> = self.phis.iter().filter(|p| !trivial.contains(p)).cloned().collect();
            self.phis = keep;
            if attempt == 3 { self.fixpoint(b)? }
        }
        Ok(())
    }

    fn fixpoint(&mut self, b: &Binary) -> Result<(), String> {
        self.outs = HashMap::new();
        self.ins = HashMap::new();
        self.taken = BTreeSet::new();
        let position: HashMap<u64, usize> = self.order.iter().enumerate().map(|(i, b)| (*b, i)).collect();
        let mut pending: BTreeSet<u64> = self.order.iter().take(1).copied().collect();
        let mut rounds = 0;
        while !pending.is_empty() {
            rounds += 1;
            if rounds > 60 * self.order.len() + 500 { return Err(format!("{}: values did not settle", self.name)) }
            let bk = *pending.iter().min_by_key(|x| position.get(x).copied().unwrap_or(usize::MAX)).unwrap();
            pending.remove(&bk);
            let mut state = self.enter(bk);
            self.ins.insert(bk, state.clone());
            self.block(b, bk, &mut state, None);
            let changed = match self.outs.get(&bk) { None => true, Some(old) => !same(old, &state) };
            if changed {
                self.outs.insert(bk, state);
                pending.extend(self.blocks[&bk].succs.iter().copied());
            }
        }
        Ok(())
    }

    fn enter(&mut self, bk: u64) -> State {
        let mut states: Vec<State> = vec![];
        if bk == self.start {
            let mut first = State::new(self.bounds.clone());
            first.trust = self.trust;
            if self.blocks[&bk].preds.is_empty() { return first }
            states.push(first);
        }
        for p in &self.blocks[&bk].preds { if let Some(o) = self.outs.get(p) { states.push(o.clone()) } }
        if states.len() == 1 { return states.pop().unwrap() }
        self.merge(bk, states)
    }

    fn join(&mut self, s: &mut State, bk: u64, loc: Loc, values: Vec<E>, w: u32) -> E {
        let first = values[0].clone();
        if !self.phis.contains(&(bk, loc.clone())) && values.iter().all(|v| *v == first) { return first }
        self.phis.insert((bk, loc.clone()));
        for v in &values {
            let keep = matches!(&loc, Loc::R(r) if ["rsp", "x29", "rbp"].contains(r));
            if !keep { s.give_away(v) }
        }
        leaf("phi", w, vec![Arg::I(bk as i128), loc.arg()])
    }

    fn merge(&mut self, bk: u64, states: Vec<State>) -> State {
        let mut s = states[0].clone();
        s.escaped = states.iter().flat_map(|x| x.escaped.iter().copied()).collect();
        s.bounds = self.bounds.clone();
        s.doubts = states.iter().flat_map(|x| x.doubts.iter().cloned()).collect();
        s.rewritten = states.iter().flat_map(|x| x.rewritten.iter().cloned()).collect();
        s.used = states.iter().flat_map(|x| x.used.iter().cloned()).collect();
        s.returned = states.iter().flat_map(|x| x.returned.iter().copied()).collect();
        let esc = s.escaped.clone();
        s.doubts.retain(|d| !esc.contains(&d.0));
        let edges: BTreeSet<i64> = states.iter().flat_map(|x| x.fresh.iter().flat_map(|(a, z)| [*a, *z])).collect();
        let edges: Vec<i64> = edges.into_iter().collect();
        s.fresh = vec![];
        for w in edges.windows(2) {
            if states.iter().all(|x| x.is_fresh(w[0], w[1])) { s.refresh(w[0], w[1]) }
        }
        // registers: the original goes through a set of names, in an order Python's hashing picks; here, name order
        let names: BTreeSet<&'static str> = states.iter().flat_map(|x| x.regs.keys().copied()).collect();
        let mut regs = indexmap::IndexMap::new();
        for r in names {
            let wd = if crate::state::wide(r) { 128 } else { 64 };
            let values: Vec<E> = states.iter().map(|x| x.get(r, wd)).collect();
            let w = values[0].w();
            let v = self.join(&mut s, bk, Loc::R(r), values, w);
            regs.insert(r, v);
        }
        s.regs = regs;
        let mut edges: BTreeSet<i64> = BTreeSet::new();
        for x in &states {
            for (o, v) in &x.stack { edges.insert(*o); edges.insert(o + (v.w() / 8) as i64); }
            for r in &x.regions { edges.insert(r.start); edges.insert(r.end); }
        }
        let edges: Vec<i64> = edges.into_iter().collect();
        let mut whole: HashMap<i64, BTreeSet<i64>> = HashMap::new();
        for x in &states { for (o, v) in &x.stack { whole.entry(*o).or_default().insert((v.w() / 8) as i64); } }
        let mut stack = indexmap::IndexMap::new();
        let mut regions = vec![];
        let mut spans = vec![];
        let mut i = 0;
        while i + 1 < edges.len() {
            let off = edges[i];
            let mut end = edges[i + 1];
            if let Some(sizes) = whole.get(&off) {
                if sizes.len() == 1 {
                    let size = *sizes.iter().next().unwrap();
                    let ok = states.iter().all(|x| x.stack.iter().all(|(o, v)| {
                        let vs = (v.w() / 8) as i64;
                        !(*o < off + size && off < o + vs) || (*o == off && vs == size)
                    }));
                    if ok { end = off + size }
                }
            }
            spans.push((off, end));
            while i + 1 < edges.len() && edges[i] < end { i += 1 }
        }
        for (off, end) in spans {
            let size = end - off;
            if states.iter().any(|x| x.stack.iter().any(|(o, v)| *o < end && off < o + (v.w() / 8) as i64)) {
                let values: Vec<E> = states.iter().map(|x| x.load_stack(off, (size * 8) as u32)).collect();
                let v = self.join(&mut s, bk, Loc::S(off, size), values, (size * 8) as u32);
                stack.insert(off, v);
            } else {
                let found: Vec<Option<(u64, RArg, i64)>> = states.iter().map(|x| {
                    x.regions.iter().find(|r| r.start < end && off < r.end).map(|r| (r.key, r.arg.clone(), r.origin))
                }).collect();
                if found.iter().any(|f| f.is_some()) {
                    let loc = (bk, Loc::G(off, size));
                    if !self.phis.contains(&loc) && found.iter().all(|f| *f == found[0]) {
                        let (key, arg, origin) = found[0].clone().unwrap();
                        regions.push(Region { start: off, end, key, arg, origin });
                    } else {
                        self.phis.insert(loc);
                        regions.push(Region { start: off, end, key: bk, arg: RArg::Phi, origin: off });
                    }
                }
            }
        }
        regions.sort_by_key(|r| r.start);
        s.stack = stack;
        s.regions = regions;
        if self.phis.contains(&(bk, Loc::M)) || states.iter().any(|x| x.mem != s.mem) {
            self.phis.insert((bk, Loc::M));
            s.mem = leaf("mem", 0, vec![Arg::s("phi"), Arg::I(bk as i128)]);
        }
        if self.phis.contains(&(bk, Loc::L)) || states.iter().any(|x| x.local != s.local) {
            self.phis.insert((bk, Loc::L));
            s.local = leaf("mem", 0, vec![Arg::s("phi"), Arg::I(bk as i128)]);
        }
        let heap = s.heap.clone();
        s.heap = heap.into_iter().filter(|(a, v)| states.iter().all(|x| x.heap.get(a) == Some(v))).collect();
        if states.iter().any(|x| x.flags != s.flags) || self.phis.contains(&(bk, Loc::F)) {
            self.phis.insert((bk, Loc::F));
            s.flags = Some(Flags::Unknown(bk));
        }
        s
    }

    fn inputs(&self, bk: u64, loc: &Loc) -> Option<Vec<E>> {
        let mut states: Vec<State> = vec![];
        if bk == self.start { states.push(State::new(self.bounds.clone())) }
        for p in &self.blocks.get(&bk)?.preds { if let Some(o) = self.outs.get(p) { states.push(o.clone()) } }
        Some(match loc {
            Loc::R(r) => { let w = if crate::state::wide(r) { 128 } else { 64 }; states.iter().map(|x| x.get(r, w)).collect() }
            Loc::S(o, s) => states.iter().map(|x| x.load_stack(*o, (*s * 8) as u32)).collect(),
            Loc::M => states.iter().map(|x| x.mem.clone()).collect(),
            Loc::L => states.iter().map(|x| x.local.clone()).collect(),
            _ => return None,
        })
    }

    fn trivial(&self, phi: &(u64, Loc)) -> bool {
        let (bk, loc) = phi;
        let Some(values) = self.inputs(*bk, loc) else { return false };
        let me = if matches!(loc, Loc::M | Loc::L) { leaf("mem", 0, vec![Arg::s("phi"), Arg::I(*bk as i128)]) }
                 else { leaf("phi", values[0].w(), vec![Arg::I(*bk as i128), loc.arg()]) };
        let set: BTreeSet<u32> = values.iter().filter(|v| **v != me).map(|v| v.uid()).collect();
        set.len() <= 1
    }

    // --- one block -------------------------------------------------------------------------------------------------
    fn block(&mut self, b: &Binary, bk: u64, s: &mut State, mut emit: Option<&mut Vec<Event>>) {
        let insns = self.blocks[&bk].insns.clone();
        let no_succs = self.blocks[&bk].succs.is_empty();
        for insn in insns {
            s.addr = insn.address;
            s.last = BTreeSet::new();
            let (kind, target) = lift::flow(&insn);
            match kind {
                Kind::Next => {
                    let stores = lift::step(b, &insn, s);
                    if let Some(em) = emit.as_deref_mut() {
                        for (ptr, value, w) in stores {
                            if stack_offset(&ptr).is_none() {
                                let mut e = Event::new("store", insn.address, bk);
                                e.ptr = Some(ptr); e.value = Some(value); e.w = w; e.used = s.used.clone();
                                em.push(e);
                            }
                        }
                        self.note_text(b, &insn, s, bk, em);
                    }
                }
                Kind::Call | Kind::ICall => {
                    let at = if kind == Kind::Call { c64(target.unwrap() as i128) } else { lift::target(b, &insn, s) };
                    self.call(b, &insn, &at, s, bk, emit.as_deref_mut(), false);
                }
                Kind::Jump if !self.inside(target.unwrap()) => {
                    let at = c64(target.unwrap() as i128);
                    self.call(b, &insn, &at, s, bk, emit.as_deref_mut(), true);
                }
                Kind::IJump if no_succs => {
                    let at = lift::target(b, &insn, s);
                    if !self.looks_like_table(b, &at) { self.call(b, &insn, &at, s, bk, emit.as_deref_mut(), true) }
                }
                Kind::Branch => {
                    if let Some(em) = emit.as_deref_mut() {
                        let value = lift::branch_condition(&insn, s);
                        let mut e = Event::new("branch", insn.address, bk);
                        e.value = Some(value); e.used = s.used.clone();
                        em.push(e);
                    }
                }
                Kind::Ret => {
                    if let Some(em) = emit.as_deref_mut() {
                        let mut e = Event::new("ret", insn.address, bk);
                        e.value = Some(s.get("rax", 64)); e.used = s.used.clone();
                        em.push(e);
                    }
                }
                _ => {}
            }
            if kind == Kind::Branch && target.is_some() && !self.inside(target.unwrap()) && emit.is_some() {
                self.incomplete.push(format!("a branch at {:#x} leaves the function", insn.address));
            }
        }
    }

    fn looks_like_table(&self, b: &Binary, at: &E) -> bool {
        if at.is("load") && at.arg(0).is("load") { return false }
        walk(at).iter().any(|x| x.is("load") && walk(x.arg(0)).iter().any(|y| y.is_const() && matches!(b.section_at(y.value() as u64), Some("__text" | "__const"))))
    }

    fn call(&mut self, b: &Binary, insn: &Insn, at: &E, s: &mut State, bk: u64, emit: Option<&mut Vec<Event>>, tail: bool) {
        let key = insn.address;
        let name = call_name(b, at);
        for v in s.arguments() { if let Some(off) = stack_offset(&v) { self.taken.insert(off); } }
        if let Some(em) = emit {
            let mut e = Event::new("call", insn.address, bk);
            e.key = key; e.name = name.clone(); e.target = Some(at.clone()); e.args = s.arguments(); e.tail = tail; e.used = s.used.clone();
            em.push(e);
        }
        s.after_call(b, key, name.as_deref(), Some(at));
    }

    /// listing.py's llil: a call replayed, without recording it (flow._call with emit=None).
    pub fn replay_call(&self, b: &Binary, insn: &Insn, at: &E, s: &mut State) {
        let name = call_name(b, at);
        s.after_call(b, insn.address, name.as_deref(), Some(at));
    }

    fn note_text(&self, b: &Binary, insn: &Insn, s: &State, bk: u64, em: &mut Vec<Event>) {
        for op in insn.operands.iter().take(2) {
            if op.kind == x86::OpType::Reg {
                let r = lift::place(op.reg).map(|p| p.0);
                let value = r.and_then(|r| s.regs.get(r).cloned());
                if let Some(v) = value {
                    if v.is_const() && v.w() == 64 {
                        if let Some(t) = b.string_at(v.value() as u64) {
                            let mut e = Event::new("string", insn.address, bk);
                            e.text = Some(t); e.value = Some(v); e.used = s.last.clone();
                            em.push(e);
                        }
                    }
                }
                break;
            }
        }
    }

    fn make_events(&mut self, b: &Binary) {
        let mut events = vec![];
        let order = self.order.clone();
        for bk in order {
            if let Some(st) = self.ins.get(&bk) {
                let mut s = st.clone();
                self.block(b, bk, &mut s, Some(&mut events));
            }
        }
        for (i, e) in events.iter_mut().enumerate() { e.order = i }
        self.calls = HashMap::new();
        for (i, e) in events.iter().enumerate() { if e.kind == "call" { self.calls.insert(e.key, i); } }
        let mut used = BTreeSet::new();
        for e in &events {
            if e.kind == "call" {
                let k = self.decode(b, e.addr).map(|i| lift::flow(&i).0);
                if matches!(k, Some(Kind::ICall | Kind::IJump)) { used.extend(e.used.iter().cloned()) }
            }
        }
        for (bk, blk) in &self.blocks {
            if blk.end_kind == Kind::IJump { if let Some(o) = self.outs.get(bk) { used.extend(o.used.iter().cloned()) } }
        }
        self.shape_used = used;
        self.events = events;
    }

    // --- jump tables ---------------------------------------------------------------------------------------------------
    fn jump_tables(&mut self, b: &Binary) -> bool {
        let mut progress = false;
        let keys: Vec<u64> = self.blocks.keys().copied().collect();
        for k in keys {
            let blk = &self.blocks[&k];
            if blk.end_kind != Kind::IJump || !blk.succs.is_empty() || !self.ins.contains_key(&blk.start) { continue }
            let insns = blk.insns.clone();
            let insn = insns.last().unwrap().clone();
            let mut s = self.ins[&k].clone();
            for i in &insns[..insns.len() - 1] {
                let (kind, t) = lift::flow(i);
                s.addr = i.address;
                if kind == Kind::Next { lift::step(b, i, &mut s); }
                else if kind == Kind::Call || kind == Kind::ICall {
                    let at = if kind == Kind::Call { c64(t.unwrap() as i128) } else { lift::target(b, i, &mut s) };
                    let name = call_name(b, &at);
                    s.after_call(b, i.address, name.as_deref(), Some(&at));
                }
            }
            let at = lift::target(b, &insn, &mut s);
            let guards = self.guard_conditions(b, k);
            if let Some(found) = self.table(b, &at, &guards) { self.cases.insert(insn.address, found); progress = true; }
        }
        progress
    }

    /// flow.py: _table. Its index must be read through a table in a `__text` or `__const` section: an ELF file has
    /// none, so this answers None as the original does for one (the search below that is not needed).
    fn table(&self, b: &Binary, at: &E, _guards: &[E]) -> Option<(E, BTreeMap<u64, Vec<i128>>)> {
        for x in walk(at).iter().filter(|x| x.is("load")) {
            if walk(x.arg(0)).iter().any(|y| y.is_const() && matches!(b.section_at(y.value() as u64), Some("__text" | "__const"))) {
                return None;     // Mach-O only: not ported
            }
        }
        None
    }

    // --- questions -------------------------------------------------------------------------------------------------------
    pub fn reach(&self, skip_edge: Option<(u64, u64)>, skip_block: Option<u64>) -> BTreeSet<u64> {
        if skip_block == Some(self.start) { return BTreeSet::new() }
        let mut seen: BTreeSet<u64> = [self.start].into();
        let mut todo = vec![self.start];
        while let Some(bk) = todo.pop() {
            for t in &self.blocks[&bk].succs {
                if seen.contains(t) || Some(*t) == skip_block || Some((bk, *t)) == skip_edge { continue }
                seen.insert(*t);
                todo.push(*t);
            }
        }
        seen
    }

    /// What must hold for control to go from block b to block t.
    pub fn edge_condition(&self, b: &Binary, bk: u64, t: u64) -> Option<E> {
        let blk = &self.blocks[&bk];
        let distinct: BTreeSet<u64> = blk.succs.iter().copied().collect();
        if blk.end_kind == Kind::Branch && distinct.len() == 2 {
            let cnd = self.condition(b, bk);
            return Some(if t == blk.succs[0] { cnd } else { not1_(cnd) });
        }
        let last = blk.insns.last().unwrap().address;
        if blk.end_kind == Kind::IJump {
            if let Some((index, targets)) = self.cases.get(&last) {
                let mut total: Option<E> = None;
                for k in targets.get(&t).cloned().unwrap_or_default() {
                    let kk = c(k, index.w());
                    let one = m2("eq", 1, index.clone(), kk);
                    total = Some(match total { None => one, Some(x) => m2("or", 1, x, one) });
                }
                return total;
            }
        }
        None
    }

    fn condition(&self, b: &Binary, bk: u64) -> E {
        let mut s = self.ins[&bk].clone();
        let insns = &self.blocks[&bk].insns;
        for i in &insns[..insns.len() - 1] {
            let (k, t) = lift::flow(i);
            s.addr = i.address;
            if k == Kind::Next { lift::step(b, i, &mut s); }
            else if k == Kind::Call || k == Kind::ICall {
                let at = if k == Kind::Call { c64(t.unwrap() as i128) } else { lift::target(b, i, &mut s) };
                let name = call_name(b, &at);
                s.after_call(b, i.address, name.as_deref(), Some(&at));
            }
        }
        lift::branch_condition(insns.last().unwrap(), &s)
    }

    pub fn guard_edges(&self, block: u64) -> Vec<(u64, u64)> {
        let mut out = vec![];
        for bk in &self.order {
            let succs = &self.blocks[bk].succs;
            let distinct: BTreeSet<u64> = succs.iter().copied().collect();
            if distinct.len() < 2 { continue }
            let mut seen = vec![];
            for t in succs {
                if seen.contains(t) { continue }
                seen.push(*t);
                if !self.reach(Some((*bk, *t)), None).contains(&block) { out.push((*bk, *t)) }
            }
        }
        out
    }

    pub fn guard_conditions(&self, b: &Binary, block: u64) -> Vec<E> {
        let mut out = vec![];
        for (bk, t) in self.guard_edges(block) { if let Some(c) = self.edge_condition(b, bk, t) { out.push(c) } }
        out
    }

    // --- text ---------------------------------------------------------------------------------------------------------------
    pub fn phi_options(&self, e: &E) -> Option<Vec<E>> {
        let bk = e.args()[0].int()? as u64;
        let loc = Loc::from_arg(&e.args()[1])?;
        let mut out: Vec<E> = vec![];
        for v in self.inputs(bk, &loc)? { if v != *e && !out.contains(&v) { out.push(v) } }
        Some(out)
    }
}

fn not1_(c: E) -> E { m1("not", 1, c) }

fn same(a: &State, b: &State) -> bool {
    a.mem == b.mem && a.local == b.local && a.regs == b.regs && a.stack == b.stack && a.regions == b.regions && a.flags == b.flags
        && a.escaped == b.escaped && a.heap == b.heap && a.doubts == b.doubts && a.fresh == b.fresh && a.rewritten == b.rewritten
        && a.used == b.used && a.returned == b.returned
}

/// The text of a call (flow.py: describe_call).
pub fn describe_call(b: &Binary, e: &Event) -> String {
    let Some(name) = &e.name else {
        return match e.vcall() { Some((_, slot)) => format!("method at slot {slot:#x}"), None => "call through a pointer".into() };
    };
    if let Some(t) = &e.text { return format!("{}[{}]", short(name), t) }
    let words: Vec<String> = e.args.iter().take(6).filter(|a| a.is_const()).filter_map(|a| b.string_at(a.value() as u64)).map(|w| format!("\"{w}\"")).collect();
    format!("{}({})", short(name), words.join(", "))
}
