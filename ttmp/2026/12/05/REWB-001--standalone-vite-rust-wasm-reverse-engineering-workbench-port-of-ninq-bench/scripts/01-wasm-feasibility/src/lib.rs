//! Feasibility probe for REWB-001: parse an object file and disassemble one
//! function inside wasm32-unknown-unknown, with a raw pointer/length ABI so
//! no wasm-bindgen tooling is needed. The real port would use wasm-bindgen.
use iced_x86::{Decoder, DecoderOptions, FlowControl, Formatter, Instruction, IntelFormatter};
use object::{Object, ObjectSection, ObjectSymbol, SymbolKind};
use serde::Serialize;

#[derive(Serialize)]
struct Section { name: String, address: u64, size: u64, entropy: f64 }
#[derive(Serialize)]
struct Func { name: String, address: u64, size: u64 }
#[derive(Serialize)]
struct Line { address: u64, bytes: String, text: String }
#[derive(Serialize)]
struct Call { from: String, at: u64, to: String }
#[derive(Serialize)]
struct Report {
    format: String, arch: String, entry: u64,
    sections: Vec<Section>, functions: Vec<Func>,
    listing_of: String, listing: Vec<Line>, calls: Vec<Call>,
}

fn entropy(data: &[u8]) -> f64 {
    if data.is_empty() { return 0.0; }
    let mut counts = [0u64; 256];
    for &b in data { counts[b as usize] += 1; }
    let n = data.len() as f64;
    let h: f64 = counts.iter().filter(|&&c| c > 0).map(|&c| { let p = c as f64 / n; -p * p.log2() }).sum();
    (h * 1000.0).round() / 1000.0
}

pub fn analyze_bytes(data: &[u8], want: &str) -> Result<Report, String> {
    let file = object::File::parse(data).map_err(|e| e.to_string())?;
    let sections = file.sections().map(|s| Section {
        name: s.name().unwrap_or("?").to_string(), address: s.address(), size: s.size(),
        entropy: s.data().map(entropy).unwrap_or(0.0),
    }).collect();
    let mut functions: Vec<Func> = file.symbols()
        .filter(|s| s.kind() == SymbolKind::Text && s.is_definition() && s.address() != 0)
        .map(|s| Func { name: s.name().unwrap_or("?").to_string(), address: s.address(), size: s.size() })
        .collect();
    functions.sort_by_key(|f| f.address);
    let name_at = |a: u64| functions.iter().find(|f| f.address == a).map(|f| f.name.clone()).unwrap_or(format!("sub_{a:x}"));

    // one function: bytes from its section, decoded until its symbol size ends
    let f = functions.iter().find(|f| f.name == want).ok_or(format!("no function {want}"))?;
    let text = file.sections().find(|s| s.address() <= f.address && f.address < s.address() + s.size())
        .ok_or("function outside sections")?;
    let sdata = text.data().map_err(|e| e.to_string())?;
    let off = (f.address - text.address()) as usize;
    let code = &sdata[off..off + f.size as usize];
    let mut dec = Decoder::with_ip(64, code, f.address, DecoderOptions::NONE);
    let mut fmt = IntelFormatter::new();
    let (mut listing, mut calls) = (vec![], vec![]);
    let mut insn = Instruction::default();
    while dec.can_decode() {
        dec.decode_out(&mut insn);
        let mut t = String::new();
        fmt.format(&insn, &mut t);
        let start = (insn.ip() - f.address) as usize;
        let bytes = code[start..start + insn.len()].iter().map(|b| format!("{b:02x}")).collect::<String>();
        listing.push(Line { address: insn.ip(), bytes, text: t });
    }
    // whole-binary direct-call sweep (what ninqlib/index.py does with capstone)
    for g in &functions {
        if g.size == 0 { continue; }
        let Some(sec) = file.sections().find(|s| s.address() <= g.address && g.address < s.address() + s.size()) else { continue };
        let Ok(d) = sec.data() else { continue };
        let o = (g.address - sec.address()) as usize;
        let mut dec = Decoder::with_ip(64, &d[o..o + g.size as usize], g.address, DecoderOptions::NONE);
        while dec.can_decode() {
            dec.decode_out(&mut insn);
            if insn.flow_control() == FlowControl::Call && insn.is_call_near() {
                calls.push(Call { from: g.name.clone(), at: insn.ip(), to: name_at(insn.near_branch_target()) });
            }
        }
    }
    Ok(Report {
        format: format!("{:?}", file.format()), arch: format!("{:?}", file.architecture()), entry: file.entry(),
        sections, functions, listing_of: want.to_string(), listing, calls,
    })
}

// --- raw wasm ABI: alloc, analyze(ptr, len, name_ptr, name_len) -> packed (ptr << 32 | len) of JSON ---
#[no_mangle]
pub extern "C" fn rewb_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn rewb_free(ptr: *mut u8, len: usize) { drop(Vec::from_raw_parts(ptr, 0, len)); }

#[no_mangle]
pub unsafe extern "C" fn rewb_analyze(ptr: *const u8, len: usize, nptr: *const u8, nlen: usize) -> u64 {
    let data = std::slice::from_raw_parts(ptr, len);
    let name = std::str::from_utf8(std::slice::from_raw_parts(nptr, nlen)).unwrap_or("");
    let json = match analyze_bytes(data, name) {
        Ok(r) => serde_json::to_vec(&r).unwrap(),
        Err(e) => serde_json::to_vec(&serde_json::json!({ "error": e })).unwrap(),
    };
    let mut out = json.into_boxed_slice();
    let (p, n) = (out.as_mut_ptr() as u64, out.len() as u64);
    std::mem::forget(out);
    (p << 32) | n
}
