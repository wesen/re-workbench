// REWB-004 decoder probe, part 2: format every instruction Capstone listed (capstone.jsonl, from dump_capstone.py)
// with iced-x86's Intel formatter, set up to look as much like Capstone as its options allow, and count the
// differences by (Capstone mnemonic, iced mnemonic).
//     CARGO_TARGET_DIR=<scratch> cargo run --release --offline -- capstone.jsonl
use iced_x86::{Decoder, DecoderOptions, Formatter, Instruction, IntelFormatter};
use std::io::BufRead;

fn hexbytes(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn main() {
    let path = std::env::args().nth(1).expect("capstone.jsonl");
    let mut f = IntelFormatter::new();
    let o = f.options_mut();
    o.set_hex_prefix("0x");
    o.set_hex_suffix("");
    o.set_uppercase_hex(false);
    o.set_space_after_operand_separator(true);
    o.set_space_between_memory_add_operators(true);
    o.set_rip_relative_addresses(true);
    o.set_show_branch_size(false);
    o.set_small_hex_numbers_in_decimal(true);
    o.set_branch_leading_zeros(false);
    o.set_leading_zeros(false);
    o.set_always_show_segment_register(false);
    o.set_memory_size_options(iced_x86::MemorySizeOptions::Always);
    let (mut total, mut bad) = (0, 0);
    let mut seen = std::collections::BTreeMap::<String, (String, String, usize)>::new();
    for line in std::io::BufReader::new(std::fs::File::open(path).unwrap()).lines() {
        let v: serde_json::Value = serde_json::from_str(&line.unwrap()).unwrap();
        let bytes = hexbytes(v["bytes"].as_str().unwrap());
        let addr = u64::from_str_radix(v["address"].as_str().unwrap().trim_start_matches("0x"), 16).unwrap();
        let mut d = Decoder::with_ip(64, &bytes, addr, DecoderOptions::NONE);
        let mut insn = Instruction::default();
        d.decode_out(&mut insn);
        let mut out = String::new();
        f.format(&insn, &mut out);
        total += 1;
        let want = v["text"].as_str().unwrap().to_string();
        if out != want {
            bad += 1;
            let key = format!("{} | {}", want.split(' ').next().unwrap(), out.split(' ').next().unwrap());
            let e = seen.entry(key).or_insert((want.clone(), out.clone(), 0));
            e.2 += 1;
        }
    }
    println!("{} instructions, {} differ", total, bad);
    for (k, (w, o, n)) in seen {
        println!("{n:5}  capstone: {w:50}  iced: {o}   [{k}]");
    }
}
