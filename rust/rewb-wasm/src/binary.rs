//! `binqlib/elf.py: ElfBinary` for the analysis: names, functions, calls to other libraries (PLT entries and GOT
//! slots), pointers the loader writes, and strings — read as the original reads them through LIEF and Capstone.
//!
//! LIEF's lists are rebuilt from the file: its symbols are the dynamic symbols, then the others (`.dynsym`, then
//! `.symtab`); its relocations those of every SHT_RELA section; its "functions" (which `discovered` starts from) the
//! starts of the `.eh_frame` records, the constructor and destructor tables, and the symbols. `tests/code.rs` holds
//! all of it to `golden/code.json` (the original's answers for every bundled ELF file).

use std::collections::{BTreeMap, BTreeSet, HashMap};

use indexmap::IndexMap;
use object::elf;
use object::read::elf::{ElfFile64, Rela, SectionHeader, Sym};
use object::Endianness;

use crate::demangle::demangle_line;
use crate::x86;

/// elf.py: READONLY — sections whose bytes do not change while the program runs.
const READONLY: &[&str] = &[".text", ".rodata", ".plt", ".plt.sec", ".plt.got", ".eh_frame", ".eh_frame_hdr", ".data.rel.ro", ".got", ".init_array", ".fini_array"];

struct Symbol { name: String, value: u64, kind: u8, shndx: u16 }
struct Reloc { address: u64, kind: u32, symbol: Option<(String, u64)>, addend: i64 }

pub struct Binary {
    pub arch: &'static str,
    /// (start, end, name): the sections with an address and a size
    pub sections: Vec<(u64, u64, String)>,
    pub segments: Vec<(u64, u64, Vec<u8>)>,
    pub entry: u64,
    /// address -> first readable name (elf.py: names)
    pub names: IndexMap<u64, String>,
    /// readable name -> its first address (by_name)
    pub by_name: HashMap<String, u64>,
    /// sorted function starts
    pub functions: Vec<u64>,
    pub function_names: HashMap<u64, String>,
    pub text_end: u64,
    pub main_address: Option<u64>,
    /// GOT slot -> imported name
    pub pointer_imports: HashMap<u64, String>,
    /// PLT entry -> imported name
    pub stubs: BTreeMap<u64, String>,
    /// address -> pointer the loader writes there
    pub relative: HashMap<u64, u64>,
    string_sections: Vec<(u64, u64)>,
    /// what the analysis keeps per file (elf.py: flow_cache and notes)
    pub notes: crate::flow::Notes,
}

fn printable(c: char) -> bool {
    // Python's str.isprintable(): not a control, format, separator, private-use or unassigned character (space is)
    let n = c as u32;
    if n < 0x7f { return n >= 0x20 }
    !matches!(n, 0x7f..=0xa0 | 0xad | 0x600..=0x605 | 0x61c | 0x6dd | 0x70f | 0x1680 | 0x180e | 0x2000..=0x200f | 0x2028..=0x202f
        | 0x205f..=0x2064 | 0x2066..=0x206f | 0x3000 | 0xd800..=0xf8ff | 0xfeff | 0xfff9..=0xfffb | 0xf0000..=0x10ffff)
}

/// `all(c.isprintable() or c in '\t\n' for c in text)`
pub fn readable(text: &str) -> bool { text.chars().all(|c| printable(c) || c == '\t' || c == '\n') }

impl Binary {
    pub fn new(e: &crate::elf::Elf, data: &[u8], arch: &'static str) -> Binary {
        let mut symbols = vec![];
        let mut relocs = vec![];
        let mut eh = vec![];
        let mut tables = vec![];
        let mut entry = 0;
        if let Ok(file) = ElfFile64::<Endianness>::parse(data) {
            let endian = file.endian();
            entry = file.elf_header().e_entry.get(endian);
            let read_table = |t: &object::read::elf::SymbolTable<'_, object::elf::FileHeader64<Endianness>>| -> Vec<Symbol> {
                t.symbols().iter().map(|s| Symbol {
                    name: String::from_utf8_lossy(s.name(endian, t.strings()).unwrap_or(&[])).into_owned(),
                    value: s.st_value(endian), kind: s.st_type(), shndx: s.st_shndx(endian),
                }).collect()
            };
            let dynsym = read_table(file.elf_dynamic_symbol_table());
            let symtab = read_table(file.elf_symbol_table());
            let dyn_index = file.elf_dynamic_symbol_table().section().0;
            let sections = file.elf_section_table();
            for (i, sh) in sections.iter().enumerate() {
                let name = String::from_utf8_lossy(sections.section_name(endian, sh).unwrap_or(&[])).into_owned();
                if let Ok(Some((rela, link))) = sh.rela(endian, data) {
                    let table = if link.0 == dyn_index { &dynsym } else { &symtab };
                    for r in rela {
                        let sym = r.r_sym(endian, false) as usize;
                        let symbol = if sym != 0 { table.get(sym).map(|s| (s.name.clone(), s.value)) } else { None };
                        relocs.push(Reloc { address: r.r_offset(endian), kind: r.r_type(endian, false), symbol, addend: r.r_addend(endian) });
                    }
                }
                let _ = i;
                if name == ".eh_frame" {
                    if let Ok(bytes) = sh.data(endian, data) { eh = eh_frame_starts(bytes, sh.sh_addr(endian)) }
                }
                if matches!(name.as_str(), ".init_array" | ".fini_array" | ".preinit_array") {
                    if let Ok(bytes) = sh.data(endian, data) {
                        for c in bytes.chunks_exact(8) { tables.push(u64::from_le_bytes(c.try_into().unwrap())) }
                    }
                }
            }
            symbols = dynsym;
            symbols.extend(symtab);
        }
        let mut b = Binary {
            arch, sections: e.sections.clone(), segments: e.segments.clone(), entry,
            names: IndexMap::new(), by_name: HashMap::new(), functions: vec![], function_names: HashMap::new(), text_end: 0,
            main_address: None, pointer_imports: HashMap::new(), stubs: BTreeMap::new(), relative: HashMap::new(),
            string_sections: vec![], notes: Default::default(),
        };
        b.string_sections = b.sections.iter().filter(|(_, _, n)| n == ".rodata" || n.starts_with(".rodata.str")).map(|(s, e, _)| (*s, *e)).collect();
        // relative: pointers into this file
        for r in &relocs {
            if matches!(r.kind, elf::R_X86_64_RELATIVE | elf::R_X86_64_IRELATIVE) || (arch == "arm64" && r.kind == elf::R_AARCH64_RELATIVE) {
                b.relative.insert(r.address, r.addend as u64);
            } else if is_abs64(arch, r.kind) {
                if let Some((_, v)) = &r.symbol { if *v != 0 { b.relative.insert(r.address, v.wrapping_add(r.addend as u64)); } }
            }
        }
        // pointer_imports: GOT slots and absolute pointers to imported things
        let mut found = vec![];
        for r in &relocs {
            let Some((name, value)) = &r.symbol else { continue };
            if name.is_empty() { continue }
            let pointer = is_abs64(arch, r.kind) && *value == 0;
            if is_slot(arch, r.kind) || pointer { found.push((r.address, name.clone())) }
        }
        for (a, n) in found { b.pointer_imports.insert(a, demangle_line(&n)); }
        // names
        let mut raw: IndexMap<u64, Vec<String>> = IndexMap::new();
        for s in &symbols {
            if !s.name.is_empty() && s.value != 0 && s.shndx != 0 && matches!(s.kind, elf::STT_FUNC | elf::STT_OBJECT | elf::STT_NOTYPE) {
                raw.entry(s.value).or_default().push(s.name.clone());
            }
        }
        for (a, ns) in &raw {
            for n in ns { b.names.entry(*a).or_insert_with(|| demangle_line(n)); }
        }
        b.main_address = b.find_main();
        if let Some(m) = b.main_address { b.names.entry(m).or_insert_with(|| "main".into()); }
        b.names.entry(entry).or_insert_with(|| "_start".into());
        for (a, n) in &b.names { b.by_name.entry(n.clone()).or_insert(*a); }
        // functions
        let code: Vec<(u64, u64)> = b.sections.iter().filter(|(_, _, n)| n == ".text").map(|(s, e, _)| (*s, *e)).collect();
        let mut funcs: BTreeSet<u64> = symbols.iter().filter(|s| s.value != 0 && s.kind == elf::STT_FUNC && s.shndx != 0).map(|s| s.value).collect();
        funcs.insert(entry);
        // discovered
        let mut lief: Vec<u64> = eh;
        lief.extend(tables.iter().copied().filter(|a| *a != 0));
        lief.extend(relocs.iter().filter(|r| matches!(r.kind, elf::R_X86_64_RELATIVE)).filter(|r| {
            b.sections.iter().any(|(s, e, n)| matches!(n.as_str(), ".init_array" | ".fini_array" | ".preinit_array") && *s <= r.address && r.address < *e)
        }).map(|r| r.addend as u64));
        lief.extend(symbols.iter().filter(|s| s.value != 0 && s.kind == elf::STT_FUNC).map(|s| s.value));
        let mut found: BTreeSet<u64> = lief.into_iter().filter(|a| *a != 0).collect();
        if let Some(m) = b.main_address { found.insert(m); }
        if arch == "x86_64" {
            for (start, end) in &code {
                let Some(bytes) = b.read(*start, end - start) else { continue };
                for insn in x86::sweep(&bytes, *start) {
                    if insn.mnemonic == "call" && insn.op_str.starts_with("0x") {
                        if let Ok(t) = u64::from_str_radix(&insn.op_str[2..], 16) { if *start <= t && t < *end { found.insert(t); } }
                    } else if insn.mnemonic == "lea" && insn.op_str.contains("[rip + 0x") {
                        let tail = insn.op_str.split("[rip + ").nth(1).unwrap_or("").trim_end_matches(']');
                        if let Ok(d) = u64::from_str_radix(tail.trim_start_matches("0x"), 16) {
                            let t = insn.address + insn.size + d;
                            if *start <= t && t < *end { found.insert(t); }
                        }
                    }
                }
            }
            for r in &relocs {
                if matches!(r.kind, elf::R_X86_64_RELATIVE | elf::R_X86_64_IRELATIVE) {
                    let a = r.addend as u64;
                    if code.iter().any(|(lo, hi)| *lo <= a && a < *hi) { found.insert(a); }
                }
            }
        }
        funcs.extend(found);
        b.functions = funcs.into_iter().filter(|a| code.iter().any(|(lo, hi)| lo <= a && a < hi)).collect();
        b.text_end = code.first().map(|c| c.1).unwrap_or(0);
        for a in &b.functions {
            let n = b.names.get(a).cloned().unwrap_or_else(|| format!("sub_{a:x}"));
            b.function_names.insert(*a, n);
        }
        // stubs: each 16-byte PLT entry jumps through one GOT slot
        let plts: Vec<(u64, u64)> = b.sections.iter().filter(|(_, _, n)| matches!(n.as_str(), ".plt" | ".plt.sec" | ".plt.got")).map(|(s, e, _)| (*s, *e)).collect();
        for (start, end) in plts {
            let Some(data) = b.read(start, end - start) else { continue };
            let mut at = 0u64;
            while at < end - start {
                let chunk = &data[at as usize..((at + 16).min(end - start)) as usize];
                if let Some(slot) = slot_of(chunk, start + at) {
                    if let Some(n) = b.pointer_imports.get(&slot) { b.stubs.insert(start + at, n.clone()); }
                }
                at += 16;
            }
        }
        b
    }

    /// elf.py: main_address — the pointer _start passes to __libc_start_main (rdi on x86-64).
    fn find_main(&self) -> Option<u64> {
        if self.arch != "x86_64" { return None }
        let data = self.read(self.entry, 64).unwrap_or_default();
        let mut rdi = None;
        let mut at = 0usize;
        while at < data.len() {
            let Some(insn) = x86::decode(&data[at..], self.entry + at as u64) else { break };
            at += insn.size as usize;
            let ops = &insn.operands;
            if (insn.mnemonic == "lea" || insn.mnemonic == "mov") && ops.len() == 2 && ops[0].kind == x86::OpType::Reg && ops[0].reg == "rdi" {
                if ops[1].kind == x86::OpType::Mem && ops[1].base == "rip" && insn.mnemonic == "lea" {
                    rdi = Some((insn.address + insn.size).wrapping_add(ops[1].disp as u64));
                } else if ops[1].kind == x86::OpType::Imm {
                    rdi = Some(ops[1].imm as u64);
                }
            }
            if insn.mnemonic == "call" { return rdi }
        }
        None
    }

    // --- bytes ----------------------------------------------------------------------------------------------------
    pub fn read(&self, address: u64, size: u64) -> Option<Vec<u8>> {
        let end = address.checked_add(size)?;
        for (start, stop, content) in &self.segments {
            if *start <= address && end <= *stop {
                let off = (address - start) as usize;
                let mut out = vec![0u8; size as usize];
                let have = content.len().saturating_sub(off).min(size as usize);
                if have > 0 { out[..have].copy_from_slice(&content[off..off + have]); }
                return Some(out);
            }
        }
        None
    }

    pub fn section_at(&self, address: u64) -> Option<&str> {
        self.sections.iter().find(|(s, e, _)| *s <= address && address < *e).map(|(_, _, n)| n.as_str())
    }

    pub fn mapped(&self, address: u64) -> bool { self.segments.iter().any(|(s, e, _)| *s <= address && address < *e) }

    /// Bytes that cannot change while running, or None.
    pub fn constant(&self, address: u64, size: u64) -> Option<Vec<u8>> {
        let name = self.section_at(address)?;
        if READONLY.contains(&name) && self.mapped(address.wrapping_add(size).wrapping_sub(1)) {
            if self.pointer_imports.contains_key(&address) { return None }
            return self.read(address, size);
        }
        None
    }

    pub fn function_end(&self, start: u64) -> u64 {
        let i = self.functions.partition_point(|a| *a <= start);
        let next = self.functions.get(i).copied().unwrap_or(self.text_end);
        next.min(self.text_end)
    }

    pub fn function_name(&self, address: u64) -> String {
        self.function_names.get(&address).cloned().unwrap_or_else(|| format!("sub_{address:x}"))
    }

    pub fn code_name(&self, address: u64) -> Option<String> {
        if let Some(n) = self.stubs.get(&address) { return Some(n.clone()) }
        self.function_names.get(&address).or_else(|| self.names.get(&address)).cloned()
    }

    pub fn local_target(&self, name: &str) -> Option<u64> { self.by_name.get(name).copied() }

    // --- strings --------------------------------------------------------------------------------------------------
    pub fn string_at(&self, address: u64) -> Option<String> {
        for (start, end) in &self.string_sections {
            if *start <= address && address < *end {
                let data = self.read(address, (end - address).min(4096))?;
                let cut = data.iter().position(|b| *b == 0).unwrap_or(data.len());
                let text = std::str::from_utf8(&data[..cut]).ok()?;
                return if !text.is_empty() && readable(text) { Some(text.to_string()) } else { None };
            }
        }
        None
    }

    pub fn all_strings(&self) -> Vec<(u64, String)> {
        let mut out = vec![];
        for (start, end) in &self.string_sections {
            let Some(data) = self.read(*start, end - start) else { continue };
            let mut pos = 0;
            while pos < data.len() {
                let stop = data[pos..].iter().position(|b| *b == 0).map(|i| pos + i).unwrap_or(data.len());
                if stop - pos >= 2 {
                    if let Ok(text) = std::str::from_utf8(&data[pos..stop]) {
                        if readable(text) { out.push((start + pos as u64, text.to_string())) }
                    }
                }
                pos = stop + 1;
            }
        }
        out
    }
}

fn is_slot(arch: &str, kind: u32) -> bool {
    if arch == "x86_64" { matches!(kind, elf::R_X86_64_JUMP_SLOT | elf::R_X86_64_GLOB_DAT) } else { matches!(kind, elf::R_AARCH64_JUMP_SLOT | elf::R_AARCH64_GLOB_DAT) }
}

fn is_abs64(arch: &str, kind: u32) -> bool {
    if arch == "x86_64" { kind == elf::R_X86_64_64 } else { kind == elf::R_AARCH64_ABS64 }
}

/// elf.py: _slot_of — the GOT slot a PLT entry jumps through.
fn slot_of(code: &[u8], address: u64) -> Option<u64> {
    let mut at = 0usize;
    while at < code.len() {
        let insn = x86::decode(&code[at..], address + at as u64)?;
        at += insn.size as usize;
        if (insn.mnemonic == "jmp" || insn.mnemonic == "bnd jmp") && !insn.operands.is_empty() && insn.operands[0].kind == x86::OpType::Mem
            && insn.operands[0].base == "rip" {
            return Some((insn.address + insn.size).wrapping_add(insn.operands[0].disp as u64));
        }
    }
    None
}

/// The start of every function an `.eh_frame` section describes (its FDEs' initial locations).
fn eh_frame_starts(data: &[u8], base: u64) -> Vec<u64> {
    let mut out = vec![];
    let mut cies: HashMap<usize, u8> = HashMap::new();
    let mut at = 0usize;
    let u32_at = |i: usize| data.get(i..i + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()));
    while at + 4 <= data.len() {
        let Some(mut len) = u32_at(at).map(|x| x as u64) else { break };
        let mut body = at + 4;
        if len == 0 { break }
        if len == 0xffff_ffff {
            let Some(b) = data.get(at + 4..at + 12) else { break };
            len = u64::from_le_bytes(b.try_into().unwrap());
            body = at + 12;
        }
        let next = body + len as usize;
        if next > data.len() { break }
        let id = u32_at(body).unwrap_or(0);
        if id == 0 {
            // a CIE: version, augmentation string, alignment factors, return register, augmentation data
            let mut p = body + 4 + 1;
            let aug_start = p;
            while p < next && data[p] != 0 { p += 1 }
            let aug = data[aug_start..p].to_vec();
            p += 1;
            let mut enc = 0u8; // DW_EH_PE_absptr
            if aug.first() == Some(&b'z') {
                let (_, n) = uleb(&data[p..next]); p += n;            // code alignment
                let (_, n) = sleb(&data[p..next]); p += n;            // data alignment
                p += 1;                                               // return address register (version 1: a byte)
                let (_, n) = uleb(&data[p..next]); p += n;            // augmentation data length
                for c in &aug[1..] {
                    match c {
                        b'R' => { enc = data[p]; p += 1 }
                        b'P' => { let pe = data[p]; p += 1; p += pointer_size(pe) }
                        b'L' => { p += 1 }
                        _ => {}
                    }
                }
            }
            cies.insert(at, enc);
        } else {
            let cie = body.wrapping_sub(id as usize);
            let enc = cies.get(&cie).copied().unwrap_or(0);
            let p = body + 4;
            if let Some(v) = read_encoded(data, p, enc, base) { out.push(v) }
        }
        at = next;
    }
    out
}

fn uleb(d: &[u8]) -> (u64, usize) {
    let (mut v, mut shift, mut i) = (0u64, 0, 0);
    while i < d.len() { let b = d[i]; i += 1; v |= ((b & 0x7f) as u64) << shift; shift += 7; if b & 0x80 == 0 { break } }
    (v, i)
}

fn sleb(d: &[u8]) -> (i64, usize) {
    let (mut v, mut shift, mut i) = (0i64, 0, 0);
    let mut b = 0;
    while i < d.len() { b = d[i]; i += 1; v |= ((b & 0x7f) as i64) << shift; shift += 7; if b & 0x80 == 0 { break } }
    if shift < 64 && b & 0x40 != 0 { v |= -1 << shift }
    (v, i)
}

fn pointer_size(enc: u8) -> usize {
    match enc & 0x0f { 0x02 | 0x0a => 2, 0x03 | 0x0b => 4, 0x04 | 0x0c | 0x00 => 8, _ => 8 }
}

fn read_encoded(data: &[u8], p: usize, enc: u8, base: u64) -> Option<u64> {
    let raw: i64 = match enc & 0x0f {
        0x00 | 0x04 => u64::from_le_bytes(data.get(p..p + 8)?.try_into().ok()?) as i64,
        0x02 => u16::from_le_bytes(data.get(p..p + 2)?.try_into().ok()?) as i64,
        0x03 => u32::from_le_bytes(data.get(p..p + 4)?.try_into().ok()?) as i64,
        0x0a => i16::from_le_bytes(data.get(p..p + 2)?.try_into().ok()?) as i64,
        0x0b => i32::from_le_bytes(data.get(p..p + 4)?.try_into().ok()?) as i64,
        0x0c => i64::from_le_bytes(data.get(p..p + 8)?.try_into().ok()?),
        _ => return None,
    };
    let v = match enc & 0x70 { 0x10 => (base + p as u64).wrapping_add(raw as u64), _ => raw as u64 };
    Some(v)
}
