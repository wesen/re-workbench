//! x86-64 instructions as the original sees them. The original decodes with Capstone 5 (`binqlib/lift_x86.py`,
//! `ninqlib/index.py`) and reads more than the text: operand types and sizes, memory operands, which registers an
//! instruction reads and writes (`regs_access()`), the rep/lock prefix and the call/jump groups. This module decodes
//! with iced-x86 and describes each instruction the way Capstone does, so that the lifter can be ported line by line.
//!
//! iced's Intel formatter, with the options below, prints what Capstone prints for every instruction of the bundled
//! programs except two cases, which are done here as Capstone does them (REWB-004 diary, Step 2):
//! - immediates: Capstone prints them signed except for `mov`, `and`/`or`/`xor`, branches and a few more, and masks
//!   8-bit ones (`X86IntelInstPrinter.c: printOperand`, `printImm`);
//! - a segment prefix that 64-bit mode ignores (`cs:` in `nop word ptr cs:[rax + rax]`) is still printed.
//! `tests/code.rs` holds every instruction of the bundled programs to Capstone's recorded description
//! (`golden/code.json`).
use iced_x86::{Code, Decoder, DecoderOptions, Formatter, FormatterOutput, FormatterTextKind, Instruction, InstructionInfoFactory,
               IntelFormatter, MemorySize, Mnemonic, OpAccess, OpKind, Register};

/// Capstone's operand types (`X86_OP_REG` = 1, `X86_OP_IMM` = 2, `X86_OP_MEM` = 3).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum OpType { Reg = 1, Imm = 2, Mem = 3 }

/// One operand, as `capstone.x86.X86Op`.
#[derive(Clone, Debug)]
pub struct Op {
    pub kind: OpType,
    /// a register operand's name (`insn.reg_name(op.reg)`)
    pub reg: &'static str,
    pub imm: i64,
    /// a memory operand: segment, base and index register names ("" for none), scale and displacement
    pub segment: &'static str,
    pub base: &'static str,
    pub index: &'static str,
    pub scale: i32,
    pub disp: i64,
    /// bytes
    pub size: u8,
    /// `CS_AC_READ` = 1, `CS_AC_WRITE` = 2
    pub access: u8,
}

/// One instruction, as a Capstone `CsInsn` with details.
#[derive(Clone, Debug)]
pub struct Insn {
    pub address: u64,
    pub size: u64,
    pub bytes: Vec<u8>,
    pub mnemonic: String,
    pub op_str: String,
    pub operands: Vec<Op>,
    /// `regs_access()`: the registers read and written, implicit ones included
    pub read: Vec<&'static str>,
    pub written: Vec<&'static str>,
    /// `insn.prefix`: rep/lock, segment, operand size, address size (0 for none)
    pub prefix: [u8; 4],
    /// the CALL, JUMP and RET groups
    pub call: bool,
    pub jump: bool,
    pub ret: bool,
}

impl Insn {
    /// `f'{insn.mnemonic} {insn.op_str}'.strip()`
    pub fn text(&self) -> String {
        if self.op_str.is_empty() { self.mnemonic.clone() } else { format!("{} {}", self.mnemonic, self.op_str) }
    }
}

thread_local! {
    static FMT: std::cell::RefCell<IntelFormatter> = std::cell::RefCell::new(formatter());
    static INFO: std::cell::RefCell<InstructionInfoFactory> = std::cell::RefCell::new(InstructionInfoFactory::new());
}

fn formatter() -> IntelFormatter {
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
    f
}

/// One instruction at `address`, from the first bytes of `data`: `next(md.disasm(data, address, 1), None)`.
pub fn decode(data: &[u8], address: u64) -> Option<Insn> {
    let mut d = Decoder::with_ip(64, data, address, DecoderOptions::NONE);
    if !d.can_decode() { return None }
    let insn = d.decode();
    if insn.is_invalid() { return None }
    Some(describe(&insn, &data[..insn.len()]))
}

/// `md.disasm(data, address)` with `skipdata`: every instruction, a byte that starts none skipped (`insn.id == 0`).
pub fn sweep(data: &[u8], address: u64) -> Vec<Insn> {
    let mut out = Vec::new();
    let mut at = 0usize;
    while at < data.len() {
        match decode(&data[at..], address + at as u64) {
            Some(i) => { at += i.size as usize; out.push(i); }
            None => at += 1,
        }
    }
    out
}

/// Capstone's name for a register.
pub fn reg_name(r: Register) -> &'static str {
    use Register as R;
    macro_rules! names { ($($r:ident => $n:literal),* $(,)?) => { match r { $(R::$r => $n,)* _ => "" } } }
    names! {
        AL => "al", CL => "cl", DL => "dl", BL => "bl", AH => "ah", CH => "ch", DH => "dh", BH => "bh",
        SPL => "spl", BPL => "bpl", SIL => "sil", DIL => "dil",
        R8L => "r8b", R9L => "r9b", R10L => "r10b", R11L => "r11b", R12L => "r12b", R13L => "r13b", R14L => "r14b", R15L => "r15b",
        AX => "ax", CX => "cx", DX => "dx", BX => "bx", SP => "sp", BP => "bp", SI => "si", DI => "di",
        R8W => "r8w", R9W => "r9w", R10W => "r10w", R11W => "r11w", R12W => "r12w", R13W => "r13w", R14W => "r14w", R15W => "r15w",
        EAX => "eax", ECX => "ecx", EDX => "edx", EBX => "ebx", ESP => "esp", EBP => "ebp", ESI => "esi", EDI => "edi",
        R8D => "r8d", R9D => "r9d", R10D => "r10d", R11D => "r11d", R12D => "r12d", R13D => "r13d", R14D => "r14d", R15D => "r15d",
        RAX => "rax", RCX => "rcx", RDX => "rdx", RBX => "rbx", RSP => "rsp", RBP => "rbp", RSI => "rsi", RDI => "rdi",
        R8 => "r8", R9 => "r9", R10 => "r10", R11 => "r11", R12 => "r12", R13 => "r13", R14 => "r14", R15 => "r15",
        EIP => "eip", RIP => "rip",
        ES => "es", CS => "cs", SS => "ss", DS => "ds", FS => "fs", GS => "gs",
        XMM0 => "xmm0", XMM1 => "xmm1", XMM2 => "xmm2", XMM3 => "xmm3", XMM4 => "xmm4", XMM5 => "xmm5", XMM6 => "xmm6", XMM7 => "xmm7",
        XMM8 => "xmm8", XMM9 => "xmm9", XMM10 => "xmm10", XMM11 => "xmm11", XMM12 => "xmm12", XMM13 => "xmm13", XMM14 => "xmm14", XMM15 => "xmm15",
        YMM0 => "ymm0", YMM1 => "ymm1", YMM2 => "ymm2", YMM3 => "ymm3", YMM4 => "ymm4", YMM5 => "ymm5", YMM6 => "ymm6", YMM7 => "ymm7",
        YMM8 => "ymm8", YMM9 => "ymm9", YMM10 => "ymm10", YMM11 => "ymm11", YMM12 => "ymm12", YMM13 => "ymm13", YMM14 => "ymm14", YMM15 => "ymm15",
        ZMM0 => "zmm0", ZMM1 => "zmm1", ZMM2 => "zmm2", ZMM3 => "zmm3", ZMM4 => "zmm4", ZMM5 => "zmm5", ZMM6 => "zmm6", ZMM7 => "zmm7",
        ZMM8 => "zmm8", ZMM9 => "zmm9", ZMM10 => "zmm10", ZMM11 => "zmm11", ZMM12 => "zmm12", ZMM13 => "zmm13", ZMM14 => "zmm14", ZMM15 => "zmm15",
        ST0 => "st(0)", ST1 => "st(1)", ST2 => "st(2)", ST3 => "st(3)", ST4 => "st(4)", ST5 => "st(5)", ST6 => "st(6)", ST7 => "st(7)",
        MM0 => "mm0", MM1 => "mm1", MM2 => "mm2", MM3 => "mm3", MM4 => "mm4", MM5 => "mm5", MM6 => "mm6", MM7 => "mm7",
    }
}

fn reg_size(r: Register) -> u8 { if r == Register::None { 0 } else { r.size() as u8 } }

/// Capstone's `X86_immediate_size`: the size its table gives an instruction's immediate (0 when it is not listed).
fn table_size(insn: &Instruction, op0: u8) -> u8 {
    use Mnemonic as M;
    let name = format!("{:?}", insn.code());
    match insn.mnemonic() {
        M::Adc | M::Add | M::And | M::Cmp | M::Or | M::Sbb | M::Sub | M::Xor | M::Test | M::Mov | M::Imul => op0,
        M::Push => 8,
        M::Bt | M::Btc | M::Btr | M::Bts | M::Shld | M::Shrd | M::Rorx | M::In => 1,
        M::Rcl | M::Rcr | M::Rol | M::Ror | M::Sal | M::Sar | M::Shl | M::Shr => if name.ends_with("_1") { 0 } else { 1 },
        _ => 0,
    }
}

/// An immediate as LLVM's decoder holds it: sign-extended from the size it was encoded in (but `mov`'s own-size
/// immediates are kept as they are).
fn immediate(insn: &Instruction, i: u32) -> i64 {
    let v = insn.immediate(i);
    let mov = insn.mnemonic() == Mnemonic::Mov;
    match insn.op_kind(i) {
        OpKind::Immediate8 | OpKind::Immediate16 | OpKind::Immediate32 if mov => v as i64,
        OpKind::Immediate8 | OpKind::Immediate8_2nd => v as u8 as i8 as i64,
        OpKind::Immediate16 => v as u16 as i16 as i64,
        OpKind::Immediate32 => v as u32 as i32 as i64,
        OpKind::Immediate8to16 | OpKind::Immediate8to32 | OpKind::Immediate8to64 => (v as u8) as i8 as i64,
        OpKind::Immediate32to64 => v as u32 as i32 as i64,
        _ => v as i64,
    }
}

const HEX_THRESHOLD: i64 = 9;

/// `printImm(MI, O, imm, positive)` (Intel syntax).
fn print_imm(imm: i64, positive: bool, op1_size: u8) -> String {
    if positive {
        if imm < 0 {
            let v = match op1_size { 1 => imm & 0xff, 2 => imm & 0xffff, 4 => imm & 0xffff_ffff, _ => imm };
            format!("0x{:x}", v)
        } else if imm > HEX_THRESHOLD { format!("0x{:x}", imm) } else { format!("{}", imm) }
    } else if imm < 0 {
        if imm == i64::MIN { "0x8000000000000000".into() }
        else if imm < -HEX_THRESHOLD { format!("-0x{:x}", -imm) } else { format!("-{}", -imm) }
    } else if imm > HEX_THRESHOLD { format!("0x{:x}", imm) } else { format!("{}", imm) }
}

fn arch_mask(size: u8) -> i64 {
    match size { 1 => 0xff, 2 => 0xffff, 4 => 0xffff_ffff, _ => -1 }
}

/// An immediate operand's text and its value in the details (`printOperand`, the immediate case).
fn capstone_imm(insn: &Instruction, i: u32, op1_size: u8, opsize: u8) -> (String, i64) {
    use Mnemonic as M;
    let mut imm = immediate(insn, i);
    let imm_size = 8u8;
    if opsize == 1 { imm &= 0xff }
    let text = match insn.mnemonic() {
        M::Mov => print_imm(imm, true, op1_size),
        M::In | M::Out | M::Int => { imm &= 0xff; print_imm(imm, true, op1_size) }
        M::And | M::Or | M::Xor => {
            if !(0..=HEX_THRESHOLD).contains(&imm) { imm &= arch_mask(if opsize != 0 { opsize } else { imm_size }) }
            print_imm(imm, true, op1_size)
        }
        M::Ret | M::Retf => {
            if !(0..=HEX_THRESHOLD).contains(&imm) { imm &= 0xffff }
            print_imm(imm, true, op1_size)
        }
        _ => print_imm(imm, false, op1_size),
    };
    (text, imm)
}

struct Text(String);
impl FormatterOutput for Text {
    fn write(&mut self, text: &str, _kind: FormatterTextKind) { self.0.push_str(text) }
}

fn access(a: OpAccess) -> u8 {
    match a {
        OpAccess::None => 0,
        OpAccess::Read | OpAccess::CondRead | OpAccess::NoMemAccess => 1,
        OpAccess::Write | OpAccess::CondWrite => 2,
        OpAccess::ReadWrite | OpAccess::ReadCondWrite => 3,
    }
}

fn memory_bytes(m: MemorySize) -> u8 {
    let s = m.size();
    if s > 255 { 0 } else { s as u8 }
}

/// Describe a decoded instruction as Capstone does.
fn describe(insn: &Instruction, bytes: &[u8]) -> Insn {
    let info = INFO.with(|f| {
        let mut f = f.borrow_mut();
        let i = f.info(insn);
        let regs: Vec<(Register, OpAccess)> = i.used_registers().iter().map(|u| (u.register(), u.access())).collect();
        let ops: Vec<OpAccess> = (0..insn.op_count()).map(|k| i.op_access(k)).collect();
        (regs, ops)
    });
    let (mut used, mut op_access) = info;
    // where iced and Capstone see accesses differently: `xor eax, eax` (iced: a write, not a read), cmovcc (Capstone:
    // the destination is written, not read), leave (Capstone: rsp is read too)
    let same_regs = insn.op_count() == 2 && insn.op_kind(0) == OpKind::Register && insn.op_kind(1) == OpKind::Register
        && insn.op_register(0) == insn.op_register(1);
    if same_regs && matches!(insn.mnemonic(), Mnemonic::Xor | Mnemonic::Sub | Mnemonic::Sbb | Mnemonic::Pxor | Mnemonic::Xorps | Mnemonic::Xorpd) {
        op_access[0] = OpAccess::ReadWrite;
        op_access[1] = OpAccess::Read;
        let r = insn.op_register(0);
        used.retain(|(u, _)| u.full_register() != r.full_register());
        used.push((r, OpAccess::ReadWrite));
    }
    let cmov = format!("{:?}", insn.mnemonic()).starts_with("Cmov");
    if cmov {
        op_access[0] = OpAccess::Write;
        let (d, s) = (insn.op_register(0), if insn.op_kind(1) == OpKind::Register { insn.op_register(1) } else { Register::None });
        used.retain(|(u, _)| *u != d);
        used.push((d, OpAccess::Write));
        if s == d { used.push((s, OpAccess::Read)) }
    }
    if insn.mnemonic() == Mnemonic::Leave { used.push((Register::RSP, OpAccess::Read)) }
    // 0x90 with or without 0x66: Capstone's `nop`, no operands (iced: `xchg ax, ax` for 66 90)
    let bare_nop = matches!(insn.code(), Code::Nopw | Code::Nopd | Code::Nopq);
    if bare_nop {
        used.clear();
        op_access.clear();
    }
    let count = if bare_nop { 0 } else { insn.op_count() };
    // operands, in Capstone's form; the first one's size decides how some immediates print
    let mut operands = Vec::new();
    let mut op0 = 0u8;
    for k in 0..count {
        let kind = insn.op_kind(k);
        let acc = access(op_access[k as usize]);
        let op = match kind {
            OpKind::Register => {
                let r = insn.op_register(k);
                Op { kind: OpType::Reg, reg: reg_name(r), imm: 0, segment: "", base: "", index: "", scale: 1, disp: 0, size: reg_size(r), access: acc }
            }
            OpKind::NearBranch16 | OpKind::NearBranch32 | OpKind::NearBranch64 => {
                Op { kind: OpType::Imm, reg: "", imm: insn.near_branch_target() as i64, segment: "", base: "", index: "", scale: 1, disp: 0, size: 8, access: 0 }
            }
            OpKind::Memory | OpKind::MemorySegSI | OpKind::MemorySegESI | OpKind::MemorySegRSI | OpKind::MemorySegDI | OpKind::MemorySegEDI
            | OpKind::MemorySegRDI | OpKind::MemoryESDI | OpKind::MemoryESEDI | OpKind::MemoryESRDI => {
                let (base, index, scale, disp) = match kind {
                    OpKind::Memory => {
                        let base = insn.memory_base();
                        let disp = insn.memory_displacement64() as i64;
                        // Capstone keeps a rip-relative operand's displacement as encoded
                        let disp = if base == Register::RIP { disp.wrapping_sub(insn.next_ip() as i64) } else { disp };
                        (base, insn.memory_index(), insn.memory_index_scale() as i32, disp)
                    }
                    // string instructions: Capstone names the register the address is in
                    OpKind::MemorySegRSI => (Register::RSI, Register::None, 1, 0),
                    OpKind::MemorySegESI => (Register::ESI, Register::None, 1, 0),
                    OpKind::MemorySegSI => (Register::SI, Register::None, 1, 0),
                    OpKind::MemorySegRDI | OpKind::MemoryESRDI => (Register::RDI, Register::None, 1, 0),
                    OpKind::MemorySegEDI | OpKind::MemoryESEDI => (Register::EDI, Register::None, 1, 0),
                    _ => (Register::DI, Register::None, 1, 0),
                };
                let seg = if insn.segment_prefix() != Register::None { reg_name(insn.segment_prefix()) } else { "" };
                let mut size = memory_bytes(insn.memory_size());
                if insn.mnemonic() == Mnemonic::Lea { size = op0 }
                // a memory operand that is not read or written (lea, nop) is a read for Capstone
                let acc = if acc == 0 { 1 } else { acc };
                Op { kind: OpType::Mem, reg: "", imm: 0, segment: seg, base: reg_name(base), index: reg_name(index), scale, disp, size, access: acc }
            }
            _ => Op { kind: OpType::Imm, reg: "", imm: 0, segment: "", base: "", index: "", scale: 1, disp: 0, size: 0, access: 0 },
        };
        if k == 0 { op0 = op.size }
        operands.push(op);
    }
    // immediates: Capstone's value and size (printOperand), and its text
    let opsize = table_size(insn, op0);
    let mut imm_text = Vec::new();
    for k in 0..count {
        let kind = insn.op_kind(k);
        if matches!(kind, OpKind::Immediate8 | OpKind::Immediate8_2nd | OpKind::Immediate16 | OpKind::Immediate32 | OpKind::Immediate64
            | OpKind::Immediate8to16 | OpKind::Immediate8to32 | OpKind::Immediate8to64 | OpKind::Immediate32to64) {
            let (text, value) = capstone_imm(insn, k, op0, opsize);
            let size = if opsize > 0 { opsize } else if k > 0 { op0 } else { 8 };
            operands[k as usize] = Op { kind: OpType::Imm, reg: "", imm: value, segment: "", base: "", index: "", scale: 1, disp: 0, size, access: 0 };
            imm_text.push((k, text));
        }
    }
    // the text: iced's, with Capstone's immediates and segment prefixes
    let (mnemonic, op_str) = FMT.with(|f| {
        let mut f = f.borrow_mut();
        let mut m = Text(String::new());
        f.format_mnemonic(insn, &mut m);
        let mut parts = Vec::new();
        let n = f.operand_count(insn);
        for i in 0..n {
            let which = f.get_instruction_operand(insn, i).ok().flatten();
            if let Some(k) = which {
                if let Some((_, t)) = imm_text.iter().find(|(j, _)| *j == k) { parts.push(t.clone()); continue }
            }
            let mut t = Text(String::new());
            let _ = f.format_operand(insn, &mut t, i);
            let mut s = t.0;
            if let Some(k) = which {
                if insn.op_kind(k) == OpKind::Memory && insn.segment_prefix() != Register::None && !s.contains(':') {
                    if let Some(p) = s.find('[') { s.insert_str(p, &format!("{}:", reg_name(insn.segment_prefix()))) }
                }
            }
            parts.push(s);
        }
        (m.0, parts.join(", "))
    });
    let mnemonic = if insn.code() == Code::Mov_r64_imm64 { "movabs".to_string() } else { mnemonic };
    let (mnemonic, op_str) = if bare_nop { ("nop".to_string(), String::new()) } else { (mnemonic, op_str) };
    // registers read and written: the operands' and the implicit ones (regs_access)
    let mut read: Vec<&'static str> = Vec::new();
    let mut written: Vec<&'static str> = Vec::new();
    let push = |v: &mut Vec<&'static str>, r: &'static str| if !r.is_empty() && !v.contains(&r) { v.push(r) };
    for (r, a) in &used {
        let n = reg_name(*r);
        match a {
            OpAccess::Read | OpAccess::CondRead => push(&mut read, n),
            OpAccess::Write | OpAccess::CondWrite => push(&mut written, n),
            OpAccess::ReadWrite | OpAccess::ReadCondWrite => { push(&mut read, n); push(&mut written, n) }
            _ => {}
        }
    }
    for o in &operands {
        if o.kind == OpType::Mem {
            if !o.segment.is_empty() { push(&mut read, o.segment) }
            if !o.base.is_empty() { push(&mut read, o.base) }
            if !o.index.is_empty() { push(&mut read, o.index) }
        }
    }
    let mut prefix = [0u8; 4];
    if insn.has_lock_prefix() { prefix[0] = 0xf0 }
    if insn.has_rep_prefix() && mnemonic.starts_with("rep") { prefix[0] = 0xf3 }
    if insn.has_repne_prefix() && mnemonic.starts_with("repne") { prefix[0] = 0xf2 }
    for b in bytes {
        match b {
            0x2e | 0x36 | 0x3e | 0x26 | 0x64 | 0x65 => prefix[1] = *b,
            0x66 => prefix[2] = 0x66,
            0x67 => prefix[3] = 0x67,
            0xf0 | 0xf2 | 0xf3 => {}
            _ => break,
        }
    }
    let fc = insn.flow_control();
    use iced_x86::FlowControl as F;
    Insn {
        address: insn.ip(),
        size: insn.len() as u64,
        bytes: bytes.to_vec(),
        mnemonic,
        op_str,
        operands,
        read,
        written,
        prefix,
        call: matches!(fc, F::Call | F::IndirectCall),
        jump: matches!(fc, F::UnconditionalBranch | F::IndirectBranch | F::ConditionalBranch),
        ret: matches!(fc, F::Return),
    }
}
