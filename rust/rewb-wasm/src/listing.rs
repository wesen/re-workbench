//! The answers the bench asks for, one function or one file at a time, each with the evidence the original's op
//! adds: `ninqlib/listing.py` (asm, llil, mlil, hlil), `ninqlib/ops.py` (fn.callers, fn.callees, graph.edges),
//! `ninqlib/ops_ui.py` (fn.cfg, fn.context) and `binqlib/engine.py` (fn.info, Engine.flow, Engine.rely).
//!
//! An answer is JSON as the original's `Engine.json` prints it, plus what the op told the engine: the assumptions
//! (`uses`: `None` when the op does not call `g.uses`), warnings, and the texts of the unchecked calls it relies on.
use std::collections::BTreeSet;
use std::rc::Rc;

use crate::json::J;
use crate::o;

use crate::binary::Binary;
use crate::ctypes::{short, split_name};
use crate::flow::{analyze, describe_call, Event, Flow};
use crate::index;
use crate::lift::{self, Kind};
use crate::state::{Call, State};
use crate::values::*;
use crate::x86;

/// engine.py: CODE — what every answer from the analysis assumes.
pub const CODE: [&str; 10] = ["A1", "A2", "A3", "A4", "A5", "A6", "A11", "A12", "A13", "A14"];

#[derive(Default)]
pub struct Answer {
    pub value: J,
    /// the assumptions of `g.uses(binary, …)`, or None when the op did not call it
    pub uses: Option<Vec<&'static str>>,
    pub warnings: Vec<String>,
    pub unchecked: Vec<String>,
}

impl Answer {
    pub fn json(&self) -> J {
        o! {"value" => self.value.clone(), "uses" => self.uses.clone(), "warnings" => self.warnings.clone(), "unchecked" => self.unchecked.clone()}
    }

    fn uses(&mut self, assumptions: &[&'static str]) {
        let u = self.uses.get_or_insert_with(Vec::new);
        for a in assumptions { if !u.contains(a) { u.push(a) } }
    }

    /// engine.py: Engine.flow
    fn flow(&mut self, b: &Binary, address: u64) -> Result<Rc<Flow>, String> {
        self.uses(&CODE);
        let f = analyze(b, address)?;
        let name = short(&b.function_name(address));
        for w in &f.incomplete {
            let t = format!("{name}: {w}");
            if !self.warnings.contains(&t) { self.warnings.push(t) }
        }
        Ok(f)
    }

    /// engine.py: Engine.rely (not strict)
    fn rely(&mut self, used: &BTreeSet<Call>) {
        let mut calls: Vec<&Call> = used.iter().collect();
        calls.sort_by_key(|c| (c.at, c.arg));
        for c in calls {
            let t = call_text(c);
            if !self.unchecked.contains(&t) { self.unchecked.push(t) }
        }
    }
}

/// engine.py: call_text
pub fn call_text(c: &Call) -> String {
    let who = c.name.as_deref().map(short).unwrap_or_else(|| "an unnamed function".into());
    format!("the call to {who} at {:#x}, argument {} ({}: {})", c.at, c.arg, c.assumption, c.why)
}

fn hex(a: u64) -> String { format!("{a:#x}") }

/// The text of values in one function (flow.py: Flow as the `ctx` of values.text).
pub struct View<'a> { pub f: &'a Flow, pub b: &'a Binary }

impl Ctx for View<'_> {
    fn string_at(&self, address: u64) -> Option<String> { self.b.string_at(address) }
    fn call_text(&self, key: &Arg, _depth: u32) -> String {
        let Some(k) = key.int() else { return "a call".into() };
        match self.f.calls.get(&(k as u64)) { Some(i) => describe_call(self.b, &self.f.events[*i]), None => format!("call@{:#x}", k) }
    }
    fn phi_options(&self, e: &E) -> Option<Vec<E>> { self.f.phi_options(e) }
}

/// listing.py: Namer, without an annotation layer: value text, with `(sp - n)` written as `&var_<n in hex>`.
pub fn name(f: &Flow, b: &Binary, e: Option<&E>) -> String {
    let t = match e { Some(e) => text(e, Some(&View { f, b }), 0), None => "?".into() };
    vars(&t)
}

fn vars(t: &str) -> String {
    let mut out = String::new();
    let mut rest = t;
    while let Some(i) = rest.find("(sp - ") {
        let after = &rest[i + 6..];
        let digits = after.bytes().take_while(|c| c.is_ascii_digit()).count();
        if digits > 0 && after[digits..].starts_with(')') {
            out.push_str(&rest[..i]);
            let n: u128 = after[..digits].parse().unwrap_or(0);
            out.push_str(&format!("&var_{n:x}"));
            rest = &after[digits + 1..];
        } else {
            out.push_str(&rest[..i + 1]);
            rest = &rest[i + 1..];
        }
    }
    out.push_str(rest);
    out
}

// --- asm ------------------------------------------------------------------------------------------------------------

pub fn asm(b: &Binary, address: u64) -> Result<J, String> {
    let end = b.function_end(address);
    let code = b.read(address, end - address).ok_or_else(|| format!("Address {address:#x} is outside the file"))?;
    Ok(J::A(x86::sweep(&code, address).iter().map(|i| o! {
        "address" => hex(i.address), "bytes" => i.bytes.iter().map(|x| format!("{x:02x}")).collect::<String>(), "text" => i.text().trim(),
    }).collect()))
}

// --- llil -----------------------------------------------------------------------------------------------------------

pub fn llil(f: &Flow, b: &Binary) -> J {
    let mut rows = vec![];
    for bk in &f.order {
        let Some(st) = f.ins.get(bk) else { continue };
        let mut s: State = st.clone();
        for insn in &f.blocks[bk].insns {
            s.addr = insn.address;
            s.last = BTreeSet::new();
            let before = s.regs.clone();
            let (kind, target) = lift::flow(insn);
            let mut effects: Vec<String> = vec![];
            match kind {
                Kind::Next => {
                    let stores = lift::step(b, insn, &mut s);
                    for (r, v) in &s.regs {
                        if before.get(r) != Some(v) { effects.push(format!("{r} = {}", name(f, b, Some(v)))) }
                    }
                    for (p, v, w) in &stores { effects.push(format!("[{}].{w} = {}", name(f, b, Some(p)), name(f, b, Some(v)))) }
                }
                Kind::Call | Kind::ICall => {
                    let at = if kind == Kind::Call { c64(target.unwrap() as i128) } else { lift::target(b, insn, &mut s) };
                    let callee = if at.is_const() { b.code_name(at.value() as u64) } else { None };
                    let shown = match &callee { Some(c) if !c.is_empty() => short(c), _ => name(f, b, Some(&at)) };
                    effects.push(format!("call {shown}"));
                    f.replay_call(b, insn, &at, &mut s);
                }
                Kind::Branch => {
                    let c = lift::branch_condition(insn, &s);
                    effects.push(format!("if ({}) goto {}", name(f, b, Some(&c)), target.map(hex).unwrap_or_else(|| "?".into())));
                }
                Kind::Ret => { let v = s.get("rax", 64); effects.push(format!("return {}", name(f, b, Some(&v)))) }
                Kind::Jump => effects.push(match target { Some(t) => format!("goto {}", hex(t)), None => "goto ?".into() }),
                _ => {}
            }
            rows.push(o! {"address" => hex(insn.address), "insn" => insn.text().trim(), "effects" => effects});
        }
    }
    J::A(rows)
}

// --- mlil and hlil ----------------------------------------------------------------------------------------------------

/// listing.py: ARITY, with ops_ui.py's additions.
fn known_arity(name: &str) -> Option<usize> {
    Some(match name {
        "CFDictionaryGetValue" => 2, "CFDictionarySetValue" => 3, "CFDictionaryCreateMutable" => 4, "CFStringCreateWithCString" => 3,
        "CFNumberCreate" => 3, "CFNumberGetValue" => 3, "CFRelease" => 1, "CFRetain" => 1, "CFGetTypeID" => 1, "CFEqual" => 2,
        "dlopen" => 2, "dlsym" => 2, "dlclose" => 1, "malloc" => 1, "free" => 1, "calloc" => 2, "memcpy" => 3, "memset" => 3,
        "strcmp" => 2, "strncmp" => 3, "strlen" => 1, "printf" => 1, "fprintf" => 2, "puts" => 1, "atoi" => 1, "strtol" => 3,
        "fopen" => 2, "fclose" => 1, "fwrite" => 4, "fread" => 4, "fgets" => 3, "sscanf" => 2, "snprintf" => 3, "sprintf" => 2, "write" => 3, "read" => 3,
        "setlocale" => 2, "bindtextdomain" => 2, "textdomain" => 1, "getopt_long" => 5, "getopt" => 3, "strrchr" => 2, "strchr" => 2,
        "strcpy" => 2, "strncpy" => 3, "strcat" => 2, "fputs" => 2, "fputc" => 2, "putchar" => 1, "getchar" => 0, "getenv" => 1, "exit" => 1,
        "abort" => 0, "__errno_location" => 0, "error" => 3, "fflush" => 1, "isatty" => 1, "ioctl" => 3, "open" => 2, "close" => 1,
        "mmap" => 6, "munmap" => 2, "stat" => 2, "fstat" => 2, "lstat" => 2, "opendir" => 1, "readdir" => 1, "closedir" => 1, "qsort" => 4,
        "realloc" => 2, "strdup" => 1, "strtoul" => 3, "strtoll" => 3, "atexit" => 1, "signal" => 2, "sigaction" => 3, "time" => 1,
        "localtime" => 1, "strftime" => 4, "gettext" => 1, "dcgettext" => 3, "__printf_chk" => 2, "__fprintf_chk" => 3, "__sprintf_chk" => 4,
        "__snprintf_chk" => 5, "__memcpy_chk" => 4, "__stack_chk_fail" => 0, "memcmp" => 3, "memmove" => 3, "memchr" => 3,
        "tolower" => 1, "toupper" => 1, "fseek" => 3, "ftell" => 1, "rewind" => 1, "feof" => 1, "ferror" => 1,
        "dlerror" => 0, "crc16" => 2,
        _ => return None,
    })
}

/// `re.findall(r'\barg(\d)\b', t)`
fn arg_numbers(t: &str) -> Vec<usize> {
    let word = |c: char| c.is_alphanumeric() || c == '_';
    let chars: Vec<char> = t.chars().collect();
    let mut out = vec![];
    for i in 0..chars.len() {
        if i + 4 > chars.len() || chars[i] != 'a' || chars[i + 1] != 'r' || chars[i + 2] != 'g' { continue }
        if i > 0 && word(chars[i - 1]) { continue }
        let d = chars[i + 3];
        if !d.is_ascii_digit() { continue }
        if i + 4 < chars.len() && word(chars[i + 4]) { continue }
        out.push(d as usize - '0' as usize);
    }
    out
}

/// listing.py: arity — the arguments a call passes, if known: from ARITY, or from the inputs the called function
/// reads (in this file).
pub fn arity(f: &Flow, b: &Binary, e: &Event) -> Option<usize> {
    if let Some(n) = &e.name { if let Some(k) = known_arity(&split_name(n).0) { return Some(k) } }
    let address = match &e.target { Some(t) if t.is_const() => t.value() as u64, _ => return None };
    if !b.function_names.contains_key(&address) { return None }
    if let Some(v) = b.notes.arity.borrow().get(&address) { return *v }
    let _ = f;
    let found = (|| {
        let callee = analyze(b, address).ok()?;
        b.notes.arity.borrow_mut().insert(address, None);          // while working it out (recursion)
        let view = View { f: &callee, b };
        let mut seen: Vec<usize> = vec![];
        for ev in &callee.events {
            let mut values: Vec<E> = [ev.value.clone(), ev.ptr.clone()].into_iter().flatten().collect();
            if ev.kind == "call" {
                let k = arity(&callee, b, ev);
                for (i, a) in ev.args.iter().take(k.unwrap_or(8)).enumerate() {
                    if text(a, Some(&view), 0) != format!("arg{i}") { values.push(a.clone()) }
                }
            }
            for v in &values { seen.extend(arg_numbers(&text(v, Some(&view), 0))) }
        }
        Some(seen.iter().max().map(|m| m + 1).unwrap_or(0))
    })();
    b.notes.arity.borrow_mut().insert(address, found);
    found
}

fn call_args(f: &Flow, b: &Binary, args: &[E], count: Option<usize>) -> Vec<String> {
    let mut texts: Vec<String> = args.iter().map(|a| name(f, b, Some(a))).collect();
    if let Some(n) = count { texts.truncate(n); return texts }
    while let Some(last) = texts.last() {
        if last.starts_with("unknown(") || *last == format!("arg{}", texts.len() - 1) { texts.pop(); } else { break }
    }
    texts
}

pub fn event_text(f: &Flow, b: &Binary, e: &Event) -> String {
    match e.kind {
        "call" => {
            let callee = match &e.name { Some(n) if !n.is_empty() => short(n), _ => format!("(*{})", name(f, b, e.target.as_ref())) };
            let args: Vec<E> = e.args.iter().take(8).cloned().collect();
            let count = arity(f, b, e);
            let args = call_args(f, b, &args, count).join(", ");
            format!("{callee}({args})") + if e.tail { " [tail]" } else { "" }
        }
        "store" => format!("*(int{}_t *)({}) = {}", e.w, name(f, b, e.ptr.as_ref()), name(f, b, e.value.as_ref())),
        "branch" => format!("branch on {}", name(f, b, e.value.as_ref())),
        "ret" => format!("return {}", name(f, b, e.value.as_ref())),
        "string" => format!("uses \"{}\"", e.text.as_deref().unwrap_or("")),
        k => k.to_string(),
    }
}

pub fn mlil(f: &Flow, b: &Binary) -> J {
    J::A(f.events.iter().filter(|e| e.kind != "string")
        .map(|e| o! {"address" => hex(e.addr), "kind" => e.kind, "text" => event_text(f, b, e)}).collect())
}

fn next_block(blocks: &[u64], bk: u64) -> Option<u64> {
    let i = blocks.iter().position(|x| *x == bk)?;
    blocks.get(i + 1).copied()
}

pub fn hlil(f: &Flow, b: &Binary) -> Result<J, String> {
    let blocks: Vec<u64> = f.blocks.keys().copied().filter(|k| f.ins.contains_key(k)).collect();
    let mut targeted = BTreeSet::new();
    for &bk in &blocks {
        for &t in &f.blocks[&bk].succs {
            if Some(t) != next_block(&blocks, bk) || f.blocks[&t].preds.len() > 1 { targeted.insert(t); }
        }
    }
    let line = |a: u64, t: String| o! {"address" => hex(a), "text" => t};
    let mut lines = vec![line(f.start, b.function_names.get(&f.start).cloned().unwrap_or_else(|| f.name.clone())), line(f.start, "{".into())];
    for &bk in &blocks {
        if targeted.contains(&bk) && bk != f.start { lines.push(line(bk, format!("L_{bk:x}:"))) }
        for e in f.events.iter().filter(|e| e.block == bk && e.kind != "string") {
            if e.kind == "branch" { continue }
            lines.push(line(e.addr, format!("    {};", event_text(f, b, e))));
        }
        let blk = &f.blocks[&bk];
        let last = blk.insns.last().unwrap().address;
        let nxt = next_block(&blocks, bk);
        if blk.succs.len() == 2 {
            let taken: Vec<u64> = blk.succs.iter().copied().filter(|t| Some(*t) != nxt).collect();
            let t = taken.first().copied().unwrap_or(blk.succs[0]);
            let cond = f.edge_condition(b, bk, t);
            let c = match &cond { Some(c) => name(f, b, Some(c)), None => "?".into() };
            lines.push(line(last, format!("    if ({c}) goto L_{t:x};")));
            let Some(other) = blk.succs.iter().copied().find(|s| *s != t) else { return Err("IndexError: list index out of range".into()) };
            if Some(other) != nxt { lines.push(line(last, format!("    goto L_{other:x};"))) }
        } else if blk.succs.len() == 1 && Some(blk.succs[0]) != nxt {
            lines.push(line(last, format!("    goto L_{:x};", blk.succs[0])));
        }
    }
    lines.push(line(f.end, "}".into()));
    Ok(J::A(lines))
}

// --- the ops ----------------------------------------------------------------------------------------------------------

/// engine.py: fn.info
pub fn info(b: &Binary, address: u64) -> Result<Answer, String> {
    let mut a = Answer::default();
    let f = a.flow(b, address)?;
    a.value = o! {"name" => b.function_name(address), "address" => hex(address), "size" => f.end - f.start, "blocks" => f.blocks.len(),
                  "complete" => f.incomplete.is_empty()};
    a.rely(&f.shape_used);
    Ok(a)
}

/// ops.py: fn.il (listing_of), without Binary Ninja. The level was checked by the caller.
pub fn il(b: &Binary, address: u64, level: &str) -> Result<Answer, String> {
    let mut a = Answer::default();
    if level == "asm" { a.value = asm(b, address)?; return Ok(a) }
    let f = a.flow(b, address)?;
    a.value = match level { "llil" => llil(&f, b), "mlil" => mlil(&f, b), "hlil" => hlil(&f, b)?, _ => return Err(format!("No IL level '{level}'")) };
    Ok(a)
}

fn chars(t: &str, n: usize) -> String { t.chars().take(n).collect() }

/// ops_ui.py: fn.cfg
pub fn cfg(b: &Binary, address: u64) -> Result<Answer, String> {
    let mut a = Answer::default();
    let f = a.flow(b, address)?;
    let blocks: Vec<u64> = f.blocks.keys().copied().filter(|k| f.ins.contains_key(k)).collect();
    let (mut nodes, mut edges) = (vec![], vec![]);
    for &bk in &blocks {
        let lines: Vec<String> = f.events.iter().filter(|e| e.block == bk && e.kind != "string" && e.kind != "branch")
            .map(|e| event_text(&f, b, e)).collect();
        let insns = &f.blocks[&bk].insns;
        let asm: Vec<String> = insns.iter().map(|i| i.text().trim().to_string()).collect();
        let label = if bk == address { b.function_names.get(&bk).cloned() } else { None };
        let end = insns.last().map(|i| hex(i.address + i.size)).unwrap_or_else(|| hex(bk));
        let label = format!("{bk:#x}") + &match label { Some(l) if !l.is_empty() => format!("  {l}"), _ => String::new() };
        nodes.push(o! {"id" => hex(bk), "end" => end, "label" => label, "lines" => lines.into_iter().take(6).collect::<Vec<_>>(),
                       "asm" => asm.into_iter().take(12).collect::<Vec<_>>(), "insns" => insns.len()});
        let succs = &f.blocks[&bk].succs;
        for &t in succs {
            if !f.ins.contains_key(&t) { continue }
            let mut label = String::new();
            if succs.len() == 2 {
                if let Some(c) = f.edge_condition(b, bk, t) { label = name(&f, b, Some(&c)) }
            }
            edges.push(o! {"from" => hex(bk), "to" => hex(t), "label" => chars(&label, 48)});
        }
    }
    a.value = o! {"function" => b.function_names.get(&address).cloned().unwrap_or_else(|| b.function_name(address)),
                  "nodes" => nodes, "edges" => edges, "complete" => true};
    Ok(a)
}

/// ops_ui.py: fn.context (no g.uses: the original's op does not call it)
pub fn context(b: &Binary, address: u64) -> Answer {
    let idx = index::build(b);
    let defined: BTreeSet<&String> = b.function_names.values().collect();
    let mut calls: BTreeSet<String> = BTreeSet::new();
    for s in idx.callees(address) {
        if let Some(n) = &s.name { if !n.is_empty() && defined.contains(n) { calls.insert(n.clone()); } }
    }
    for s in idx.callees(address) {
        if let Some(n) = s.target.and_then(|t| b.function_names.get(&t)) { calls.insert(n.clone()); }
    }
    Answer { value: o! {"function" => b.function_name(address), "address" => hex(address), "calls" => calls.into_iter().collect::<Vec<_>>()},
             ..Default::default() }
}

/// ops.py: fn.callers
pub fn callers(b: &Binary, address: u64) -> Answer {
    let idx = index::build(b);
    let sites = idx.callers(Some(&b.function_name(address)), Some(address));
    Answer {
        value: J::A(sites.iter().map(|s| o! {"fn" => b.function_name(s.func), "at" => hex(s.at), "kind" => s.kind}).collect()),
        uses: Some(vec![]), ..Default::default()
    }
}

/// ops.py: fn.callees
pub fn callees(b: &Binary, address: u64) -> Answer {
    let idx = index::build(b);
    let rows = idx.callees(address).iter().map(|s| {
        let name = match (&s.name, s.target) { (Some(n), _) if !n.is_empty() => n.clone(), (_, Some(t)) => hex(t), _ => "through a pointer".into() };
        o! {"name" => name, "at" => hex(s.at), "kind" => s.kind}
    }).collect();
    Answer { value: J::A(rows), uses: Some(vec![]), ..Default::default() }
}

/// ops.py: graph_of, for one file — (from, to, at) for every direct call between functions of the file, in the
/// order of the functions and then of their calls.
fn graph_edges(b: &Binary) -> Vec<(u64, u64, u64)> {
    let idx = index::build(b);
    let nodes: std::collections::HashMap<u64, String> = b.functions.iter().map(|f| (*f, b.function_name(*f))).collect();
    let mut by_name: std::collections::HashMap<&String, u64> = std::collections::HashMap::new();
    for f in &b.functions { by_name.insert(&nodes[f], *f); }
    let mut out = vec![];
    for (f, sites) in &idx.calls {
        for s in sites {
            // a call through the PLT to a function this file defines (shared objects) counts too
            let to = match s.target { Some(t) if nodes.contains_key(&t) => Some(t), _ => s.name.as_ref().and_then(|n| by_name.get(n).copied()) };
            if let Some(t) = to { out.push((*f, t, s.at)) }
        }
    }
    out
}

/// ops.py: graph.edges, for one file
pub fn edges(b: &Binary) -> Answer {
    let out = graph_edges(b).into_iter()
        .map(|(f, t, at)| o! {"from" => b.function_name(f), "to" => b.function_name(t), "at" => hex(at), "kind" => "direct"}).collect();
    Answer { value: J::A(out), uses: Some(vec![]), ..Default::default() }
}

/// The call graph by address, for graph.paths (which the worker walks, as its selections may be lambdas):
/// `{"nodes": [[address, name]], "edges": [[from, to, at]]}`.
pub fn graph(b: &Binary) -> Answer {
    let nodes = b.functions.iter().map(|f| J::A(vec![J::from(*f), J::from(b.function_name(*f))])).collect::<Vec<_>>();
    let edges = graph_edges(b).into_iter().map(|(f, t, at)| J::A(vec![J::from(f), J::from(t), J::from(at)])).collect::<Vec<_>>();
    Answer { value: o! {"nodes" => nodes, "edges" => edges}, uses: Some(vec![]), ..Default::default() }
}

/// What the worker needs to know of a file's functions (bin.fn, bin.fns, bin.at and a function's columns):
/// `{"functions": [[start, name or null, end]], "others": [[address, name]], "text_end"}`, "others" being names of
/// functions outside the list (none in an ELF file, as elf.py names only what it lists).
pub fn functions(b: &Binary) -> J {
    let list: Vec<J> = b.functions.iter().map(|f| J::A(vec![J::from(*f), J::from(b.function_names.get(f)), J::from(b.function_end(*f))])).collect();
    let mut named: Vec<(&u64, &String)> = b.function_names.iter().filter(|(a, _)| b.functions.binary_search(a).is_err()).collect();
    named.sort();
    o! {"functions" => list, "others" => named.iter().map(|(a, n)| J::A(vec![J::from(**a), J::from(*n)])).collect::<Vec<_>>(), "text_end" => b.text_end}
}
