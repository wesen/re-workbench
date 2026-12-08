//! Answers as JSON with their keys in the order the original's dicts have them (Python's json.dumps keeps a dict's
//! order, and a table's columns follow it). serde_json's `Value` sorts keys unless `preserve_order` is on, which
//! needs a crate the offline registry does not have; this is the little that is needed instead.
use std::fmt::Write;

#[derive(Clone, Debug, PartialEq, Default)]
pub enum J {
    #[default]
    Null,
    B(bool),
    I(i128),
    S(String),
    A(Vec<J>),
    O(Vec<(String, J)>),
}

impl From<&str> for J { fn from(s: &str) -> J { J::S(s.to_string()) } }
impl From<String> for J { fn from(s: String) -> J { J::S(s) } }
impl From<&String> for J { fn from(s: &String) -> J { J::S(s.clone()) } }
impl From<bool> for J { fn from(b: bool) -> J { J::B(b) } }
impl From<u64> for J { fn from(n: u64) -> J { J::I(n as i128) } }
impl From<usize> for J { fn from(n: usize) -> J { J::I(n as i128) } }
impl From<i64> for J { fn from(n: i64) -> J { J::I(n as i128) } }
impl<T: Into<J>> From<Option<T>> for J { fn from(o: Option<T>) -> J { o.map(Into::into).unwrap_or(J::Null) } }
impl<T: Into<J>> From<Vec<T>> for J { fn from(v: Vec<T>) -> J { J::A(v.into_iter().map(Into::into).collect()) } }

/// An object, its keys in this order: `o! { "name" => value, … }` (each value goes through `J::from`).
#[macro_export]
macro_rules! o {
    ($($k:literal => $v:expr),* $(,)?) => { $crate::json::J::O(vec![$(($k.to_string(), $crate::json::J::from($v))),*]) };
}

impl J {
    pub fn write(&self, out: &mut String) {
        match self {
            J::Null => out.push_str("null"),
            J::B(b) => out.push_str(if *b { "true" } else { "false" }),
            J::I(n) => { let _ = write!(out, "{n}"); }
            J::S(s) => string(s, out),
            J::A(v) => {
                out.push('[');
                for (i, x) in v.iter().enumerate() { if i > 0 { out.push(',') } x.write(out) }
                out.push(']');
            }
            J::O(v) => {
                out.push('{');
                for (i, (k, x)) in v.iter().enumerate() { if i > 0 { out.push(',') } string(k, out); out.push(':'); x.write(out) }
                out.push('}');
            }
        }
    }

    pub fn text(&self) -> String { let mut s = String::new(); self.write(&mut s); s }

    /// For the tests: as serde_json reads it (key order is not compared there).
    pub fn value(&self) -> serde_json::Value { serde_json::from_str(&self.text()).unwrap() }
}

fn string(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => { let _ = write!(out, "\\u{:04x}", c as u32); }
            c => out.push(c),
        }
    }
    out.push('"');
}
