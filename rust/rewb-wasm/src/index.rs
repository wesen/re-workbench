//! `ninqlib/index.py`: cross-references for a whole file — a quick sweep over every function's instructions for
//! direct calls (and tail jumps to other functions), calls through import slots, and addresses formed in code
//! (rip-relative). x86-64 only, as this port reads only x86-64.
use std::collections::{BTreeSet, HashMap};
use std::rc::Rc;

use crate::binary::Binary;
use crate::x86::{self, OpType};

#[derive(Clone, Debug)]
pub struct Site {
    /// the function that holds the instruction
    pub func: u64,
    pub at: u64,
    pub target: Option<u64>,
    /// readable name of the target, if known
    pub name: Option<String>,
    /// 'call', 'tail', 'icall' (through a register or memory, not an import)
    pub kind: &'static str,
}

#[derive(Default)]
pub struct Index {
    /// function -> its sites, in the order of `Binary::functions` (index.py: calls, a dict in that order)
    pub calls: Vec<(u64, Vec<Site>)>,
    pub refs: HashMap<u64, Vec<(u64, u64)>>,
    by_name: HashMap<String, Vec<Site>>,
    by_address: HashMap<u64, Vec<Site>>,
    pub by_data: HashMap<u64, Vec<(u64, u64)>>,
}

impl Index {
    pub fn callers(&self, name: Option<&str>, address: Option<u64>) -> Vec<Site> {
        let mut out: Vec<&Site> = vec![];
        if let Some(n) = name { out.extend(self.by_name.get(n).into_iter().flatten()) }
        if let Some(a) = address { out.extend(self.by_address.get(&a).into_iter().flatten()) }
        let mut seen = BTreeSet::new();
        out.into_iter().filter(|s| seen.insert((s.func, s.at))).cloned().collect()
    }

    pub fn callees(&self, func: u64) -> &[Site] {
        self.calls.iter().find(|(f, _)| *f == func).map(|(_, s)| s.as_slice()).unwrap_or(&[])
    }
}

pub fn build(b: &Binary) -> Rc<Index> {
    if let Some(i) = b.notes.index.borrow().as_ref() { return i.clone() }
    let mut idx = Index::default();
    let starts: BTreeSet<u64> = b.functions.iter().copied().collect();
    for &f in &b.functions {
        let end = b.function_end(f);
        let Some(code) = b.read(f, end - f) else { continue };
        let mut sites = vec![];
        let mut refs = vec![];
        for insn in x86::sweep(&code, f) { site(b, &insn, f, &starts, &mut sites, &mut refs) }
        for s in &sites {
            if let Some(n) = &s.name { idx.by_name.entry(n.clone()).or_default().push(s.clone()) }
            if let Some(t) = s.target { idx.by_address.entry(t).or_default().push(s.clone()) }
        }
        for (at, address) in &refs { idx.by_data.entry(*address).or_default().push((f, *at)) }
        idx.calls.push((f, sites));
        idx.refs.insert(f, refs);
    }
    let idx = Rc::new(idx);
    *b.notes.index.borrow_mut() = Some(idx.clone());
    idx
}

fn site(b: &Binary, insn: &x86::Insn, f: u64, starts: &BTreeSet<u64>, sites: &mut Vec<Site>, refs: &mut Vec<(u64, u64)>) {
    let (call, jump) = (insn.call, insn.jump);
    if (call || (jump && insn.mnemonic == "jmp")) && !insn.operands.is_empty() {
        let op = &insn.operands[0];
        if op.kind == OpType::Imm {
            let target = op.imm as u64;
            if call {
                sites.push(Site { func: f, at: insn.address, target: Some(target), name: b.code_name(target), kind: "call" });
            } else if (starts.contains(&target) && target != f) || b.stubs.contains_key(&target) {
                sites.push(Site { func: f, at: insn.address, target: Some(target), name: b.code_name(target), kind: "tail" });
            }
            return;
        }
        if op.kind == OpType::Mem && op.base == "rip" {
            let slot = insn.address.wrapping_add(insn.size).wrapping_add(op.disp as u64);
            if let Some(name) = b.pointer_imports.get(&slot) {
                if !name.is_empty() {
                    sites.push(Site { func: f, at: insn.address, target: None, name: Some(name.clone()), kind: if call { "call" } else { "tail" } });
                    return;
                }
            }
        }
        if call { sites.push(Site { func: f, at: insn.address, target: None, name: None, kind: "icall" }) }
        return;
    }
    for op in &insn.operands {
        if op.kind == OpType::Mem && op.base == "rip" {
            refs.push((insn.address, insn.address.wrapping_add(insn.size).wrapping_add(op.disp as u64)));
        }
    }
}
