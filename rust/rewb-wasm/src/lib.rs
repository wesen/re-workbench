//! The workbench's Rust side, as a plain wasm32 module with a C ABI (no wasm-bindgen): the worker copies bytes in
//! with `rewb_alloc`, calls a function, and reads the answer from `rewb_out_ptr`/`rewb_out_len`. P1: the codecs the
//! browser has no JavaScript for (`ninqlib/host.py: do_fmt_codec`: lzma, xz, bz2). cosplay-F: ELF files, for
//! `bin.sections` and `bin.bytes` (`binqlib/elf.py` through LIEF, as far as sections and bytes go).
//! REWB-004: the analysis of x86-64 code (`binqlib`'s elf, values, state, lift_x86, flow and callee; `ninqlib`'s
//! index and listing), asked through `rewb_ask` with a JSON request per op.
use std::cell::{OnceCell, RefCell};
use std::io::Write;

pub mod binary;
pub mod callee;
pub mod ctypes;
pub mod demangle;
pub mod elf;
pub mod flow;
pub mod index;
pub mod json;
pub mod lift;
pub mod listing;
pub mod state;
pub mod values;
pub mod x86;

/// One open file: its sections and segments, its bytes, and (made when first asked) the analysis's view of it.
pub struct Opened {
    pub elf: elf::Elf,
    pub data: Vec<u8>,
    pub arch: &'static str,
    pub binary: OnceCell<binary::Binary>,
}

impl Opened {
    pub fn new(data: &[u8]) -> Result<Opened, elf::Open> {
        match elf::open(data) {
            elf::Open::Ok(elf, arch) => Ok(Opened { elf, data: data.to_vec(), arch, binary: OnceCell::new() }),
            other => Err(other),
        }
    }

    pub fn binary(&self) -> &binary::Binary { self.binary.get_or_init(|| binary::Binary::new(&self.elf, &self.data, self.arch)) }
}

thread_local! {
    static OUT: RefCell<Vec<u8>> = RefCell::new(Vec::new());
    /// open ELF files; a handle is its index plus one, 0 is nobody's
    static FILES: RefCell<Vec<Option<Opened>>> = RefCell::new(Vec::new());
}

fn set_out(bytes: Vec<u8>) { OUT.with(|o| *o.borrow_mut() = bytes); }

/// Room for `len` bytes in the module's memory; the caller writes into it and frees it with `rewb_free`.
#[no_mangle]
pub extern "C" fn rewb_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` and `len` must come from `rewb_alloc`.
#[no_mangle]
pub unsafe extern "C" fn rewb_free(ptr: *mut u8, len: usize) { drop(Vec::from_raw_parts(ptr, 0, len.max(1))); }

#[no_mangle]
pub extern "C" fn rewb_out_ptr() -> *const u8 { OUT.with(|o| o.borrow().as_ptr()) }

#[no_mangle]
pub extern "C" fn rewb_out_len() -> usize { OUT.with(|o| o.borrow().len()) }

/// The crate's version, in the out buffer (the worker checks it loaded the module it expects).
#[no_mangle]
pub extern "C" fn rewb_version() -> u32 {
    set_out(env!("CARGO_PKG_VERSION").as_bytes().to_vec());
    0
}

pub const LZMA: u32 = 1; // lzma.decompress: .xz or .lzma (FORMAT_AUTO)
pub const XZ: u32 = 2;
pub const BZ2: u32 = 3;
pub const DECODE: u32 = 0;
pub const ENCODE: u32 = 1;

/// One codec call. Returns 0 with the bytes in the out buffer, or 1 with an error message there.
/// # Safety
/// `ptr`/`len` must name `len` readable bytes (from `rewb_alloc`).
#[no_mangle]
pub unsafe extern "C" fn rewb_codec(codec: u32, mode: u32, ptr: *const u8, len: usize, limit: usize) -> u32 {
    let data = std::slice::from_raw_parts(ptr, len);
    match codec_call(codec, mode, data, limit) {
        Ok(out) => { set_out(out); 0 }
        Err(e) => { set_out(e.into_bytes()); 1 }
    }
}

pub fn codec_call(codec: u32, mode: u32, data: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    match (codec, mode) {
        (LZMA | XZ, DECODE) => lzma_decode(data, limit),
        (BZ2, DECODE) => bz2_decode(data, limit),
        (BZ2, ENCODE) => {
            let mut enc = bzip2::write::BzEncoder::new(Vec::new(), bzip2::Compression::best());
            enc.write_all(data).map_err(|e| e.to_string())?;
            enc.finish().map_err(|e| e.to_string())
        }
        _ => Err("not available in the browser yet".into()),
    }
}

/// lzma.decompress(data), as CPython does it: one stream after another (.xz, or .lzma "alone", detected as liblzma's
/// FORMAT_AUTO does); when a later stream does not decode, what came before is the answer (leftover data is ignored).
fn lzma_decode(data: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut rest = data;
    let mut first = true;
    loop {
        match lzma_one(rest, limit.saturating_sub(out.len())) {
            Ok((part, used)) => { out.extend_from_slice(&part); rest = &rest[used..]; }
            Err(e) => { if first { return Err(e) } break }
        }
        first = false;
        if rest.is_empty() { break }
    }
    Ok(out)
}

const XZ_MAGIC: &[u8] = &[0xFD, b'7', b'z', b'X', b'Z', 0x00];

/// One stream: its bytes and how much input it used.
fn lzma_one(data: &[u8], limit: usize) -> Result<(Vec<u8>, usize), String> {
    if data.len() < 6 && XZ_MAGIC.starts_with(data) { return Err(EOF.into()) }
    let mut out = Vec::new();
    let mut cur = std::io::Cursor::new(data);              // a BufRead itself: no read-ahead, so position() is exact
    if data.starts_with(XZ_MAGIC) {
        // lzma_rs wants the stream alone (bytes after it are an error), so find where it ends first
        let end = xz_stream_end(data).unwrap_or(data.len());
        let mut one = std::io::Cursor::new(&data[..end]);
        lzma_rs::xz_decompress(&mut one, &mut out).map_err(lzma_error)?;
        if out.len() > limit { return Err(format!("more than {} MB when decompressed", limit >> 20)) }
        return Ok((out, end));
    } else {
        if !alone_header_ok(data) { return Err("Input format not supported by decoder".into()) }
        let opts = lzma_rs::decompress::Options { unpacked_size: lzma_rs::decompress::UnpackedSize::ReadFromHeader, memlimit: Some(limit.max(1 << 20)), allow_incomplete: false };
        lzma_rs::lzma_decompress_with_options(&mut cur, &mut out, &opts).map_err(lzma_error)?;
    }
    if out.len() > limit { return Err(format!("more than {} MB when decompressed", limit >> 20)) }
    Ok((out, cur.position() as usize))
}

/// Where the first .xz stream ends: its 12-byte footer (CRC32 of the next 6 bytes, the backward size, the header's
/// stream flags, then "YZ") ends on a multiple of 4. Candidates are checked by their CRC, nearest first.
fn xz_stream_end(data: &[u8]) -> Option<usize> {
    let flags = data.get(6..8)?;
    (24..=data.len()).step_by(4).find(|&p| {
        &data[p - 2..p] == b"YZ" && &data[p - 4..p - 2] == flags
            && crc32(&data[p - 8..p - 2]) == u32::from_le_bytes(data[p - 12..p - 8].try_into().unwrap())
    })
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut c = !0u32;
    for &b in bytes {
        c ^= b as u32;
        for _ in 0..8 { c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 } }
    }
    !c
}

/// liblzma's .lzma header check in FORMAT_AUTO (lzma_alone_decoder with picky = true): properties below 225, a
/// dictionary size of 2^n or 2^n + 2^(n-1), and an uncompressed size below 2^38 or unknown. Anything else is "not
/// this format".
fn alone_header_ok(data: &[u8]) -> bool {
    if data.len() < 13 { return data.is_empty() || data[0] < 225 }
    if data[0] >= 225 { return false }
    let dict = u32::from_le_bytes([data[1], data[2], data[3], data[4]]);
    if dict != u32::MAX {
        let mut d = dict.wrapping_sub(1);
        d |= d >> 2; d |= d >> 3; d |= d >> 4; d |= d >> 8; d |= d >> 16;
        if d.wrapping_add(1) != dict { return false }
    }
    let size = u64::from_le_bytes(data[5..13].try_into().unwrap());
    size == u64::MAX || size < (1u64 << 38)
}

const EOF: &str = "Compressed data ended before the end-of-stream marker was reached";

fn lzma_error(e: lzma_rs::error::Error) -> String {
    match e {
        lzma_rs::error::Error::IoError(ref io) if io.kind() == std::io::ErrorKind::UnexpectedEof => EOF.into(),
        lzma_rs::error::Error::XzError(_) | lzma_rs::error::Error::LzmaError(_) => "Corrupt input data".into(),
        other => other.to_string(),
    }
}

/// bz2.decompress(data), as CPython does it: stream after stream; leftover data that is not a stream is ignored.
fn bz2_decode(data: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut rest = data;
    let mut first = true;
    while !rest.is_empty() {
        match bz2_one(rest, limit.saturating_sub(out.len())) {
            Ok((part, used)) => { out.extend_from_slice(&part); rest = &rest[used..]; }
            Err(e) => { if first { return Err(e) } break }
        }
        first = false;
    }
    Ok(out)
}

fn bz2_one(data: &[u8], limit: usize) -> Result<(Vec<u8>, usize), String> {
    let mut d = bzip2::Decompress::new(false);
    let mut out: Vec<u8> = Vec::with_capacity(data.len().saturating_mul(4).max(4096).min(limit + 1));
    loop {
        let used = d.total_in() as usize;
        if out.len() == out.capacity() {
            if out.len() > limit { return Err(format!("more than {} MB when decompressed", limit >> 20)) }
            out.reserve(out.capacity().max(4096));
        }
        let before = (d.total_in(), d.total_out());
        let status = d.decompress_vec(&data[used..], &mut out).map_err(|_| "Invalid data stream".to_string())?;
        if status == bzip2::Status::StreamEnd { break }
        if (d.total_in(), d.total_out()) == before && out.len() < out.capacity() { return Err(EOF.into()) }
    }
    if out.len() > limit { return Err(format!("more than {} MB when decompressed", limit >> 20)) }
    Ok((out, d.total_in() as usize))
}

// --- ELF files -------------------------------------------------------------------------------------------------

/// rc of the `rewb_elf_*` calls. 0: the answer is in the out buffer. 1: no segment holds that range; the out buffer
/// holds the address (`0x…`), which the worker turns into the original's "Address 0x… is outside <name>". 2: a
/// message for the person in the out buffer. 3: the file is an ELF for a processor binq does not read; the out
/// buffer holds LIEF's name for the machine.
pub const OK: u32 = 0;
pub const OUTSIDE: u32 = 1;
pub const FAILED: u32 = 2;
pub const OTHER_MACHINE: u32 = 3;

/// Open a file's bytes as an ELF; the answer is `{"file": handle, "arch": "x86_64"}`.
/// # Safety
/// `ptr`/`len` must name `len` readable bytes (from `rewb_alloc`).
#[no_mangle]
pub unsafe extern "C" fn rewb_elf_open(ptr: *const u8, len: usize) -> u32 {
    let data = std::slice::from_raw_parts(ptr, len);
    match Opened::new(data) {
        Ok(file) => {
            let arch = file.arch;
            let handle = FILES.with(|files| {
                let mut files = files.borrow_mut();
                files.push(Some(file));
                files.len() as u32
            });
            set_out(format!("{{\"file\":{handle},\"arch\":\"{arch}\"}}").into_bytes());
            OK
        }
        Err(elf::Open::OtherMachine(machine)) => { set_out(machine.into_bytes()); OTHER_MACHINE }
        Err(_) => { set_out(b"not an ELF file".to_vec()); FAILED }
    }
}

/// The sections of an open file, as JSON: `[{"name", "address": "0x…", "size"}]`.
#[no_mangle]
pub extern "C" fn rewb_elf_sections(file: u32) -> u32 {
    FILES.with(|files| {
        let files = files.borrow();
        match files.get(file.wrapping_sub(1) as usize).and_then(|f| f.as_ref()) {
            Some(f) => { set_out(f.elf.sections_json().into_bytes()); OK }
            None => { set_out(b"that file is not open".to_vec()); FAILED }
        }
    })
}

/// The bytes of `[address, address + size)`: in the out buffer, or the address when no segment holds them.
#[no_mangle]
pub extern "C" fn rewb_elf_read(file: u32, addr_lo: u32, addr_hi: u32, size: u32) -> u32 {
    let address = (addr_hi as u64) << 32 | addr_lo as u64;
    FILES.with(|files| {
        let files = files.borrow();
        match files.get(file.wrapping_sub(1) as usize).and_then(|f| f.as_ref()) {
            Some(f) => match f.elf.read(address, size as u64) {
                Some(bytes) => { set_out(bytes); OK }
                None => { set_out(format!("0x{address:x}").into_bytes()); OUTSIDE }
            },
            None => { set_out(b"that file is not open".to_vec()); FAILED }
        }
    })
}

/// Forget an open file (the worker closes a host's files when the host is thrown away).
#[no_mangle]
pub extern "C" fn rewb_elf_close(file: u32) {
    FILES.with(|files| {
        let mut files = files.borrow_mut();
        if let Some(slot) = files.get_mut(file.wrapping_sub(1) as usize) {
            *slot = None;
        }
    });
}

// --- the analysis (REWB-004) ---------------------------------------------------------------------------------------

/// rc of `rewb_ask` when the question is about something this port does not read yet (an arm64 file): the worker
/// turns it into NotPorted, and the bench is replayed.
pub const NOT_PORTED: u32 = 4;

/// One question about an open file, as JSON: `{"op": "info" | "il" | "cfg" | "context" | "callers" | "callees",
/// "fn": address, "level": "asm" | "llil" | "mlil" | "hlil"}`, `{"op": "edges" | "graph" | "functions"}`. The answer
/// (rc 0) is `{"value", "uses", "warnings", "unchecked"}` (listing.rs: Answer), or the functions table; rc 2 is a
/// message (the original's error), rc 4 NOT_PORTED.
/// # Safety
/// `ptr`/`len` must name `len` readable bytes (from `rewb_alloc`).
#[no_mangle]
pub unsafe extern "C" fn rewb_ask(file: u32, ptr: *const u8, len: usize) -> u32 {
    let req = std::slice::from_raw_parts(ptr, len);
    let found = FILES.with(|files| {
        let files = files.borrow();
        match files.get(file.wrapping_sub(1) as usize).and_then(|f| f.as_ref()) {
            Some(f) => ask(f, req),
            None => Err((FAILED, "that file is not open".to_string())),
        }
    });
    match found {
        Ok(v) => { set_out(v.text().into_bytes()); OK }
        Err((rc, why)) => { set_out(why.into_bytes()); rc }
    }
}

/// `rewb_ask` without the C ABI (the tests ask through this).
pub fn ask(f: &Opened, req: &[u8]) -> Result<json::J, (u32, String)> {
    let req: serde_json::Value = serde_json::from_slice(req).map_err(|e| (FAILED, format!("a request that is not JSON: {e}")))?;
    if f.arch != "x86_64" { return Err((NOT_PORTED, format!("the analysis of {} code is not in the browser version yet", f.arch))) }
    let b = f.binary();
    let op = req["op"].as_str().unwrap_or("");
    let at = req["fn"].as_u64();
    let need = || at.ok_or((FAILED, format!("'{op}' needs a function address")));
    let fail = |e: String| (FAILED, e);
    let answer = match op {
        "functions" => return Ok(listing::functions(b)),
        "info" => listing::info(b, need()?).map_err(fail)?,
        "il" => listing::il(b, need()?, req["level"].as_str().unwrap_or("")).map_err(fail)?,
        "cfg" => listing::cfg(b, need()?).map_err(fail)?,
        "context" => listing::context(b, need()?),
        "callers" => listing::callers(b, need()?),
        "callees" => listing::callees(b, need()?),
        "edges" => listing::edges(b),
        "graph" => listing::graph(b),
        _ => return Err((FAILED, format!("no question '{op}'"))),
    };
    Ok(answer.json())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// golden/codec.json: what the Python original answered.
    #[test]
    fn as_the_original_answers() {
        let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../golden/codec.json")).unwrap();
        let cases: Vec<serde_json::Value> = serde_json::from_str(&text).unwrap();
        let b64 = |s: &str| base64::Engine::decode(&base64::engine::general_purpose::STANDARD, s).unwrap();
        let mut bad = vec![];
        for c in &cases {
            let codec = match c["codec"].as_str().unwrap() { "lzma" => LZMA, "xz" => XZ, "bz2" => BZ2, _ => continue };
            let mode = if c["mode"] == "decode" { DECODE } else { ENCODE };
            let got = codec_call(codec, mode, &b64(c["b64"].as_str().unwrap()), 256 << 20);
            let label = format!("{} {} {}", c["codec"], c["mode"], c["label"]);
            match (got, c["ok"].as_bool().unwrap()) {
                (Ok(o), true) if o == b64(c["out"].as_str().unwrap()) => {}
                (Err(e), false) if format!("{}: {}", c["codec"].as_str().unwrap(), e) == c["error"].as_str().unwrap() => {}
                (Err(e), _) if e == "not available in the browser yet" && codec != BZ2 && mode == ENCODE => {}
                (got, _) => bad.push(format!("{label}: got {:?}", got.map(|o| o.len()))),
            }
        }
        assert!(bad.is_empty(), "{}", bad.join("\n"));
    }
}
