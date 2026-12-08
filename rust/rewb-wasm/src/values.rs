//! `binqlib/values.py`: expressions — where a value came from, as a small shared tree.
//!
//! Equal expressions are the same node: every node is made through one pool (`raw`), and a node's `uid` is the
//! order it was first made in. That order is part of the text: a commutative operation puts its operands in uid
//! order ("constants last, otherwise a fixed order"), so `a + b` or `b + a` depends on which of the two was made
//! first, in this analysis or an earlier one. The pool lives as long as the module, as the original's lives as long
//! as its process; the simplifications below are the original's, line for line, so that the same nodes are made in
//! the same order.
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::rc::Rc;

pub struct Node {
    pub op: &'static str,
    pub w: u32,
    pub args: Vec<Arg>,
    pub uid: u32,
    /// a constant's value (masked to `w` bits)
    pub val: u128,
}

/// One expression. Two are equal when they are the same node (Python's `is`).
#[derive(Clone)]
pub struct E(pub Rc<Node>);

impl PartialEq for E { fn eq(&self, o: &E) -> bool { self.0.uid == o.0.uid } }
impl Eq for E {}
impl Hash for E { fn hash<H: Hasher>(&self, h: &mut H) { self.0.uid.hash(h) } }
impl PartialOrd for E { fn partial_cmp(&self, o: &E) -> Option<std::cmp::Ordering> { Some(self.cmp(o)) } }
impl Ord for E { fn cmp(&self, o: &E) -> std::cmp::Ordering { self.0.uid.cmp(&o.0.uid) } }
impl std::fmt::Debug for E { fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { write!(f, "{}", text(self, None, 0)) } }

/// An argument of a node: another node, or a plain value (an address, an offset, a name, a place).
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub enum Arg { E(E), I(i128), S(Rc<str>), N, T(Vec<Arg>) }

impl Arg {
    pub fn s(t: &str) -> Arg { Arg::S(Rc::from(t)) }
    pub fn e(&self) -> &E { match self { Arg::E(e) => e, _ => panic!("not an expression: {self:?}") } }
    pub fn int(&self) -> Option<i128> { if let Arg::I(i) = self { Some(*i) } else { None } }
    pub fn str(&self) -> Option<&str> { if let Arg::S(s) = self { Some(s) } else { None } }
    /// Python's str() of the value
    pub fn py_str(&self) -> String {
        match self {
            Arg::E(e) => text(e, None, 0),
            Arg::I(i) => i.to_string(),
            Arg::S(s) => s.to_string(),
            Arg::N => "None".into(),
            Arg::T(_) => self.py_repr(),
        }
    }
    pub fn py_repr(&self) -> String {
        match self {
            Arg::S(s) => format!("'{s}'"),
            Arg::T(v) => if v.len() == 1 { format!("({},)", v[0].py_repr()) } else { format!("({})", v.iter().map(|a| a.py_repr()).collect::<Vec<_>>().join(", ")) },
            _ => self.py_str(),
        }
    }
}

impl E {
    pub fn op(&self) -> &'static str { self.0.op }
    pub fn w(&self) -> u32 { self.0.w }
    pub fn uid(&self) -> u32 { self.0.uid }
    pub fn is_const(&self) -> bool { self.0.op == "const" }
    pub fn value(&self) -> u128 { self.0.val }
    pub fn arg(&self, i: usize) -> &E { self.0.args[i].e() }
    pub fn args(&self) -> &[Arg] { &self.0.args }
    pub fn is(&self, op: &str) -> bool { self.0.op == op }
}

pub const COMMUTATIVE: &[&str] = &["add", "mul", "and", "or", "xor", "eq", "mulhu", "mulhs"];
pub const LEAVES: &[&str] = &["const", "reg", "load", "result", "out", "phi", "unknown", "stack0", "import", "input", "mem", "fn"];
pub const SIZE_OPS: &[&str] = &["zext", "sext", "trunc"];

type Key = (&'static str, u32, Vec<Arg>, u128);

struct Pool { map: HashMap<Key, E>, sp0: Option<E>, t: Option<E>, f: Option<E>, p: Option<E> }

thread_local! {
    static POOL: RefCell<Pool> = RefCell::new(Pool { map: HashMap::new(), sp0: None, t: None, f: None, p: None });
}

/// `_raw`: the one node for (op, w, args).
pub fn raw(op: &'static str, w: u32, args: Vec<Arg>, val: u128) -> E { init(); raw0(op, w, args, val) }

fn raw0(op: &'static str, w: u32, args: Vec<Arg>, val: u128) -> E {
    POOL.with(|p| {
        let mut p = p.borrow_mut();
        let key = (op, w, args, val);
        if let Some(e) = p.map.get(&key) { return e.clone() }
        let uid = p.map.len() as u32;
        let e = E(Rc::new(Node { op, w, args: key.2.clone(), uid, val }));
        p.map.insert(key, e.clone());
        e
    })
}

/// The pool as the original's process starts: SP0, TRUE and FALSE made when values.py is imported.
fn init() {
    let empty = POOL.with(|p| p.borrow().sp0.is_none());
    if empty {
        let sp0 = raw0("reg", 64, vec![Arg::s("sp")], 0);
        let t = raw0("const", 1, vec![], 1);
        let f = raw0("const", 1, vec![], 0);
        POOL.with(|p| { let mut p = p.borrow_mut(); p.sp0 = Some(sp0); p.t = Some(t); p.f = Some(f); });
    }
}

/// Start over with an empty pool (a test that replays one fresh process of the original).
pub fn reset() {
    POOL.with(|p| { let mut p = p.borrow_mut(); p.map.clear(); p.sp0 = None; p.t = None; p.f = None; p.p = None; });
    init();
}

/// How many nodes there are.
pub fn pool_size() -> usize { POOL.with(|p| p.borrow().map.len()) }

pub fn sp0() -> E { init(); POOL.with(|p| p.borrow().sp0.clone().unwrap()) }
pub fn t_() -> E { init(); POOL.with(|p| p.borrow().t.clone().unwrap()) }
pub fn f_() -> E { init(); POOL.with(|p| p.borrow().f.clone().unwrap()) }

/// callee.py: P, the pointer being followed — made when callee.py is first imported (the first call checked).
pub fn p_() -> E {
    init();
    if let Some(p) = POOL.with(|p| p.borrow().p.clone()) { return p }
    let p = raw0("reg", 64, vec![Arg::s("*p")], 0);
    POOL.with(|x| x.borrow_mut().p = Some(p.clone()));
    p
}

pub fn mask(w: u32) -> u128 { if w >= 128 { u128::MAX } else { (1u128 << w) - 1 } }

/// const(value, w) for an unsigned value
pub fn cu(v: u128, w: u32) -> E { raw("const", w, vec![], v & mask(w)) }
/// const(value, w) for a signed one
pub fn c(v: i128, w: u32) -> E { cu(v as u128, w) }
pub fn c64(v: i128) -> E { c(v, 64) }

pub fn signed(v: u128, w: u32) -> i128 {
    if w == 0 { return 0 }
    if w >= 128 { return v as i128 }
    if (v >> (w - 1)) & 1 == 1 { v as i128 - (1i128 << w) } else { v as i128 }
}

pub fn leaf(op: &'static str, w: u32, args: Vec<Arg>) -> E { init(); raw(op, w, args, 0) }

fn bit_length(v: u128) -> u32 { 128 - v.leading_zeros() }

fn mul_high(x: u128, y: u128, w: u32) -> u128 {
    // (x * y) >> w, exactly
    let (xh, xl) = (x >> 64, x & u64::MAX as u128);
    let (yh, yl) = (y >> 64, y & u64::MAX as u128);
    let ll = xl * yl;
    let lh = xl * yh;
    let hl = xh * yl;
    let hh = xh * yh;
    let mid = (ll >> 64) + (lh & u64::MAX as u128) + (hl & u64::MAX as u128);
    let lo = (ll & u64::MAX as u128) | (mid << 64);
    let hi = hh + (lh >> 64) + (hl >> 64) + (mid >> 64);
    if w == 0 { lo } else if w >= 128 { hi >> (w - 128) } else { (lo >> w) | (hi << (128 - w)) }
}

/// Compute one operation on plain numbers.
fn fold(op: &str, w: u32, a: &E, b: Option<&E>) -> Option<E> {
    let (x, aw) = (a.value(), a.w());
    let y = b.map(|b| b.value()).unwrap_or(0);
    let r: u128 = match op {
        "add" => x.wrapping_add(y),
        "sub" => x.wrapping_sub(y),
        "mul" => x.wrapping_mul(y),
        "mulhu" => mul_high(x, y, w),
        "mulhs" => {
            let p = signed(x, aw).wrapping_mul(signed(y, aw));
            (if w >= 128 { if p < 0 { -1 } else { 0 } } else { p >> w }) as u128
        }
        "and" => x & y,
        "or" => x | y,
        "xor" => x ^ y,
        "not" => !x,
        "neg" => x.wrapping_neg(),
        "shl" => if y < w as u128 { x << y } else { 0 },
        "lshr" => if y < w as u128 { x >> y } else { 0 },
        "ashr" => (signed(x, aw) >> (y.min(w as u128 - 1) as u32)) as u128,
        "udiv" => if y != 0 { x / y } else { 0 },
        "sdiv" => {
            let (p, q) = (signed(x, aw), signed(y, aw));
            (if q == 0 { 0 } else { (p.unsigned_abs() / q.unsigned_abs()) as i128 * if (p < 0) == (q < 0) { 1 } else { -1 } }) as u128
        }
        "eq" => (x == y) as u128,
        "ult" => (x < y) as u128,
        "slt" => (signed(x, aw) < signed(y, aw)) as u128,
        "zext" => x,
        "sext" => signed(x, aw) as u128,
        "trunc" => x,
        "i2d" => (signed(x, 64) as f64).to_bits() as u128,
        "d2i" => {
            let n = f64::from_bits(x as u64);
            if !(-(2f64.powi(63)) <= n && n < 2f64.powi(63)) { return None }
            (n as i128) as u128
        }
        _ => return None,
    };
    Some(cu(r, w))
}

/// Split base + constant.
pub fn offset(e: &E) -> (E, u128) {
    if e.is("add") && e.arg(1).is_const() { return (e.arg(0).clone(), e.arg(1).value()) }
    (e.clone(), 0)
}

/// `make` with any arguments: a leaf keeps them as they are.
pub fn make_args(op: &'static str, w: u32, args: Vec<Arg>) -> E {
    if LEAVES.contains(&op) { return leaf(op, w, args) }
    let es: Vec<E> = args.iter().map(|a| a.e().clone()).collect();
    make(op, w, &es)
}

pub fn m1(op: &'static str, w: u32, a: E) -> E { make(op, w, &[a]) }
pub fn m2(op: &'static str, w: u32, a: E, b: E) -> E { make(op, w, &[a, b]) }

/// Build an expression, simplifying where that is always correct.
pub fn make(op: &'static str, w: u32, args: &[E]) -> E {
    init();
    if LEAVES.contains(&op) { return raw(op, w, args.iter().map(|a| Arg::E(a.clone())).collect(), 0) }
    if op == "ite" {
        let (cnd, a, b) = (&args[0], &args[1], &args[2]);
        if cnd.is_const() { return if cnd.value() != 0 { a.clone() } else { b.clone() } }
        return if a == b { a.clone() } else { raw("ite", w, vec![Arg::E(cnd.clone()), Arg::E(a.clone()), Arg::E(b.clone())], 0) };
    }
    let mut a = args[0].clone();
    let mut b = args.get(1).cloned();
    if a.is_const() && b.as_ref().map_or(true, |b| b.is_const()) {
        if let Some(f) = fold(op, w, &a, b.as_ref()) { return f }
    }
    if COMMUTATIVE.contains(&op) {
        let bb = b.clone().unwrap();
        if a.is_const() || (!bb.is_const() && a.uid() > bb.uid()) { b = Some(a); a = bb; }
    }
    match op {
        "zext" => {
            if a.w() == w { return a }
            if a.is("zext") { return m1("zext", w, a.arg(0).clone()) }
        }
        "sext" => {
            if a.w() == w { return a }
            if a.is("sext") { return m1("sext", w, a.arg(0).clone()) }
            if a.is("zext") { return m1("zext", w, a.arg(0).clone()) }
        }
        "trunc" => {
            if a.w() == w { return a }
            if a.is("trunc") { return m1("trunc", w, a.arg(0).clone()) }
            if a.is("zext") || a.is("sext") {
                let inner = a.arg(0).clone();
                if inner.w() == w { return inner }
                if inner.w() > w { return m1("trunc", w, inner) }
                return m1(a.op(), w, inner);
            }
            if ["and", "or", "xor", "add", "sub", "mul"].contains(&a.op()) {
                let x = m1("trunc", w, a.arg(0).clone());
                let y = m1("trunc", w, a.arg(1).clone());
                return m2(a.op(), w, x, y);
            }
            if a.is("not") || a.is("neg") { let x = m1("trunc", w, a.arg(0).clone()); return m1(a.op(), w, x) }
            if a.is("shl") && a.arg(1).is_const() {
                let x = m1("trunc", w, a.arg(0).clone());
                let n = cu(a.arg(1).value().min(w as u128), w);
                return m2("shl", w, x, n);
            }
            if a.is("ite") {
                let x = m1("trunc", w, a.arg(1).clone());
                let y = m1("trunc", w, a.arg(2).clone());
                return make("ite", w, &[a.arg(0).clone(), x, y]);
            }
            if a.is("lshr") && a.arg(1).is_const() && a.arg(0).is("or") {
                let (x, y) = (a.arg(0).arg(0).clone(), a.arg(0).arg(1).clone());
                let l = m2("lshr", a.w(), x, a.arg(1).clone());
                let l = m1("trunc", w, l);
                let r = m2("lshr", a.w(), y, a.arg(1).clone());
                let r = m1("trunc", w, r);
                return m2("or", w, l, r);
            }
            if a.is("lshr") && a.arg(1).is_const() && a.arg(0).is("and") && a.arg(0).arg(1).is_const() {
                let sh = a.arg(1).value();
                let keep = if sh >= 128 { 0 } else { (a.arg(0).arg(1).value() >> sh) & mask(w) };
                if keep == mask(w) {
                    let l = m2("lshr", a.w(), a.arg(0).arg(0).clone(), a.arg(1).clone());
                    return m1("trunc", w, l);
                }
                if keep == 0 { return cu(0, w) }
            }
        }
        "add" => {
            let b = b.clone().unwrap();
            if b.is_const() {
                let (base, off) = offset(&a);
                let total = off.wrapping_add(b.value()) & mask(w);
                if total == 0 { return base }
                let k = cu(total, w);
                return raw("add", w, vec![Arg::E(base), Arg::E(k)], 0);
            }
            if a.is("add") && a.arg(1).is_const() { let x = m2("add", w, a.arg(0).clone(), b); return m2("add", w, x, a.arg(1).clone()) }
            if b.is("add") && b.arg(1).is_const() { let x = m2("add", w, a, b.arg(0).clone()); return m2("add", w, x, b.arg(1).clone()) }
            if b.is("neg") { return m2("sub", w, a, b.arg(0).clone()) }
        }
        "sub" => {
            let b = b.clone().unwrap();
            if a == b { return cu(0, w) }
            if b.is_const() { let k = cu(b.value().wrapping_neg(), w); return m2("add", w, a, k) }
            if a.is_const() && a.value() == 0 { return m1("neg", w, b) }
            let ((x, i), (y, j)) = (offset(&a), offset(&b));
            if x == y { return cu(i.wrapping_sub(j), w) }
        }
        "mul" => {
            let bb = b.as_ref().unwrap();
            if bb.is_const() {
                if bb.value() == 0 { return cu(0, w) }
                if bb.value() == 1 { return a }
            }
        }
        "and" => {
            let bb = b.clone().unwrap();
            if a == bb { return a }
            if bb.is_const() {
                if bb.value() == 0 { return cu(0, w) }
                if bb.value() == mask(w) { return a }
                if a.is("and") && a.arg(1).is_const() { let k = cu(a.arg(1).value() & bb.value(), w); return m2("and", w, a.arg(0).clone(), k) }
                let low = bit_length(bb.value());
                if bb.value() == mask(low) && [1, 8, 16, 32].contains(&low) && low < w { let t = m1("trunc", low, a); return m1("zext", w, t) }
            }
        }
        "or" => {
            let bb = b.clone().unwrap();
            if a == bb { return a }
            if bb.is_const() && bb.value() == 0 { return a }
            if bb.is_const() && bb.value() == mask(w) { return bb }
        }
        "xor" => {
            let bb = b.clone().unwrap();
            if a == bb { return cu(0, w) }
            if bb.is_const() && bb.value() == 0 { return a }
            if w == 1 && bb.is_const() { return m1("not", 1, a) }
        }
        "shl" | "lshr" | "ashr" => {
            let bb = b.clone().unwrap();
            if bb.is_const() {
                let n = bb.value();
                if n == 0 { return a }
                if n >= w as u128 && op != "ashr" { return cu(0, w) }
                if op == "lshr" && a.is("zext") {
                    let inner = a.arg(0).clone();
                    if n >= inner.w() as u128 { return cu(0, w) }
                    let k = cu(n, inner.w());
                    let l = m2("lshr", inner.w(), inner, k);
                    return m1("zext", w, l);
                }
                if a.op() == op && a.arg(1).is_const() {
                    let total = a.arg(1).value().saturating_add(n);
                    if total >= w as u128 {
                        if op != "ashr" { return cu(0, w) }
                        let k = cu(w as u128 - 1, w);
                        return m2("ashr", w, a.arg(0).clone(), k);
                    }
                    let k = cu(total, w);
                    return m2(op, w, a.arg(0).clone(), k);
                }
                let rest = w as i128 - n as i128;
                if op == "lshr" && a.is("shl") && a.arg(1).is_const() && a.arg(1).value() == n && [8, 16, 32].contains(&rest) {
                    let t = m1("trunc", rest as u32, a.arg(0).clone());
                    return m1("zext", w, t);
                }
                if op == "ashr" && a.is("shl") && a.arg(1).is_const() && a.arg(1).value() == n && [8, 16, 32].contains(&rest) {
                    let t = m1("trunc", rest as u32, a.arg(0).clone());
                    return m1("sext", w, t);
                }
            }
        }
        "not" => { if a.is("not") { return a.arg(0).clone() } }
        "neg" => {
            if a.is("neg") { return a.arg(0).clone() }
            if a.is("sub") { return m2("sub", w, a.arg(1).clone(), a.arg(0).clone()) }
        }
        "eq" => {
            let bb = b.clone().unwrap();
            if a == bb { return t_() }
            if bb.is_const() {
                if a.is("zext") {
                    let inner = a.arg(0).clone();
                    if bb.value() > mask(inner.w()) { return f_() }
                    let k = cu(bb.value(), inner.w());
                    return m2("eq", 1, inner, k);
                }
                if a.is("add") && a.arg(1).is_const() {
                    let k = cu(bb.value().wrapping_sub(a.arg(1).value()), a.w());
                    return m2("eq", 1, a.arg(0).clone(), k);
                }
                if a.w() == 1 { return if bb.value() != 0 { a } else { m1("not", 1, a) } }
                if a.is("ite") && a.arg(1).is_const() && a.arg(2).is_const() {
                    let x = m2("eq", 1, a.arg(1).clone(), bb.clone());
                    let y = m2("eq", 1, a.arg(2).clone(), bb.clone());
                    return make("ite", 1, &[a.arg(0).clone(), x, y]);
                }
            }
            let ((x, i), (y, j)) = (offset(&a), offset(&bb));
            if x == y && i != j { return f_() }
        }
        "ult" => {
            let bb = b.clone().unwrap();
            if a == bb { return f_() }
            if bb.is_const() && bb.value() == 0 { return f_() }
            if a.is("zext") && bb.is_const() && bb.value() <= mask(a.arg(0).w()) {
                let k = cu(bb.value(), a.arg(0).w());
                return m2("ult", 1, a.arg(0).clone(), k);
            }
        }
        "slt" => { if Some(&a) == b.as_ref() { return f_() } }
        _ => {}
    }
    match b {
        Some(b) => {
            let mut v = vec![Arg::E(a), Arg::E(b)];
            v.extend(args[2..].iter().map(|x| Arg::E(x.clone())));
            raw(op, w, v, 0)
        }
        None => raw(op, w, vec![Arg::E(a)], 0),
    }
}

/// Bits low .. low+w of e.
pub fn extract(e: &E, low: u32, w: u32) -> E {
    let mut e = e.clone();
    if low != 0 { let k = cu(low as u128, e.w()); e = m2("lshr", e.w(), e.clone(), k) }
    m1("trunc", w, e)
}

pub fn resize(e: &E, w: u32, sign: bool) -> E {
    if e.w() == w { return e.clone() }
    if e.w() > w { return m1("trunc", w, e.clone()) }
    m1(if sign { "sext" } else { "zext" }, w, e.clone())
}

pub fn rs(e: &E, w: u32) -> E { resize(e, w, false) }

/// Drop size changes.
pub fn strip(e: &E) -> E {
    let mut e = e.clone();
    while SIZE_OPS.contains(&e.op()) { e = e.arg(0).clone() }
    e
}

/// Byte offset from the stack pointer at entry, or None.
pub fn stack_offset(e: &E) -> Option<i64> {
    let (base, off) = offset(e);
    if base == sp0() { Some(signed(off, 64) as i64) } else { None }
}

pub fn children(e: &E) -> Vec<E> { e.args().iter().filter_map(|a| if let Arg::E(x) = a { Some(x.clone()) } else { None }).collect() }

/// Every node below e (e first), in the original's order.
pub fn walk(e: &E) -> Vec<E> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    let mut todo = vec![e.clone()];
    while let Some(x) = todo.pop() {
        if !seen.insert(x.uid()) { continue }
        out.push(x.clone());
        todo.extend(children(&x));
    }
    out
}

/// Replace nodes bottom-up. fn(node) gives a replacement or None.
pub fn rewrite(e: &E, f: &mut dyn FnMut(&E) -> Option<E>, cache: &mut HashMap<E, E>) -> E {
    if let Some(r) = cache.get(e) { return r.clone() }
    let replaced = match f(e) {
        Some(r) => r,
        None => {
            if e.is_const() || children(e).is_empty() { e.clone() } else {
                let new: Vec<Arg> = e.args().iter().map(|a| match a { Arg::E(x) => Arg::E(rewrite(x, f, cache)), o => o.clone() }).collect();
                if new.iter().zip(e.args()).all(|(x, y)| x == y) { e.clone() } else { make_args(e.op(), e.w(), new) }
            }
        }
    };
    cache.insert(e.clone(), replaced.clone());
    replaced
}

/// What `text` asks of the analysis around an expression (flow.py: Flow).
pub trait Ctx {
    fn string_at(&self, address: u64) -> Option<String>;
    fn call_text(&self, key: &Arg, depth: u32) -> String;
    fn phi_options(&self, e: &E) -> Option<Vec<E>>;
}

fn symbol(op: &str) -> Option<&'static str> {
    Some(match op {
        "add" => "+", "sub" => "-", "mul" => "*", "and" => "&", "or" => "|", "xor" => "^", "shl" => "<<", "lshr" => ">>",
        "ashr" => ">>>", "udiv" => "/", "eq" => "==", "ult" => "<u", "slt" => "<",
        _ => return None,
    })
}

fn arg_text(a: &Arg, ctx: Option<&dyn Ctx>, depth: u32) -> String {
    match a { Arg::E(e) => text(e, ctx, depth), o => o.py_str() }
}

/// Readable form. ctx names calls and strings if given.
pub fn text(e: &E, ctx: Option<&dyn Ctx>, depth: u32) -> String {
    if depth > 14 { return "...".into() }
    let sub = |x: &E| text(x, ctx, depth + 1);
    let op = e.op();
    if op == "const" {
        if let Some(c) = ctx {
            if e.w() == 64 { if let Some(s) = c.string_at(e.value() as u64) { return format!("\"{s}\"") } }
        }
        let n = if e.w() > 1 { signed(e.value(), e.w()) } else { e.value() as i128 };
        return if -4096 < n && n < 4096 { n.to_string() } else { format!("0x{:x}", e.value()) };
    }
    if op == "reg" || op == "input" { return e.args()[0].py_str() }
    if op == "load" { return format!("load{}({})", e.w(), sub(e.arg(0))) }
    if op == "result" || op == "out" {
        let call = match ctx { Some(c) => c.call_text(&e.args()[0], depth + 1), None => format!("call@{}", e.args()[0].py_str()) };
        if op == "result" { return format!("result({call})") }
        let place = match &e.args()[1] { Arg::N => "?".to_string(), a => a.py_str() };
        let extra = match &e.args()[2] { Arg::I(0) | Arg::N => String::new(), a => format!(" at +{}", a.py_str()) };
        return format!("out({call}, {place}{extra})");
    }
    if op == "phi" {
        let options = ctx.and_then(|c| c.phi_options(e));
        return match options {
            Some(o) if !o.is_empty() && depth < 4 => {
                let mut set: Vec<String> = o.iter().map(|x| if x == e { "...".to_string() } else { sub(x) }).collect();
                set.sort();
                set.dedup();
                format!("one of({})", set.join(", "))
            }
            _ => "one of(...)".into(),
        };
    }
    if op == "import" { return format!("&{}", e.args()[0].py_str()) }
    if op == "unknown" { return format!("unknown({})", e.args()[0].py_str()) }
    if op == "stack0" { return format!("stack[{}]", e.args()[0].py_str()) }
    if SIZE_OPS.contains(&op) {
        if op == "trunc" { return format!("low{}({})", e.w(), sub(e.arg(0))) }
        if op == "sext" { return format!("signed({})", sub(e.arg(0))) }
        return sub(e.arg(0));
    }
    if op == "not" && e.w() == 1 {
        let inner = e.arg(0);
        if inner.is("eq") { return format!("{} != {}", sub(inner.arg(0)), sub(inner.arg(1))) }
        if inner.is("ult") || inner.is("slt") {
            let sign = if inner.is("ult") { ">=u" } else { ">=" };
            return format!("{} {} {}", sub(inner.arg(0)), sign, sub(inner.arg(1)));
        }
        return format!("!({})", sub(inner));
    }
    if let Some(sym) = symbol(op) {
        let (a, b) = (e.arg(0), e.arg(1));
        if op == "add" && b.is_const() && signed(b.value(), b.w()) < 0 {
            return format!("({} - {})", sub(a), -signed(b.value(), b.w()));
        }
        let body = format!("{} {} {}", sub(a), sym, sub(b));
        return if depth == 0 || ["eq", "ult", "slt"].contains(&op) { body } else { format!("({body})") };
    }
    let parts: Vec<String> = e.args().iter().map(|a| arg_text(a, ctx, depth + 1)).collect();
    format!("{}({})", op, parts.join(", "))
}
