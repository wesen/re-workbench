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

// --- the analysis ------------------------------------------------------------------------------------------------

use rewb_wasm::{values, Opened};

fn open(rel: &str) -> Opened {
    let path = format!("{}/../../golden/bundle/state/{rel}", env!("CARGO_MANIFEST_DIR"));
    let data = std::fs::read(&path).unwrap();
    Opened::new(&data).ok().unwrap()
}

fn hexmap<V: Clone>(m: impl IntoIterator<Item = (u64, V)>, f: impl Fn(V) -> Value) -> Value {
    let mut v: Vec<(u64, V)> = m.into_iter().collect();
    v.sort_by_key(|x| x.0);
    Value::Object(v.into_iter().map(|(a, n)| (format!("{a:#x}"), f(n))).collect())
}

/// elf.py: what ElfBinary finds — functions, names, stubs, import slots, main, strings.
#[test]
fn names_as_elf_py_finds_them() {
    let g = golden();
    let mut bad = vec![];
    for (rel, f) in g["files"].as_object().unwrap() {
        let o = open(rel);
        let b = o.binary();
        let want = &f["names"];
        let s = |x: String| Value::String(x);
        let got = serde_json::json!({
            "functions": b.functions.iter().map(|a| format!("{a:#x}")).collect::<Vec<_>>(),
            "function_names": hexmap(b.function_names.clone(), s),
            "names": hexmap(b.names.clone(), s),
            "stubs": hexmap(b.stubs.clone(), s),
            "pointer_imports": hexmap(b.pointer_imports.clone(), s),
            "main": b.main_address.map(|a| format!("{a:#x}")),
            "entry": format!("{:#x}", b.entry),
            "text_end": format!("{:#x}", b.text_end),
            "strings": b.all_strings().into_iter().map(|(a, t)| serde_json::json!([format!("{a:#x}"), t])).collect::<Vec<_>>(),
            "relative": hexmap(b.relative.clone(), Value::from),
        });
        for k in want.as_object().unwrap().keys() {
            if got[k] != want[k] { bad.push(format!("{rel} {k}:\n  got  {}\n  want {}", short(&got[k]), short(&want[k]))) }
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

fn short(v: &Value) -> String {
    let t = v.to_string();
    match t.char_indices().nth(600) { Some((i, _)) => format!("{}…", &t[..i]), None => t }
}

/// An answer as the recorder wrote it: {value, assumes (sorted), warnings, unchecked (sorted)} or {error}.
fn recorded(answer: Result<rewb_wasm::json::J, (u32, String)>) -> Value {
    match answer {
        Err((_, e)) => serde_json::json!({ "error": e }),
        Ok(j) => {
            let v = j.value();
            let mut assumes: Vec<String> = v["uses"].as_array().map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect()).unwrap_or_default();
            assumes.sort();
            let mut unchecked: Vec<Value> = v["unchecked"].as_array().unwrap().clone();
            unchecked.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
            serde_json::json!({ "value": v["value"], "assumes": assumes, "warnings": v["warnings"], "unchecked": unchecked })
        }
    }
}

/// llil rows with each row's effects sorted: what the original prints in a different order under another
/// PYTHONHASHSEED (flow.py: _merge goes through a set of register names).
fn unordered(v: &Value) -> Value {
    let mut v = v.clone();
    if let Some(rows) = v["value"].as_array_mut() {
        for r in rows {
            if let Some(e) = r.get_mut("effects").and_then(|e| e.as_array_mut()) { e.sort_by(|a, b| a.as_str().cmp(&b.as_str())) }
        }
    }
    v
}

/// Every op's answer for every function, asked in the recorder's order from an empty pool of expressions (one
/// process of the original per file), as the original gave it. REWB_ONLY=<part of a path> asks about one file.
#[test]
fn answers_as_the_original_gives_them() {
    let g = golden();
    let only = std::env::var("REWB_ONLY").ok();
    let mut bad = vec![];
    let mut total = 0;
    for (rel, f) in g["files"].as_object().unwrap() {
        if only.as_deref().is_some_and(|o| !rel.contains(o)) { continue }
        values::reset();
        let o = open(rel);
        let seeded: Vec<&str> = f["seeded"].as_array().unwrap().iter().map(|s| s.as_str().unwrap()).collect();
        let ask = |req: Value| rewb_wasm::ask(&o, req.to_string().as_bytes());
        for (at, want) in f["fns"].as_object().unwrap() {
            let a = addr(at);
            let mut parts: Vec<(&str, Value)> = vec![("info", serde_json::json!({"op": "info", "fn": a}))];
            for level in ["asm", "llil", "mlil", "hlil"] { parts.push((level, serde_json::json!({"op": "il", "fn": a, "level": level}))) }
            for op in ["cfg", "context", "callers", "callees"] { parts.push((op, serde_json::json!({"op": op, "fn": a}))) }
            for (part, req) in parts {
                total += 1;
                let got = recorded(ask(req));
                let w = &want[part];
                let same = if seeded.contains(&format!("{at}:{part}").as_str()) { unordered(&got) == unordered(w) } else { got == *w };
                if !same { bad.push(format!("{rel} {at} {part}:\n  got  {}\n  want {}", short(&got), short(w))) }
            }
        }
        total += 1;
        let got = recorded(ask(serde_json::json!({"op": "edges"})));
        if got != f["edges"] { bad.push(format!("{rel} edges:\n  got  {}\n  want {}", short(&got), short(&f["edges"]))) }
    }
    let shown: Vec<String> = bad.iter().take(25).cloned().collect();
    assert!(bad.is_empty(), "{} of {total} answers differ:\n{}", bad.len(), shown.join("\n"));
    eprintln!("{total} answers as the original's");
    assert!(total > 1000 || only.is_some());
}
