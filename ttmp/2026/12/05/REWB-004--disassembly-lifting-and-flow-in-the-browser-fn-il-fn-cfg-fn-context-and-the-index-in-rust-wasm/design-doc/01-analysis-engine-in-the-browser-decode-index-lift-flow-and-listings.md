---
Title: 'Analysis engine in the browser: decode, index, lift, flow and listings'
Ticket: REWB-004
Status: active
Topics:
    - reverse-engineering
    - rust
    - wasm
    - port
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: rust/rewb-wasm/src/x86.rs
      Note: decoding, described the way Capstone describes instructions
    - Path: rust/rewb-wasm/src/binary.rs
      Note: elf.py's names, functions, stubs, import slots and strings
    - Path: rust/rewb-wasm/src/values.rs
      Note: values.py — the hash-consed expressions
    - Path: rust/rewb-wasm/src/state.rs
      Note: state.py (and callee.py's Track) — machine state and calls
    - Path: rust/rewb-wasm/src/lift.rs
      Note: lift_x86.py — one instruction's effect on the state
    - Path: rust/rewb-wasm/src/flow.rs
      Note: flow.py — blocks, merged values, events, guards
    - Path: rust/rewb-wasm/src/callee.rs
      Note: callee.py — what a called function does with a pointer
    - Path: rust/rewb-wasm/src/index.rs
      Note: ninqlib/index.py — calls and references of a whole file
    - Path: rust/rewb-wasm/src/listing.rs
      Note: ninqlib/listing.py and the ops' answers with their evidence
    - Path: rust/rewb-wasm/src/lib.rs
      Note: rewb_ask, the C entry
    - Path: web/src/worker/ops_code.ts
      Note: the engine's ops over the analysis
    - Path: rust/rewb-wasm/tests/code.rs
      Note: the analysis against golden/code.json
    - Path: tools/golden/record_code.py
      Note: records golden/code.json from the original
ExternalSources: []
Summary: "How the original's analysis turns bytes into listings, which part of the port does what (Rust: everything that reads code; TypeScript: the engine's values and evidence), the interfaces between them, and how each step is tested against recordings of the original."
LastUpdated: 2026-12-06T00:40:00-05:00
WhatFor: "Understanding and extending the browser's code analysis (fn.il, fn.cfg, fn.context, graphs)."
WhenToUse: "Before changing rust/rewb-wasm's analysis or web/src/worker/ops_code.ts, or adding an op that reads code."
---

# Analysis engine in the browser: decode, index, lift, flow and listings

## 1. What this document covers

The original workbench (ninq, imported under `imports/epson-driver-2026-12-05/`) answers questions about the code
of a program file: "show this function as instructions, as effects, as events, as pseudo-C", "draw its control
flow", "who calls it", "which paths lead from `main` to it". These answers come from a few thousand lines of Python
(`binqlib`, `ninqlib`) built on Capstone. REWB-004 moves that work into the browser so that the presets that read
code compute their answers there instead of replaying recordings.

This document explains, in order:

1. how the original turns bytes into listings (section 2);
2. why the port puts all of that in Rust and keeps only the engine's side in TypeScript (section 3);
3. the interfaces: the C entry the Rust module exports and the ops the worker registers (section 4);
4. the property that makes an exact port hard — the order in which expressions are made — and how the port keeps
   it (section 5);
5. how every step is tested against recordings of the original (section 6);
6. the order the work was done in, what is live now, and what is left (sections 7 and 8).

Scope: x86-64 ELF files (the demo programs in `golden/bundle/state/demos/` and the toy driver in
`golden/bundle/state/toy/`). arm64 and Mach-O are not ported; an arm64 file's code questions answer "not ported",
and the bench that asks them is replayed from its recording, as before.

## 2. How the original's analysis works

The analysis is a pipeline of five stages. Each stage reads only what the previous stages produced, and each is a
module of the original with a module of the same name in the port.

### 2.1 Names and functions (`binqlib/elf.py` → `binary.rs`)

A program file is opened once. From its symbol tables, relocations, `.eh_frame` records and constructor tables
the original works out:

- `functions`: the sorted start addresses of the functions in `.text`. A function ends where the next one starts
  (assumption A3: "A function's code lies between its symbol and the next function"), or at the end of `.text`.
- `function_names` and `names`: readable names, demangled as `c++filt` would (`demangle.rs` handles the subset of
  the Itanium scheme the toy driver uses).
- `stubs` (PLT entries → imported name) and `pointer_imports` (GOT slots → imported name), so that a call through
  either is a call to `memcpy`, not to an address.
- `main`, even in a stripped program: the address `_start` loads into `rdi` (with `lea rdi, [rip + …]` or `mov`)
  before it calls `__libc_start_main`, found by decoding the first 64 bytes at the entry point.
- the readable strings of the read-only data, which listings print instead of addresses.

### 2.2 Decoding (Capstone → `x86.rs`)

Every later stage reads instructions as Capstone describes them: the text (`mnemonic`, `op_str`) and the details —
operand types and sizes, memory operands (segment, base, index, scale, displacement), the registers an
instruction reads and writes implicitly (`regs_access()`), prefixes, and groups (call, jump, return). The port
decodes with iced-x86 and an adapter that rewrites iced's description into Capstone's (section 3.2).

### 2.3 The index (`ninqlib/index.py` → `index.rs`)

A linear sweep over every function's bytes records, per function, its call sites (a direct call, a tail jump to
another function or a stub, a call through an import slot, or an indirect call) and the addresses it forms
rip-relatively. `fn.callers`, `fn.callees`, `fn.context` and the call graph (`graph.edges`, `graph.paths`) read
only the index; they do not need the deeper analysis.

### 2.4 Lifting (`binqlib/lift_x86.py` → `lift.rs`, with `values.py` and `state.py`)

To lift an instruction is to apply its effect to a *machine state*. A state (`state.rs: State`) holds, for every
register and stack slot that the function has touched, an *expression* that says where the value came from:
`arg0` is the first argument register at entry, `load32(0x4040)` is four bytes read from a global,
`result(memcpy(...))` is what a call returned. Expressions are built by `values.rs: make`, which simplifies as
it builds (constant folding, `x + 0 → x`, size changes of size changes, and so on).

`lift::flow(insn)` classifies an instruction (next, branch, jump, indirect jump, call, indirect call, return,
stop), and `lift::step(insn, state)` applies a "next" instruction and returns the memory stores it made. When the
lifter does not know an instruction it *gives up* on it: every register the instruction writes becomes
`unknown(...)`.

Calls are the hard part. After a call (`state.rs: after_call`), the registers the calling convention does not
keep are replaced by unknowns (A1), the return register by `result(call)`, and memory by a new version. A stack
variable whose address was passed to the call may have been written by it; how much, the original works out from
the callee's C++ signature (`ctypes.rs`: a `const T*` is not written, an `int*` four bytes) and, when the callee's
code is in the same file, by following the callee (`callee.rs`, section 2.5).

### 2.5 Flow (`binqlib/flow.py` → `flow.rs`; `binqlib/callee.py` → `callee.rs`)

`Flow::new(binary, address)` analyses one function:

1. **Blocks.** Recursive descent from the start address finds the basic blocks; a call to a function that never
   returns (`never_returns`: a known name such as `abort`, or a function none of whose paths returns) ends a
   block. The blocks are ordered in reverse post-order.
2. **Values.** A work-list iteration (the *fixpoint*) lifts each block from the state at its entry. Where two
   paths meet, `merge` joins their states: a register that holds different expressions on different paths becomes
   a *phi* expression, `phi(block, register)`, printed as `one of(a, b)`. After the fixpoint, phis whose inputs are
   all the same expression (or the phi itself) are dropped as trivial and the fixpoint runs again, up to four
   times. The stack offsets that calls are given (`taken`) bound the stack variables; if they change, the values
   are worked out again with the new bounds.
3. **Events.** One more pass over the blocks, from their entry states, records *events*: calls (with their
   arguments), stores through pointers, branches (with their condition), returns (with the returned value) and
   uses of strings. Everything a listing shows above the instruction level is an event.
4. **Guards.** `edge_condition(b, t)` is the condition under which control goes from block `b` to block `t`;
   `guard_edges` and `guard_conditions` answer "which conditions must hold to reach this block".

`callee.rs` answers one question for `after_call`: *what does the called function do with a pointer it is given?*
It follows the callee with a reduced state (`State::track`) whose values are only "the pointer + n", "a stack
address", or marks (`~taint`, `~frame`, ...), and records where the callee may write through the pointer, whether
it keeps or returns it, or why that cannot be told. Functions that call each other are solved together, starting
from "they do nothing" and repeating until nothing changes (`Checker::solve`).

### 2.6 Listings and answers (`ninqlib/listing.py`, `ops.py`, `ops_ui.py`, `engine.py` → `listing.rs`)

The four levels of `fn.il` are views of the flow:

- **asm**: the instructions of a linear sweep, as Capstone prints them.
- **llil**: per instruction, the registers and memory it changed, replayed through the lifter from each block's
  entry state. `test esi, esi` changes nothing visible; `jle 0x1286` prints
  `if (0 >= low32(arg1)) goto 0x1286`; `movsxd rsi, esi` prints `rsi = signed(low32(arg1))` (proto's `crc16`).
- **mlil**: the events, each as one line: `branch on 0 >= low32(arg1)`, `return ...`, `puts("pong")`.
- **hlil**: pseudo-C: the events as statements, with `L_<address>:` labels and `goto`s between blocks; no
  structuring into `if`/`while`.

`fn.cfg` is the blocks with their first event lines and instructions, and edges labelled with `edge_condition`.
`fn.info` is the name, address, size, number of blocks and whether the analysis was complete. Every answer that
used the flow also tells the engine which assumptions it rests on (A1–A6, A11–A14: `engine.py: CODE`), warns about
anything the flow could not follow, and lists the calls it relies on that could not be checked
(`Engine.rely`: "the call to f at 0x…, argument 1 (A12: …)").

## 3. Where each part lives

### 3.1 The split

| Part | Lives in | Why |
| --- | --- | --- |
| ELF names, functions, strings | Rust (`binary.rs`) | Parsing untrusted bytes; already Rust (`elf.rs`, the `object` crate) |
| Decoding | Rust (`x86.rs`) | iced-x86 is a Rust crate; tables are large and fast in wasm |
| Expressions, state, lifter, flow, callee checks | Rust | Most of the work; tight loops over expressions; must be exact |
| Index, listings, op answers and their evidence | Rust (`index.rs`, `listing.rs`) | They read the flow's expressions and text; one module answers whole questions |
| `Fn` values, ops, evidence, errors with hints | TypeScript (`ops_code.ts`) | They belong to the plan engine (values, `g.uses`, `g.apply`, `NotPorted`) |
| Function lookup by name (`bin.fn`, `bin.fns`) | TypeScript | Needs `closest` for hints and returns engine values |
| Walking the call graph (`graph.paths`) | TypeScript, over a graph from Rust | Its selections may be lambdas that only the engine can apply |

The rule is: everything that reads code is Rust; everything that is about plan values is TypeScript. The boundary
is one function call per question, carrying JSON.

Three reasons decided this:

1. **Decisions D1–D15** of the REWB-001 guide put binary analysis in Rust, and the same `.wasm` file is meant to
   be loaded later by a Go runner (through wazero). A Go runner can ask `rewb_ask` exactly the questions the
   worker asks, and gets the same answers with the same evidence, without porting any TypeScript.
2. **Exactness needs the whole chain in one place.** The text of a listing depends on the order expressions are
   made in (section 5). Splitting the pipeline between languages would make that order cross the boundary.
3. **The interface stays small.** The worker never sees an expression or a state; it sees answers.

### 3.2 The decoder: iced-x86 with a Capstone adapter

The brief asked whether iced-x86's Intel formatter can print Capstone's text. A probe (diary Step 2,
`scripts/01-decoder-probe/`) formatted every instruction of the bundled programs both ways: with formatter options
alone, 8 of 3,631 instructions differed, in two patterns (`cmp eax, -1` printed by iced as `cmp eax, 0xffffffff`;
`nop word ptr cs:[rax + rax]` printed without `cs:`). The details differed more: 249 of 3,982 instructions in seven
patterns (zeroing idioms such as `xor eax, eax` reading their register in Capstone's view, `leave` reading `rsp`,
`cmovcc` writing but not reading its destination, string instructions' implicit operands, and so on).

`x86.rs: describe` turns iced's decoding into Capstone's description: immediates printed by Capstone's rules
(`printImm`, the ImmSize table), `mov` immediates kept unsigned, the `cs:` segment re-inserted, bare `nop`, and the
access rules above. It matches all 3,982 recorded instructions on every field the original reads.

The alternative was Capstone itself compiled to wasm32. It was not needed for the bundled programs, and it would
add a C toolchain for wasm32 to the build. The adapter isolates the choice: switching decoders changes `x86.rs`
only. For programs other than the bundled ones the adapter may meet instructions it has no rule for (moffs
`movabs` forms, x87 register names, AVX); such differences would show as different listing text, and the remedy is a
recording of those programs and either more rules or Capstone-in-wasm.

## 4. Interfaces

### 4.1 The C entry (`rust/rewb-wasm/src/lib.rs`)

The module keeps one slot per open file:

```rust
pub struct Opened { pub elf: elf::Elf, pub data: Vec<u8>, pub arch: &'static str, pub binary: OnceCell<binary::Binary> }
```

`rewb_elf_open` (from REWB-001) fills a slot; the analysis's view (`Binary`, with the per-file caches the original
keeps in `notes`: flows, the never-returns and arity caches, the index, the callee checker) is made when first
asked. One new export:

```text
rewb_ask(file: u32, request_ptr: *const u8, request_len: usize) -> u32
```

The request is JSON:

| Request | Answer `value` |
| --- | --- |
| `{"op": "functions"}` | `{"functions": [[start, name or null, end]], "others": [], "text_end"}` (the answer itself, no evidence) |
| `{"op": "info", "fn": a}` | `{name, address, size, blocks, complete}` |
| `{"op": "il", "fn": a, "level": "asm" \| "llil" \| "mlil" \| "hlil"}` | asm `[{address, bytes, text}]`; llil `[{address, insn, effects}]`; mlil `[{address, kind, text}]`; hlil `[{address, text}]` |
| `{"op": "cfg", "fn": a}` | `{function, nodes: [{id, end, label, lines, asm, insns}], edges: [{from, to, label}], complete}` |
| `{"op": "context", "fn": a}` | `{function, address, calls}` |
| `{"op": "callers", "fn": a}` | `[{fn, at, kind}]` |
| `{"op": "callees", "fn": a}` | `[{name, at, kind}]` |
| `{"op": "edges"}` | `[{from, to, at, kind}]` |
| `{"op": "graph"}` | `{"nodes": [[address, name]], "edges": [[from, to, at]]}` |

Except for `functions`, the answer is `{"value", "uses", "warnings", "unchecked"}`: `uses` is the list of
assumptions the original's op passes to `g.uses(binary, …)` (or `null` when the op does not call it: `asm`,
`context`), `warnings` the texts it adds, `unchecked` the texts of the unchecked calls it relies on. Return codes:
0 the answer is in the out buffer; 2 the out buffer holds the original's error message; 4 (`NOT_PORTED`) the file
is not x86-64. Answers are written by `json.rs`, which keeps keys in the original's order (a table's columns
follow it).

### 4.2 The worker's ops (`web/src/worker/ops_code.ts`)

`ops_code.ts` is imported once by `host.ts`, like `ops_ui.ts`. It registers:

| Op | Original | Notes |
| --- | --- | --- |
| `bin.fn`, `bin.fns`, `bin.at` | `engine.py` | `Fn` values; `get_fn`'s "N copies" warning; `function`'s "No function matches … Closest: …" |
| `value.prop` | `engine.py: prop` + `ops.py: _prop_more` | a `Fn`'s `name`, `address`, `size`, `short`, `class`, `binary`; anything else goes to the engine's `prop` |
| `fn.info`, `fn.il`, `fn.cfg`, `fn.context`, `fn.callers`, `fn.callees` | `engine.py`, `ops.py`, `ops_ui.py` | one `rewbAsk` each; `fn.il` checks the level first |
| `graph.edges`, `graph.paths` | `ops.py` | one binary; a project's graph is NotPorted |
| `value.rows`, `value.logic`, `value.choose` | `engine.py`, `ops.py` | needed by `cfg`, `navigate`, `shared-cursor` |

`Fn` is `{binary: ElfBinary, address}` with `json() → {name, address}`; `engine.json()` prints any object through
its `json()` method. The function table (names and ends) is asked once per open file and kept in a `WeakMap` keyed
by the `ElfFile`. The evidence of an answer goes into the current op's `Evidence` exactly as the original's op
puts it there (`g.uses`, `warnings`, `unchecked`). `engine.ts: ASSUMPTIONS` holds the original's texts.

## 5. The property that makes exactness hard: the order expressions are made in

`values.py` keeps every expression in one pool for the whole process: two equal expressions are the same object,
and each has a `uid`, the order in which it was first made. `make` puts the operands of a commutative operation
(`add`, `mul`, `and`, `or`, `xor`, `eq`) in uid order, constants last. So whether a listing prints
`arg0 + signed(low32(arg1))` or `signed(low32(arg1)) + arg0` depends on which operand the process made first — in
this function, or in any analysis that ran earlier in the process.

The port keeps this property by making the same expressions in the same order:

- `values.rs` is one pool for the whole module (a `thread_local`), made with `SP0`, `TRUE`, `FALSE` first as
  `values.py` makes them on import; `callee.py`'s `P` is made when the first call is checked, as the original
  imports `callee.py` at that moment.
- every function that makes expressions is ported with the original's evaluation order, including Python's
  (`heap[k] = v` evaluates `v` first; arguments are evaluated left to right; a list comprehension makes its items
  in order).
- the caches are per file, as the original's are per binary, and the pool is shared by all files, as the original's
  process shares it.

Two of the original's orders are not fixed: `flow.py: _merge` and `callee.py: merge` go through a Python `set` of
register names, whose order depends on the process's string-hash seed. The port merges registers in name order.
The recording shows the effect (section 6.1): the order of the effects of some llil rows differs between seeds in
the original itself, and nothing else does.

## 6. Testing against the original

### 6.1 The recording (`tools/golden/record_code.py` → `golden/code.json`)

For each of the twelve bundled ELF files, in a fresh process, the recorder writes:

- the names and functions (`ElfBinary`: functions, function_names, names, stubs, pointer_imports, main, entry,
  text_end, strings, relative relocations);
- every instruction with Capstone's details (functions and PLT entries: 3,982);
- per function, in this order: `fn.info`, `fn.il` at the four levels, `fn.cfg`, `fn.context`, `fn.callers`,
  `fn.callees`, each as the op answers it with its evidence (assumptions, warnings, unchecked calls) or its error;
- `graph.edges` for the file.

Each file is recorded under three `PYTHONHASHSEED`s; `seeded` lists the answers that differed between seeds (74
llil answers; only the order of effects within a row).

### 6.2 The tests

- `rust/rewb-wasm/tests/code.rs`
  - `instructions_as_capstone_describes_them`: the decoder against all recorded instructions.
  - `names_as_elf_py_finds_them`: the names and functions of all twelve files.
  - `answers_as_the_original_gives_them`: from an empty pool per file (`values::reset()`), the recorder's
    questions in the recorder's order through `rewb_wasm::ask`; all 1,731 answers must equal the recording
    (seeded llil answers with each row's effects sorted). `REWB_ONLY=proto` restricts it to one file.
  - Run with `cd rust/rewb-wasm && cargo test --release --offline --test code`, or `rust/build.sh --test`.
- `web/src/test/live.test.ts`: every preset in `LIVE` runs in one worker `App` in alphabetical order and must
  match its recording (`golden/ws/<name>.json`) tile by tile: value, evidence, error, context and hash. The
  pool therefore carries over from preset to preset, as it did in the recording process.
- `web/src/test/eval.test.ts`, `app.test.ts`, …: the rest of the worker, unchanged.

## 7. Order of work

1. **Decoder probe and recording** (`f82da12`): iced vs Capstone on every instruction; the adapter; the recorder
   and `golden/code.json`. The decision on the decoder had to come first because every later stage reads its
   details.
2. **The analysis in Rust** (`62488d4`): names, expressions, state, lifter, flow, callee checks, index, listings,
   `rewb_ask`; tested against all recorded answers before the worker used it.
3. **The ops in the worker** (`36a2485`): `ops_code.ts`; eleven presets added to `LIVE`.
4. **`graph.paths`** (`dae4162`): `callgraph` added to `LIVE`.

## 8. Status and what is left

Live now (computed in the browser, matching their recordings): `agent`, `callgraph`, `cfg`, `describe`,
`first-bench`, `frames`, `il-levels`, `navigate`, `shared-cursor`, `side-by-side`, `spreadsheet`, `stream` — in
addition to the nine fmt presets that were live before.

Still replayed, and why (the first missing op per preset):

| Preset | Missing | Kind of work |
| --- | --- | --- |
| struct, crash, file-format, protocol | `types.declare` | C types (a later phase of REWB-001's plan) |
| copies, patch-diff | `bin.calls` | event patterns (`binqlib/match.py`) over the flow |
| stripped, versions, patch-diff | `bin.compare` | comparing binaries |
| annotations | `bin.stringRefs` | the index has what it needs; the bench also proposes renames (annotation layer) |
| params, strings, tour | `rows.sort`, `rows.count`, `rows.limit` | engine row ops |
| patch-verify | `patch`, `value.includes` | patching |
| project | `project.*`, `graph.paths` over a project | several binaries |
| verdicts | `value.text` | expressions as plan values |
| imports | `bin.importCalls` | the index has what it needs, but the bench reads `/usr/bin/ls`, a file of the recording machine |
| layout, sections, tour | files of the recording machine | replayed by design |

Known gaps in what is ported:

- arm64 (`lift_arm64.py`) and Mach-O: `rewb_ask` answers NOT_PORTED.
- jump tables: the original looks for them only in sections named `__text`/`__const` (Mach-O), so on ELF the
  table search never runs; it is not ported.
- the annotation layer's names for values (`Namer` with a layer) and renamed functions: no layer is applied in the
  browser yet, so listings use the file's own names.
- `listing.IDIOMS` (fragments' idioms): no bundled preset defines one.
- `_prop_more`'s hex printing of a dict's integer `at`/`address`, which goes with `_addresses_as_numbers`.

The module grew from 195 KB to 1.41 MB, almost all of it iced-x86's decoder, formatter and instruction tables,
which LTO had removed while nothing exported used them.
