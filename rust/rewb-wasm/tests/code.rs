//! REWB-004: the analysis against golden/code.json, what the original (Capstone, binqlib, ninqlib) said about every
//! function of the bundled program files (tools/golden/record_code.py).
use rewb_wasm::x86;
use serde_json::Value;

fn golden() -> Value {
    let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../golden/code.json")).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn hexbytes(s: &str) -> Vec<u8> { (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect() }

fn addr(s: &str) -> u64 { u64::from_str_radix(s.trim_start_matches("0x"), 16).unwrap() }

/// lift_x86.py's FULL and holder(): the register a name is part of, which is all the lifter keeps of
/// `regs_access()`.
fn base(name: &str) -> Option<String> {
    let full = [("rax", "eax ax al ah"), ("rbx", "ebx bx bl bh"), ("rcx", "ecx cx cl ch"), ("rdx", "edx dx dl dh"), ("rsi", "esi si sil"),
                ("rdi", "edi di dil"), ("rbp", "ebp bp bpl"), ("rsp", "esp sp spl")];
    for (b, names) in full { if name == b || names.split(' ').any(|n| n == name) { return Some(b.into()) } }
    for i in 8..16 { for s in ["", "d", "w", "b"] { if name == format!("r{i}{s}") { return Some(format!("r{i}")) } } }
    if let Some(n) = name.strip_prefix("xmm").or(name.strip_prefix("ymm")).or(name.strip_prefix("zmm")) { return Some(format!("xmm{n}")) }
    None
}

fn bases(v: &[&str]) -> std::collections::BTreeSet<String> { v.iter().filter_map(|n| base(n)).collect() }

fn gbases(v: &Value) -> std::collections::BTreeSet<String> {
    v.as_array().unwrap().iter().filter_map(|n| base(n.as_str().unwrap())).collect()
}

#[test]
fn instructions_as_capstone_describes_them() {
    let g = golden();
    let mut bad = vec![];
    let mut total = 0;
    for (rel, f) in g["files"].as_object().unwrap() {
        for want in f["insns"].as_array().unwrap() {
            total += 1;
            let bytes = hexbytes(want["bytes"].as_str().unwrap());
            let at = addr(want["address"].as_str().unwrap());
            let Some(got) = x86::decode(&bytes, at) else { bad.push(format!("{rel} {at:#x}: not decoded")); continue };
            let mut why = vec![];
            if got.mnemonic != want["mnemonic"].as_str().unwrap() { why.push(format!("mnemonic {:?}", got.mnemonic)) }
            if got.op_str != want["op_str"].as_str().unwrap() { why.push(format!("op_str {:?}", got.op_str)) }
            if got.size != want["size"].as_u64().unwrap() { why.push(format!("size {}", got.size)) }
            let ops = want["operands"].as_array().unwrap();
            if got.operands.len() != ops.len() { why.push(format!("{} operands", got.operands.len())) } else {
                for (o, w) in got.operands.iter().zip(ops) {
                    let t = match o.kind { x86::OpType::Reg => "reg", x86::OpType::Imm => "imm", x86::OpType::Mem => "mem" };
                    if t != w["type"].as_str().unwrap() { why.push(format!("type {t}")); continue }
                    if o.size as u64 != w["size"].as_u64().unwrap() { why.push(format!("{t} size {}", o.size)) }
                    if o.access as u64 != w["access"].as_u64().unwrap() { why.push(format!("{t} access {}", o.access)) }
                    match o.kind {
                        x86::OpType::Reg => if o.reg != w["reg"].as_str().unwrap() { why.push(format!("reg {}", o.reg)) },
                        x86::OpType::Imm => if o.imm != w["imm"].as_i64().unwrap() { why.push(format!("imm {}", o.imm)) },
                        x86::OpType::Mem => {
                            let m = &w["mem"];
                            let s = |v: &Value| v.as_str().unwrap_or("").to_string();
                            if o.segment != s(&m["segment"]) || o.base != s(&m["base"]) || o.index != s(&m["index"])
                                || o.scale as i64 != m["scale"].as_i64().unwrap() || o.disp != m["disp"].as_i64().unwrap() {
                                why.push(format!("mem {}:{}+{}*{}+{}", o.segment, o.base, o.index, o.scale, o.disp))
                            }
                        }
                    }
                }
            }
            if bases(&got.read) != gbases(&want["read"]) { why.push(format!("read {:?}", got.read)) }
            if bases(&got.written) != gbases(&want["written"]) { why.push(format!("written {:?}", got.written)) }
            if got.prefix[0] as u64 != want["prefix"][0].as_u64().unwrap() { why.push(format!("prefix {:?}", got.prefix)) }
            let groups: Vec<&str> = want["groups"].as_array().unwrap().iter().map(|g| g.as_str().unwrap()).collect();
            if got.call != groups.contains(&"call") || got.jump != groups.contains(&"jump") || got.ret != groups.contains(&"ret") {
                why.push(format!("groups call {} jump {} ret {}", got.call, got.jump, got.ret))
            }
            if !why.is_empty() { bad.push(format!("{rel} {at:#x} {} {}: {}", want["mnemonic"], want["op_str"], why.join("; "))) }
        }
    }
    assert!(bad.is_empty(), "{} of {total} instructions differ:\n{}", bad.len(), bad.join("\n"));
}
