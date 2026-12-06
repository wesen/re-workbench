---
Title: 'Diary: analysis engine'
Ticket: REWB-004
Status: active
Topics:
    - reverse-engineering
    - rust
    - wasm
    - port
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T23:17:54.99973603-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: analysis engine (REWB-004)

The subagent's diary for REWB-004: porting the original's analysis (decode → index → lift → flow → listings) to
the browser. Steps are numbered; each says what was done, what failed (with the exact command and error), and
what to review.

## Step 1: Orientation — the ticket, the original's analysis code, and what the presets need

I started in a fresh worktree of the repository (branch `worktree-agent-a105c28eb183fed03`, at `c8f325e`). The
REWB-004 ticket workspace existed only in the main checkout, uncommitted, so I copied its four files (`index.md`,
`README.md`, `tasks.md`, `changelog.md`) unchanged into the worktree and created this diary and the design doc
with docmgr. Then I read the brief's references and the original's analysis code end to end.

### Prompt Context
**User prompt (verbatim):** "Make these ops compute in the browser for x86-64 ELF (the demo binaries
`golden/bundle/state/demos/*/` and the toy driver), matching the original's recorded answers exactly, so that
presets go live: likely first `struct`, `describe`, `frames`, `agent`, then `il-levels`, `navigate`,
`shared-cursor`, `side-by-side`, `spreadsheet`, `first-bench`, `cfg`. ARM64 and Mach-O are out of scope unless they
come nearly free. Decide (and record in your design doc) which parts go in Rust (decoding, index, lifting and flow
are the expected candidates: D-decisions put binary analysis in Rust, and the same .wasm can later be reused by a
Go runner through wazero) and which in TypeScript."
**Assistant interpretation:** Port `binqlib` (ELF names/functions, Capstone decoding, the x86-64 lifter, the
expression pool, machine state, flow, callee checks) and `ninqlib` (index, listings, `fn.il`, `fn.cfg`,
`fn.context`, `graph.edges`, `bin.fns`, `fn.info`, callers/callees) so that the listed presets compute in the
worker and pass `live.test.ts` against their recordings.
**Inferred user intent:** Fewer replayed presets: the workbench should analyse binaries itself, in the browser,
with answers identical to the Python original's.
**Commit (code):** N/A (reading only).

### What I did
- Read `AGENTS.md`; the REWB-001 guide sections 5–6 and decisions D1–D15; REWB-001's diary Step 22 (from the main
  checkout: Steps 20–22 are not in this worktree's copy yet).
- Read the original: `binqlib/elf.py`, `macho.py` (the `Binary` base: names, `find_functions`, `function`),
  `lifters.py`, `lift_x86.py`, `values.py`, `state.py`, `flow.py`, `callee.py`, `ctypes_.py`, parts of `engine.py`
  (`Fn`, `flow`, `uses`, `bin.fns`, `fn.info`), `ninqlib/listing.py`, `index.py`, `ops.py`, `ops_ui.py`.
- Read the port: `web/src/worker/engine.ts`, `elf.ts`, `ops_ui.ts`, `rewb.ts`, `host.ts`, `runner.ts`,
  `rust/rewb-wasm`, `web/src/test/live.test.ts`, `engine-sections.test.ts`, `tools/golden/record.py`.
- Read the scripts of the eleven target presets from their recordings.

### Why
The port must reproduce the original's text exactly, so the details that decide the text (operand order,
simplification rules, iteration orders) had to be found before choosing where each part lives.

### What worked
- The port's ops so far: `bin.open`, `bin.sections`, `bin.bytes`, `value.*` comparisons, `rows.map/where/first`.
  Everything else the target presets call is missing (not only the analysis ops: `bin.fn`, `bin.at`, `.select`,
  `.pick`, `.rows()`, …).

### What didn't work
- Appending this entry with a shell heredoc was refused by the worktree guard ("this command names git in a form
  too complex to verify"), because the text mentions the word; I write the documents with the editor tools.

### What I learned
- **The lifter leans on Capstone's details**, not only its text: operand types and sizes (`op.size`), memory
  operands (base, index, scale, disp, segment), `regs_access()` (implicit registers read and written: `give_up`
  forgets exactly those), `insn.prefix`, operand `access` flags, and instruction groups (`index.py`: CALL, JUMP).
  A decoder that only matches Capstone's text would still have to match these.
- **Expressions are hash-consed in one global pool** (`values.py: _raw`), and `uid` is the creation order in the
  whole process. Commutative operations order their operands by uid (`make`: "constants last, otherwise a fixed
  order"), so `a + b` versus `b + a` in a listing depends on which expression the process made first — including
  expressions made while analysing other functions earlier. The recordings were made by one process running all
  40 presets in order (`tools/golden/record.py`).
- **Some of the original's orders follow Python's string hashing**, which is randomised per process (and `-I`
  ignores `PYTHONHASHSEED`): `flow.py: _merge` iterates `set().union(*(x.regs …))`. That order decides the order
  phi leaves are created (so their uids) and the order of the `regs` dict after a merge, which `listing.llil`
  prints effects in (`for reg, v in s.regs.items()`). Where it shows, the recorded text is one draw of a random
  order.
- ELF names go through `c++filt` (`elf.py: demangle_plain`). The demo binaries are C (no `_Z` names); the toy
  driver has ~50 C++ names.
- The capstone Python package is 5.0.9 (`uv.lock`).

### What was tricky to build
N/A.

### What warrants a second pair of eyes
- Copying the uncommitted REWB-004 ticket files from the main checkout: if the main agent commits different
  initial files, the merge will show an add/add conflict on them (the content I copied is byte-identical).

### What should be done in the future
- Probe the decoder (iced-x86 vs Capstone) before writing any lifter code.

### Code review instructions
N/A.

### Technical details
- Target presets and the ops their scripts call (beyond what exists): `bin.fn`, `bin.fns`, `bin.at`,
  `bin.callgraph` → `graph.edges`, `fn.il` (4 levels), `fn.info`, `fn.cfg`, `fn.context` (tile context for
  `sync` listings), `fn.callers`, `fn.callees`, `rows.select`, `value.pick`, `value.rows`; `struct` also needs
  `types.declare`/`types.get` (C types, P4 in the guide).

## Step 2: The decoder probe (iced-x86 vs Capstone), and a recording of the original's analysis

The brief asked for an early probe: can iced-x86's Intel formatter be configured to print Capstone's text for every
instruction of the demo binaries? I dumped Capstone's listing of every function of the twelve bundled ELF files
through the original's own code, formatted the same bytes with iced, and compared. Options alone: 8 of 3,631
instructions differ, in two patterns. Because the lifter reads Capstone's *details* too, I then recorded those
details (and everything else the original's analysis answers per function) into a new golden file, and wrote a
Rust adapter that describes iced's decoding the way Capstone does. It matches all 3,982 recorded instructions
(functions and PLT entries) on every field the original reads.

### Prompt Context
**User prompt (verbatim):** see Step 1. The brief adds: "Probe early whether iced's Intel formatter can be
configured to produce Capstone's exact text for every instruction in the demo binaries (compare against every
recorded listing); if not, consider Capstone itself compiled to wasm. Record the probe and its result."
**Assistant interpretation:** Decide the decoder with evidence before building on it.
**Inferred user intent:** Avoid building the lifter on a decoder that cannot match the recordings.
**Commit (code):** pending (with Phase 1).

### What I did
- `scripts/01-decoder-probe/dump_capstone.py`: every instruction of every function of the bundled files, through
  `ElfBinary.functions` and `listing.asm` (3,631 instructions), run with
  `.venv-golden/bin/python -I -B dump_capstone.py <repo>` from the main checkout's golden venv (capstone 5.0.9).
- `scripts/01-decoder-probe/iced/`: the same bytes through iced-x86 1.22.0 (offline cargo cache) with
  `hex_prefix("0x")`, lower-case hex, spaces after commas and around `+`, rip-relative addresses, no branch size,
  small numbers in decimal, `MemorySizeOptions::Always`.
- `tools/golden/record_code.py` → `golden/code.json` (2.5 MB): per file, the names and functions, every
  instruction with Capstone's details, and per function `fn.info`, `fn.il` × 4, `fn.cfg`, `fn.context`,
  `fn.callers`, `fn.callees`, plus `graph.edges` — each file in a fresh process, under three `PYTHONHASHSEED`s.
- `rust/rewb-wasm/src/x86.rs` (the adapter) and `tests/code.rs` (`instructions_as_capstone_describes_them`).

### Why
- The lifter reads operand sizes, memory operands, `regs_access()` and prefixes; matching text alone is not enough.
- One process per file under fixed seeds makes the recording reproducible (`-I` ignores `PYTHONHASHSEED`, so the
  children run `-s -B -P` with a minimal environment; they read program files built from the original's sources).

### What worked
- Probe with options only: `3631 instructions, 8 differ`:
  `cmp eax, -1` (iced `cmp eax, 0xffffffff`, 2×) and `nop word ptr cs:[rax + rax]` (iced drops `cs:`, 6×).
- After the adapter: `test instructions_as_capstone_describes_them ... ok` on all 3,982 recorded instructions
  (text, size, operand types/sizes/access/regs/immediates/memory parts, `regs_access` as the lifter maps it,
  prefix[0], call/jump/ret groups).
- `seeded` in the recording: only `llil` of some functions differs between seeds, and only in the order of the
  effects of one instruction (e.g. `['rbp = rbp', 'rsp = sp']` vs `['rsp = sp', 'rbp = rbp']` at 0x1163 in
  proto) — exactly the `_merge` set order predicted in Step 1. mlil, hlil, cfg, info, context, callers, callees and
  edges are the same under every seed.
- The Python recording takes 26 s for 12 files × 3 seeds.

### What didn't work
- First run of the adapter test: `249 of 3982 instructions differ`, in seven patterns: `nop`'s memory operand
  (iced: no access; Capstone: read), `leave` (Capstone also reads rsp), `xor eax, eax` (iced treats the zeroing
  idiom as a write only), `mov eax, 0xffffffff` (LLVM keeps mov's immediate unsigned: `imm -1` vs 4294967295),
  `66 90` (iced `xchg ax, ax`, Capstone `nop`), cmovcc (Capstone: destination written, not read), `rep movsq`
  (iced's string operands have no base register). Each is now done Capstone's way in `x86.rs: describe`.
- Shell heredocs that mention the word "git" are refused by the worktree guard; files are written with the editor.

### What I learned
- Capstone's immediate rules (`X86IntelInstPrinter.c: printOperand`, `printImm`, `X86ImmSize.inc`): signed by
  default, positive for mov/and/or/xor/branches/ret, 8-bit operations masked to a byte, and the immediate's
  *detail* size comes from the ImmSize table (shifts: 1, but `sar rsi, 1` in the D1 form: the operand size, 8).
- Capstone 5's `cs_version()` reports (5, 0, 1280) for the 5.0.9 package; the C sources are in the PyPI sdist
  (13 MB for arch/X86): Capstone-in-wasm stays possible but is not needed for the bundled programs.

### What was tricky to build
- Mapping formatter operands to instruction operands (`get_instruction_operand`) so that only immediates are
  re-printed and the `cs:` prefix is put back into the memory operand's text.

### What warrants a second pair of eyes
- **Decision: iced-x86 + a Capstone adapter, not Capstone compiled to wasm.** Pure Rust, already in the offline
  cache, no C toolchain for wasm32. Exact for every instruction of the bundled programs (tested). For other
  programs the text or details may differ from Capstone where the adapter has no rule (e.g. moffs `movabs` forms,
  x87 register names, AVX). The adapter isolates this: switching to Capstone later changes `x86.rs` only.

### What should be done in the future
- If user programs show differences, add rules (or switch to Capstone-in-wasm) with a recording of those programs.

### Code review instructions
- `rust/rewb-wasm/src/x86.rs: describe`; run `cd rust/rewb-wasm && cargo test --release --offline --test code`.

### Technical details
- Regenerate the recording: `.venv-golden/bin/python -I -B tools/golden/record_code.py` (from the main checkout's
  venv; writes `golden/code.json`).
