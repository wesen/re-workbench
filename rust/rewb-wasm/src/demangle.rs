//! Readable C++ names, as `c++filt` prints them (`binqlib/elf.py: demangle_plain` runs it on every symbol name).
//!
//! A subset of the Itanium C++ ABI's mangling: nested and plain names, internal-linkage names (`L`), constructors and
//! destructors, operator names, the builtin types, pointers, references, cv-qualifiers, substitutions (`S_`, `S0_`,
//! `St`), function parameters, and the special names `TV`/`TI`/`TS`. That covers the names of the bundled program
//! files (`golden/code.json` holds `c++filt`'s answers for them). Like `c++filt`, a word it can't read is left as it
//! is; text around mangled words (a symbol version such as `@CXXABI_1.3`) is kept.

/// `c++filt` on one line: each word of identifier characters that is a mangled name, demangled.
pub fn demangle_line(text: &str) -> String {
    let mut out = String::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c == b'.';
        if word(bytes[i]) {
            let start = i;
            while i < bytes.len() && word(bytes[i]) { i += 1 }
            let w = &text[start..i];
            match demangle(w) { Some(d) => out.push_str(&d), None => out.push_str(w) }
        } else {
            let c = text[i..].chars().next().unwrap();
            out.push(c);
            i += c.len_utf8();
        }
    }
    out
}

/// One mangled name, or None.
pub fn demangle(name: &str) -> Option<String> {
    let rest = name.strip_prefix("_Z")?;
    let mut p = P { s: rest.as_bytes(), i: 0, subs: vec![], tmpl: vec![] };
    let out = p.encoding()?;
    if p.i != p.s.len() { return None }
    Some(out)
}

struct P<'a> {
    s: &'a [u8],
    i: usize,
    subs: Vec<String>,
    tmpl: Vec<String>,
}

/// A name as parsed: its text, and what a function's text needs (`const` after the parameters, a constructor's
/// class name).
struct Name { text: String, cv: String, last: String }

impl<'a> P<'a> {
    fn peek(&self) -> u8 { *self.s.get(self.i).unwrap_or(&0) }
    fn peek2(&self) -> &[u8] { &self.s[self.i.min(self.s.len())..(self.i + 2).min(self.s.len())] }
    fn eat(&mut self, c: u8) -> bool { if self.peek() == c { self.i += 1; true } else { false } }

    fn encoding(&mut self) -> Option<String> {
        if self.peek() == b'T' || (self.peek() == b'G' && self.peek2() == b"GV") { return self.special() }
        let name = self.name()?;
        if self.i >= self.s.len() || self.peek() == b'E' { return Some(name.text) }
        // template functions carry their return type first; not met in the bundled files
        let params = self.params()?;
        Some(format!("{}({}){}", name.text, params, name.cv))
    }

    fn special(&mut self) -> Option<String> {
        let two = self.peek2().to_vec();
        self.i += 2;
        let what = match two.as_slice() {
            b"TV" => "vtable for ",
            b"TI" => "typeinfo for ",
            b"TS" => "typeinfo name for ",
            b"TT" => "VTT for ",
            b"GV" => "guard variable for ",
            _ => return None,
        };
        if what.starts_with("guard") { let n = self.name()?; return Some(format!("{what}{}", n.text)) }
        Some(format!("{what}{}", self.ty()?))
    }

    fn params(&mut self) -> Option<String> {
        let mut out = vec![];
        while self.i < self.s.len() && self.peek() != b'E' {
            out.push(self.ty()?);
        }
        if out.len() == 1 && out[0] == "void" { return Some(String::new()) }
        Some(out.join(", "))
    }

    fn number(&mut self) -> Option<usize> {
        let start = self.i;
        while self.peek().is_ascii_digit() { self.i += 1 }
        std::str::from_utf8(&self.s[start..self.i]).ok()?.parse().ok()
    }

    fn source_name(&mut self) -> Option<String> {
        let n = self.number()?;
        if self.i + n > self.s.len() { return None }
        let t = std::str::from_utf8(&self.s[self.i..self.i + n]).ok()?.to_string();
        self.i += n;
        Some(if t.starts_with("_GLOBAL__N") { "(anonymous namespace)".into() } else { t })
    }

    fn operator(&mut self) -> Option<String> {
        let two = std::str::from_utf8(self.peek2()).ok()?.to_string();
        let op = match two.as_str() {
            "nw" => "new", "na" => "new[]", "dl" => "delete", "da" => "delete[]", "ps" => "+", "ng" => "-", "ad" => "&",
            "de" => "*", "co" => "~", "pl" => "+", "mi" => "-", "ml" => "*", "dv" => "/", "rm" => "%", "an" => "&",
            "or" => "|", "eo" => "^", "aS" => "=", "pL" => "+=", "mI" => "-=", "mL" => "*=", "dV" => "/=", "rM" => "%=",
            "aN" => "&=", "oR" => "|=", "eO" => "^=", "ls" => "<<", "rs" => ">>", "lS" => "<<=", "rS" => ">>=", "eq" => "==",
            "ne" => "!=", "lt" => "<", "gt" => ">", "le" => "<=", "ge" => ">=", "nt" => "!", "aa" => "&&", "oo" => "||",
            "pp" => "++", "mm" => "--", "cm" => ",", "pm" => "->*", "pt" => "->", "cl" => "()", "ix" => "[]",
            _ => return None,
        };
        self.i += 2;
        let sep = if op.chars().next().unwrap().is_ascii_alphabetic() { " " } else { "" };
        Some(format!("operator{sep}{op}"))
    }

    /// An unqualified name: a source name, a constructor or destructor (of `class`), or an operator.
    fn unqualified(&mut self, class: &str) -> Option<String> {
        let c = self.peek();
        if c.is_ascii_digit() { return self.source_name() }
        if c == b'C' && matches!(self.s.get(self.i + 1), Some(b'1'..=b'5')) { self.i += 2; return Some(class.to_string()) }
        if c == b'D' && matches!(self.s.get(self.i + 1), Some(b'0'..=b'5')) { self.i += 2; return Some(format!("~{class}")) }
        if c == b'L' { self.i += 1; return self.unqualified(class) }
        if c.is_ascii_lowercase() { return self.operator() }
        None
    }

    fn name(&mut self) -> Option<Name> {
        match self.peek() {
            b'N' => self.nested(),
            b'Z' => {
                // a local name: encoding E entity
                self.i += 1;
                let f = self.encoding()?;
                if !self.eat(b'E') { return None }
                let n = self.name()?;
                Some(Name { text: format!("{f}::{}", n.text), cv: n.cv, last: n.last })
            }
            b'S' if self.peek2() == b"St" => {
                self.i += 2;
                let u = self.unqualified("")?;
                let text = format!("std::{u}");
                let mut n = Name { text, cv: String::new(), last: u };
                if self.peek() == b'I' { let a = self.template_args()?; self.subs.push(n.text.clone()); n.text += &a }
                Some(n)
            }
            b'S' => {
                let s = self.substitution()?;
                let mut n = Name { last: s.clone(), text: s, cv: String::new() };
                if self.peek() == b'I' { let a = self.template_args()?; n.text += &a; self.subs.push(n.text.clone()) }
                Some(n)
            }
            _ => {
                let u = self.unqualified("")?;
                let mut n = Name { text: u.clone(), cv: String::new(), last: u };
                if self.peek() == b'I' { self.subs.push(n.text.clone()); let a = self.template_args()?; n.text += &a }
                Some(n)
            }
        }
    }

    fn nested(&mut self) -> Option<Name> {
        self.i += 1; // N
        let mut cv = String::new();
        loop {
            match self.peek() {
                b'K' => { self.i += 1; cv = format!("{cv} const") }
                b'V' => { self.i += 1; cv = format!("{cv} volatile") }
                b'r' => { self.i += 1 }
                _ => break,
            }
        }
        let mut parts: Vec<String> = vec![];
        let mut last = String::new();
        while !self.eat(b'E') {
            if self.i >= self.s.len() { return None }
            if self.peek() == b'S' && parts.is_empty() {
                if self.peek2() == b"St" { self.i += 2; parts.push("std".into()); continue }
                let s = self.substitution()?;
                parts.push(s.clone());
                last = s;
                continue;
            }
            if self.peek() == b'I' {
                let a = self.template_args()?;
                let whole = parts.join("::") + &a;
                parts = vec![whole.clone()];
                self.subs.push(whole);
                continue;
            }
            let class = last.split('<').next().unwrap_or("").to_string();
            let u = self.unqualified(&class)?;
            parts.push(u.clone());
            last = u;
            if self.peek() != b'E' { self.subs.push(parts.join("::")) }
        }
        Some(Name { text: parts.join("::"), cv, last })
    }

    fn substitution(&mut self) -> Option<String> {
        self.i += 1; // S
        let k = match self.peek() {
            b'_' => { self.i += 1; 0 }
            b'a' => { self.i += 1; return Some("std::allocator".into()) }
            b'b' => { self.i += 1; return Some("std::basic_string".into()) }
            b's' => { self.i += 1; return Some("std::string".into()) }
            _ => {
                let start = self.i;
                while self.peek().is_ascii_alphanumeric() && self.peek() != b'_' { self.i += 1 }
                let digits = std::str::from_utf8(&self.s[start..self.i]).ok()?;
                if !self.eat(b'_') { return None }
                usize::from_str_radix(digits, 36).ok()? + 1
            }
        };
        self.subs.get(k).cloned()
    }

    fn template_args(&mut self) -> Option<String> {
        self.i += 1; // I
        let mut args = vec![];
        while !self.eat(b'E') {
            if self.i >= self.s.len() { return None }
            if self.peek() == b'L' {
                self.i += 1;
                let t = self.ty()?;
                let neg = self.eat(b'n');
                let n = self.number()?;
                if !self.eat(b'E') { return None }
                args.push(if t == "bool" { (if n == 0 { "false" } else { "true" }).to_string() } else { format!("{}{n}", if neg { "-" } else { "" }) });
            } else {
                args.push(self.ty()?);
            }
        }
        self.tmpl = args.clone();
        let inner = args.join(", ");
        Some(if inner.ends_with('>') { format!("<{inner} >") } else { format!("<{inner}>") })
    }

    fn ty(&mut self) -> Option<String> {
        let c = self.peek();
        let builtin = match c {
            b'v' => Some("void"), b'w' => Some("wchar_t"), b'b' => Some("bool"), b'c' => Some("char"), b'a' => Some("signed char"),
            b'h' => Some("unsigned char"), b's' => Some("short"), b't' => Some("unsigned short"), b'i' => Some("int"),
            b'j' => Some("unsigned int"), b'l' => Some("long"), b'm' => Some("unsigned long"), b'x' => Some("long long"),
            b'y' => Some("unsigned long long"), b'n' => Some("__int128"), b'o' => Some("unsigned __int128"), b'f' => Some("float"),
            b'd' => Some("double"), b'e' => Some("long double"), b'g' => Some("__float128"), b'z' => Some("..."),
            _ => None,
        };
        if let Some(b) = builtin { self.i += 1; return Some(b.to_string()) }
        match c {
            b'P' | b'R' | b'O' => {
                self.i += 1;
                let inner = self.ty()?;
                let mark = match c { b'P' => "*", b'R' => "&", _ => "&&" };
                let t = if inner.ends_with(')') && inner.contains("(") && !inner.contains("(*") { format!("{inner}{mark}") } else { format!("{inner}{mark}") };
                self.subs.push(t.clone());
                Some(t)
            }
            b'K' | b'V' => {
                self.i += 1;
                let inner = self.ty()?;
                let t = format!("{inner} {}", if c == b'K' { "const" } else { "volatile" });
                self.subs.push(t.clone());
                Some(t)
            }
            b'F' => {
                self.i += 1;
                let ret = self.ty()?;
                let params = self.params()?;
                if !self.eat(b'E') { return None }
                let t = format!("{ret} ({params})");
                self.subs.push(t.clone());
                Some(t)
            }
            b'T' if self.s.get(self.i + 1) == Some(&b'_') || self.s.get(self.i + 1).is_some_and(|d| d.is_ascii_digit()) => {
                self.i += 1;
                let k = if self.eat(b'_') { 0 } else { let n = self.number()?; if !self.eat(b'_') { return None } n + 1 };
                let t = self.tmpl.get(k).cloned()?;
                self.subs.push(t.clone());
                Some(t)
            }
            b'S' => {
                if self.peek2() == b"St" {
                    let n = self.name()?;
                    self.subs.push(n.text.clone());
                    return Some(n.text)
                }
                let s = self.substitution()?;
                if self.peek() == b'I' { let a = self.template_args()?; let t = s + &a; self.subs.push(t.clone()); return Some(t) }
                Some(s)
            }
            b'N' | b'0'..=b'9' | b'Z' => {
                let n = self.name()?;
                if c != b'N' { self.subs.push(n.text.clone()) } else if !self.subs.contains(&n.text) { self.subs.push(n.text.clone()) }
                Some(n.text)
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn as_cxxfilt_prints_them() {
        for (m, want) in [
            ("_ZL12printingData", "printingData"),
            ("_ZN10CIOManager11SendCommandEPKci", "CIOManager::SendCommand(char const*, int)"),
            ("_ZN13CCFDictionary8GetValueEPKvPx", "CCFDictionary::GetValue(void const*, long long*)"),
            ("_ZN13CERCMCopyModeC1Ev", "CERCMCopyMode::CERCMCopyMode()"),
            ("_ZN13CERCMCopyModeD0Ev", "CERCMCopyMode::~CERCMCopyMode()"),
            ("_ZN20CCFMutableDictionary8SetValueEPKvx", "CCFMutableDictionary::SetValue(void const*, long long)"),
            ("_ZTI13CERCMCopyMode", "typeinfo for CERCMCopyMode"),
            ("_ZTS9CERCMBase", "typeinfo name for CERCMBase"),
            ("_ZTVN10__cxxabiv117__class_type_infoE", "vtable for __cxxabiv1::__class_type_info"),
            ("_ZdlPvm", "operator delete(void*, unsigned long)"),
            ("_ZNK3Foo3barEv", "Foo::bar() const"),
        ] {
            assert_eq!(demangle_line(m), want, "{m}");
        }
        assert_eq!(demangle_line("_ZdlPvm@CXXABI_1.3.9"), "operator delete(void*, unsigned long)@CXXABI_1.3.9");
        assert_eq!(demangle_line("puts"), "puts");
    }
}
