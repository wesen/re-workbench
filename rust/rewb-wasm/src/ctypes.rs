//! `binqlib/ctypes_.py`: what a C++ name tells about pointer arguments — how many argument registers a function may
//! use, and how many bytes a call may write through each pointer argument. And `macho.py: split_name`.
use std::collections::BTreeSet;

/// 'A::b(int) const' -> ('A::b', Some('int')). Operators and templates are kept whole.
pub fn split_name(readable: &str) -> (String, Option<String>) {
    let mut depth = 0i32;
    let mut start = None;
    for (i, c) in readable.char_indices() {
        if c == '<' { depth += 1 } else if c == '>' { depth -= 1 } else if c == '(' && depth <= 0 && !readable[i..].starts_with("(anonymous") {
            start = Some(i);
            break;
        }
    }
    let Some(start) = start else { return (readable.to_string(), None) };
    // Python's readable.rfind(')'): -1 when there is none, which as a slice end is the last character
    let end = readable.rfind(')').unwrap_or_else(|| readable.char_indices().last().map(|(i, _)| i).unwrap_or(0));
    let types = if end > start { readable[start + 1..end].to_string() } else { String::new() };
    (readable[..start].to_string(), Some(types))
}

/// flow.py: short — a readable name without its parameters.
pub fn short(name: &str) -> String { split_name(name).0 }

fn size_of(t: &str) -> Option<u32> {
    Some(match t {
        "bool" => 1, "short" | "unsigned short" => 2, "int" | "unsigned int" | "float" => 4,
        "long" | "unsigned long" | "long long" | "unsigned long long" | "double" => 8,
        _ => return None,
    })
}

fn whole(t: &str) -> bool {
    matches!(t, "bool" | "short" | "unsigned short" | "int" | "unsigned int" | "long" | "unsigned long" | "long long" | "unsigned long long"
        | "char" | "signed char" | "unsigned char" | "wchar_t" | "char8_t" | "char16_t" | "char32_t")
}

fn split_types(text: &str) -> Vec<String> {
    let (mut out, mut depth, mut cur) = (vec![], 0i32, String::new());
    for c in text.chars() {
        if c == '<' || c == '(' { depth += 1 }
        if c == '>' || c == ')' { depth -= 1 }
        if c == ',' && depth == 0 { out.push(cur.trim().to_string()); cur.clear() } else { cur.push(c) }
    }
    if !cur.trim().is_empty() && cur.trim() != "void" { out.push(cur.trim().to_string()) }
    out
}

/// Bytes a call may write through this type: Some(Some(n)) n bytes (0: none), Some(None) not known, None not a pointer.
fn pointee(kind: &str) -> Option<Option<u32>> {
    let kind = kind.trim();
    if !(kind.ends_with('*') || kind.ends_with('&')) { return None }
    let inner = kind[..kind.len() - 1].trim();
    if inner.ends_with("const") || inner.starts_with("const ") { return Some(Some(0)) }
    Some(size_of(inner))
}

/// (register number, bytes) for each parameter, for every way it may be passed. `None` bytes: not known;
/// `Some(None)`... is folded: the inner Option is None for "not a pointer" (Python's False).
type Place = (usize, Option<Option<u32>>);

fn places(kinds: &[String], start: usize) -> Vec<Place> {
    let mut here: BTreeSet<usize> = [start].into();
    let mut out = vec![];
    for kind in kinds {
        if kind == "..." {
            let lo = *here.iter().next().unwrap();
            for i in lo..8 { out.push((i, Some(None))) }
            break;
        }
        let size = pointee(kind);
        if size.is_some() || whole(kind) {
            // a whole number is passed in a register too, as "not a pointer" (False)
            let s = size;
            for i in &here { out.push((*i, s)) }
            here = here.iter().map(|i| i + 1).collect();
        } else if kind != "float" && kind != "double" {
            for i in &here { for n in [0, 1] { out.push((i + n, Some(None))) } }
            here = here.iter().flat_map(|i| (0..4).map(move |n| i + n)).collect();
        }
    }
    out
}

/// How many argument registers this C++ function may use, at most. None if its name doesn't tell.
pub fn registers(name: Option<&str>, arch: &str) -> Option<usize> {
    let name = name?;
    let (base, types) = split_name(name);
    let types = types?;
    if types.contains("...") { return None }
    let first = base.contains("::") as usize + (arch == "x86_64") as usize;
    places(&split_types(&types), first).iter().map(|(at, _)| at + 1).max().or(Some(first))
}

/// write_sizes(name, hidden): for register number i, the bytes a call may write (Some), or None when not known.
pub struct Sizes { found: Option<Vec<Place>>, name: Option<String> }

impl Sizes {
    pub fn size(&self, i: usize) -> Option<u32> {
        let Some(found) = &self.found else {
            return if self.name.as_deref() == Some("CFStringCreateWithCString") { Some(0) } else { None };
        };
        // options: the places for register i that are pointers (False is left out)
        let opts: Vec<Option<u32>> = found.iter().filter(|(at, n)| *at == i && n.is_some()).map(|(_, n)| n.unwrap()).collect();
        if opts.is_empty() || opts.iter().any(|o| o.is_none()) { return None }
        opts.iter().map(|o| o.unwrap()).max()
    }
}

pub fn write_sizes(name: Option<&str>, hidden: bool) -> Sizes {
    let Some(name) = name else { return Sizes { found: Some(vec![]), name: None } };
    let (base, types) = split_name(name);
    let Some(types) = types else { return Sizes { found: None, name: Some(name.to_string()) } };
    let kinds = split_types(&types);
    let trimmed = name.trim_end();
    let readonly_self = trimmed.ends_with("const") && trimmed[..trimmed.len() - 5].trim_end().ends_with(')');
    let parts: Vec<&str> = base.split("::").collect();
    let last = *parts.last().unwrap();
    let member = base.contains("::")
        && (readonly_self || last.starts_with('~') || (parts.len() >= 2 && last == parts[parts.len() - 2].split('<').next().unwrap()));
    let mut found: Vec<Place> = vec![];
    let skips: &[usize] = if hidden { &[0, 1] } else { &[0] };
    for &skip in skips {
        if skip == 1 { found.push((0, Some(None))) }
        if !member { found.extend(places(&kinds, skip)) }
        if base.contains("::") {
            found.push((skip, Some(if readonly_self { Some(0) } else { None })));
            found.extend(places(&kinds, skip + 1));
        }
    }
    Sizes { found: Some(found), name: Some(name.to_string()) }
}
