//! Linux program files (ELF), read the way `binqlib/elf.py` reads them with LIEF — as far as sections and bytes go:
//! the segments to read from, and the sections `bin.sections` lists (a section header with an address and a size).
//! Symbols, functions, stubs and strings come later; until then `bin.fns` and friends stay `NotPorted`.
//!
//! The `object` crate is pinned to `read_core` + `elf` (`Cargo.toml`): its default features want a decompressor that
//! the offline registry does not have.
use object::{Object, ObjectSection, ObjectSegment};

/// One open file: what `ElfBinary.read` and `bin.sections` need.
pub struct Elf {
    /// (start, end, the bytes the file itself holds; the rest of the segment reads as zeros), as `Binary.segments`
    pub segments: Vec<(u64, u64, Vec<u8>)>,
    /// (start, end, name) of the sections the original lists: an address and a size, both non-zero
    pub sections: Vec<(u64, u64, String)>,
}

/// What opening a file gave.
pub enum Open {
    /// the file, and the architecture name binq uses ('x86_64', 'arm64')
    Ok(Elf, &'static str),
    /// an ELF for something binq does not read; LIEF's name for the machine, for the message
    OtherMachine(String),
    /// not an ELF at all
    NotElf,
}

/// `binqlib/elf.py: open_program`, the ELF half.
pub fn open(data: &[u8]) -> Open {
    let file = match object::File::parse(data) {
        Ok(f) if f.format() == object::BinaryFormat::Elf => f,
        _ => return Open::NotElf,
    };
    // elf.py: ARCHS = {'x86_64': 'X86_64', 'arm64': 'AARCH64'}; the others are refused by name
    let arch = match file.architecture() {
        object::Architecture::X86_64 | object::Architecture::X86_64_X32 => "x86_64",
        object::Architecture::Aarch64 | object::Architecture::Aarch64_Ilp32 => "arm64",
        other => return Open::OtherMachine(lief_machine(other)),
    };
    let segments = file
        .segments()
        .map(|s| {
            let content = s.data().unwrap_or(&[]);
            (s.address(), s.address().saturating_add(s.size()), content.to_vec())
        })
        .collect();
    let sections = file
        .sections()
        .filter_map(|s| {
            let (start, size) = (s.address(), s.size());
            if start == 0 || size == 0 {
                return None; // elf.py: `if s.virtual_address and s.size`
            }
            Some((start, start.saturating_add(size), String::from_utf8_lossy(s.name_bytes().unwrap_or(&[])).into_owned()))
        })
        .collect();
    Open::Ok(Elf { segments, sections }, arch)
}

impl Elf {
    /// `Binary.read`: the bytes of `[address, address + size)`, from the one segment that holds them all, zero-padded
    /// where the file is shorter than the segment; `None` when no segment does (the original's "is outside").
    pub fn read(&self, address: u64, size: u64) -> Option<Vec<u8>> {
        let end = address.checked_add(size)?;
        for (start, stop, content) in &self.segments {
            if *start <= address && end <= *stop {
                let off = (address - start) as usize;
                let mut out = vec![0u8; size as usize];
                let have = content.len().saturating_sub(off).min(size as usize);
                if have > 0 {
                    out[..have].copy_from_slice(&content[off..off + have]);
                }
                return Some(out);
            }
        }
        None
    }

    /// The sections as JSON, `[{"name", "address": "0x…", "size": n}]` — the fields `bin.sections` starts from.
    pub fn sections_json(&self) -> String {
        let mut out = String::from("[");
        for (i, (start, end, name)) in self.sections.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&format!("{{\"name\":\"{}\",\"address\":\"0x{:x}\",\"size\":{}}}", escape(name), start, end - start));
        }
        out.push(']');
        out
    }
}

/// A JSON string body: the characters JSON insists on, and control characters as \u00XX.
fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

/// LIEF's name for an ELF machine (`str(image.header.machine_type).rsplit('.', 1)[-1]`), for the message
/// "<name> is for <machine>, which binq does not read". Only the machines a person is likely to meet;
/// anything else is named as the Rust crate names it.
fn lief_machine(arch: object::Architecture) -> String {
    use object::Architecture as A;
    let name = match arch {
        A::I386 => "I386",
        A::Arm => "ARM",
        A::Riscv32 => "RISCV",
        A::Riscv64 => "RISCV",
        A::PowerPc => "PPC",
        A::PowerPc64 => "PPC64",
        A::S390x => "S390",
        A::Mips => "MIPS",
        A::Mips64 => "MIPS_RS3_LE",
        A::Sparc64 => "SPARC64",
        A::LoongArch64 => "LOONGARCH",
        _ => return format!("{:?}", arch),
    };
    name.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOLDEN: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../golden");

    /// golden/engine-sections.json's `elf`: what the original's LIEF saw, and what it read.
    #[test]
    fn as_the_original_answers() {
        let text = std::fs::read_to_string(format!("{GOLDEN}/engine-sections.json")).unwrap();
        let golden: serde_json::Value = serde_json::from_str(&text).unwrap();
        let mut bad = vec![];
        for (key, want) in golden["elf"].as_object().unwrap() {
            let data = std::fs::read(format!("{GOLDEN}/bundle/state/{key}")).unwrap();
            match open(&data) {
                Open::Ok(elf, arch) => {
                    if arch != want["arch"].as_str().unwrap() {
                        bad.push(format!("{key}: arch {arch}, expected {}", want["arch"]));
                    }
                    let got: Vec<String> = elf
                        .sections
                        .iter()
                        .map(|(s, e, n)| format!("{n} 0x{s:x} {}", e - s))
                        .collect();
                    let expect: Vec<String> = want["sections"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|s| format!("{} {} {}", s["name"].as_str().unwrap(), s["address"].as_str().unwrap(), s["size"]))
                        .collect();
                    if got != expect {
                        let first = got.iter().zip(&expect).position(|(a, b)| a != b);
                        bad.push(format!("{key}: sections differ at {first:?}: {:?} vs {:?}", got.get(first.unwrap_or(0)), expect.get(first.unwrap_or(0))));
                    }
                    let segs: Vec<String> = elf.segments.iter().map(|(s, e, c)| format!("0x{s:x} 0x{e:x} {}", c.len())).collect();
                    let wantsegs: Vec<String> = want["segments"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|s| format!("{} {} {}", s[0].as_str().unwrap(), s[1].as_str().unwrap(), s[2]))
                        .collect();
                    if segs != wantsegs {
                        bad.push(format!("{key}: segments {segs:?}, expected {wantsegs:?}"));
                    }
                    for r in want["reads"].as_array().unwrap() {
                        let at = u64::from_str_radix(r["address"].as_str().unwrap().trim_start_matches("0x"), 16).unwrap();
                        let size = r["size"].as_u64().unwrap();
                        let hex: String = elf.read(at, size).map(|d| d.iter().map(|b| format!("{b:02x}")).collect()).unwrap_or_default();
                        if hex != r["hex"].as_str().unwrap() {
                            bad.push(format!("{key}: read {at:#x}+{size} gave {hex}, expected {}", r["hex"]));
                        }
                    }
                }
                _ => bad.push(format!("{key}: not opened as an ELF")),
            }
        }
        assert!(bad.is_empty(), "{}", bad.join("\n"));
    }

    /// The refusals: a range that leaves its segment, and an address past every segment.
    #[test]
    fn refuses_what_the_original_refuses() {
        let data = std::fs::read(format!("{GOLDEN}/bundle/state/demos/fe9684b7c5a7/dwxread")).unwrap();
        let Open::Ok(elf, _) = open(&data) else { panic!("dwxread is not an ELF") };
        assert_eq!(elf.read(0x2000, 0x1000), None);
        assert_eq!(elf.read(0x14040, 4), None);
        assert_eq!(elf.read(0x1, 16).unwrap()[..4], [0x45, 0x4c, 0x46, 0x02]);
        assert_eq!(elf.read(0x4020, 65536).unwrap().len(), 65536);
    }
}
