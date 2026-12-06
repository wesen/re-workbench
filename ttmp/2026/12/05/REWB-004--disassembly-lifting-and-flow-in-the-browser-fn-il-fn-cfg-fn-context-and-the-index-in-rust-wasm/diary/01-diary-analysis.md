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

## Step 3: The analysis in Rust — names, expressions, state, lifter, flow, callee checks, index and listings

Phase 1 was committed as `f82da12` ("REWB-004: x86-64 decoding as Capstone describes it (iced-x86 + adapter), and
a recording of the original's analysis"). Then I ported the rest of the original's analysis to the crate, line for
line: `elf.py`'s names and functions (`binary.rs`, with a small Itanium demangler in `demangle.rs` for `c++filt`),
`values.py` (`values.rs`: the hash-consed expression pool and `make`'s simplifications), `state.py` with
`callee.py: Track` folded in (`state.rs`), `lift_x86.py` (`lift.rs`), `flow.py` (`flow.rs`), `callee.py`
(`callee.rs`), `ctypes_.py` (`ctypes.rs`), `ninqlib/index.py` (`index.rs`), and `listing.py` plus the ops' answer
shapes and evidence (`listing.rs`). One C entry, `rewb_ask(file, request)`, answers a JSON question about an open
file. The test replays the recorder's questions in its order from an empty pool, and every one of the 1,731
recorded answers (191 functions × 9 ops, plus 12 call graphs) is the original's, on the first complete run.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Phase 2 of the plan: everything below the TypeScript ops, tested against
`golden/code.json` before any preset is touched.
**Inferred user intent:** Exact answers from a Rust module that a Go runner could load too.
**Commit (code):** pending (Phase 2; the hash is in Step 4).

### What I did
- Wrote the modules above (4,449 lines of Rust, about 1.4× the Python they port). `lib.rs` keeps each open file
  as `Opened { elf, data, arch, binary: OnceCell<Binary> }`: the analysis's view is made when first asked, and
  everything the original keeps per binary (`flow_cache`, `notes['noreturn' | 'arity' | 'index' | 'checker']`)
  lives in `Binary::notes`.
- `rewb_ask(file, ptr, len)`: `{"op": "info" | "il" | "cfg" | "context" | "callers" | "callees", "fn": address,
  "level": …}`, `{"op": "edges"}`, `{"op": "functions"}`. The answer is `{value, uses, warnings, unchecked}`:
  what the op answers and what it told the engine (`g.uses`'s assumptions or null, warnings, unchecked calls).
  rc 2 is the original's error message, rc 4 (`NOT_PORTED`) an arm64 file.
- `json.rs`: a small JSON writer that keeps keys in the original's order (`o! {"name" => …}`).
- `tests/code.rs`: `names_as_elf_py_finds_them` (functions, names, stubs, GOT slots, main, entry, strings,
  relocations of all 12 files) and `answers_as_the_original_gives_them` (`values::reset()` per file, then per
  function info, asm, llil, mlil, hlil, cfg, context, callers, callees, then edges — the recorder's order; the
  `seeded` llil answers compared with each row's effects sorted).
- Crate version 0.2.0 → 0.3.0 (the worker checks it: `rewb.ts: REWB_VERSION`).

### Why
- The listings are text built from expressions whose operand order depends on creation order, so the only safe
  port is one that makes the same expressions in the same order: the same simplifications, the same evaluation
  order (Python evaluates `heap[k] = v`'s right side first; `condition()` makes `const(0)` before it looks at the
  flags), the same lazily made `P` (`callee.py` is imported on the first checked call).

### What worked
- `cargo test --release --offline --test code`: `names_as_elf_py_finds_them ... ok`, then
  `1731 answers as the original's` / `answers_as_the_original_gives_them ... ok` (0.17 s for all twelve files).
- `rust/build.sh --test`: 4 + 3 tests pass; `web`: `pnpm test` 220 passed, `pnpm typecheck` clean (the worker does
  not call the new entry yet).

### What didn't work
- `cargo build --release --offline` with `serde_json = { features = ["preserve_order"] }`:
  `error: failed to download foldhash v0.2.0` (not in the offline registry). Answers are written by `json.rs`
  instead; serde_json (no features) only parses requests.
- First compile: `error[E0425]: cannot find value R_AARCH64_RELATIV in module elf` (a typo, binary.rs) and
  `error[E0521]: borrowed data escapes outside of function` in `lift.rs` (the mnemonic, borrowed from the
  instruction, passed to `make`, which wants a `&'static str` op name); fixed with a match to static names.
- `python3 -I - <<'EOF' …` edits of `Cargo.toml` were refused by the worktree guard ("too complex to verify that
  it stays inside the worktree"); edits go through the editor tools.

### What I learned
- The first complete run matched everything, including the `callee.py` checks behind every call that is given a
  stack address (A11/A12) and the noreturn and arity caches, so the evaluation-order details collected in Steps
  1–2 were the right ones.
- The module grew from 195 KB to 1.41 MB: until now nothing exported called `x86.rs`, so LTO dropped iced-x86
  entirely; its decoder, Intel formatter and instruction-info tables are most of the growth.

### What was tricky to build
- `flow.py` keeps the flow's binary for `values.text` (`ctx`); in Rust a `View { f, b }` is the `Ctx` instead of a
  pointer back into the binary that owns the flow cache.
- `callee.py: Checker.solve` passes a `get` closure into `One.run` that adds to the table and the work list while
  the solver iterates; in Rust the closure borrows them mutably inside a block that ends before the table is read.

### What warrants a second pair of eyes
- **Two deliberate orders where the original's is random**: registers are merged in name order (`flow.py:
  _merge`, `callee.py: merge` iterate Python sets of names), and phis are tried for triviality in the order they
  were found (`_values`). The recording shows this matters only for the order of llil effects, which differs
  between seeds in the original too.
- **The pool is global to the module**, as the original's is to its process. Answers that depend on earlier
  analyses (operand order of commutative operations) can differ from a recording made after a different history.
- Jump tables are looked for only in sections named `__text`/`__const` (Mach-O names), as in the original, so on
  ELF `cases` stays empty and `_table`'s search is not ported.

### What should be done in the future
- arm64 (`lift_arm64.py`) and Mach-O, if they are wanted: `rewb_ask` answers NOT_PORTED for them now.

### Code review instructions
- Start at `listing.rs` (the ops), then `flow.rs: Flow::run/merge/block`, `state.rs: after_call`, `callee.rs`.
- `cd rust/rewb-wasm && cargo test --release --offline --test code` (`REWB_ONLY=proto` for one file).

### Technical details
- Request/answer shape: `rewb_ask(file, '{"op":"il","fn":4649,"level":"hlil"}')` (proto's `cmd_ping` at 0x1229)
  → `{"value":[{"address":"0x1229","text":"cmd_ping"},{"address":"0x1229","text":"{"},{"address":"0x1234",
  "text":"    puts(\"pong\");"},…],"uses":["A1",…],"warnings":[],"unchecked":[]}` (the value as recorded in
  `golden/code.json`, which the test holds the answer to).

## Step 4: The ops in the worker — eleven more presets compute in the browser

Phase 2 was committed as `62488d4` ("REWB-004: the original's analysis in Rust (names, expressions, state, lifter,
flow, callee checks, index, listings) behind rewb_ask"). This step is the TypeScript side: `ops_code.ts` gives the
engine `Fn` values and the ops the presets call, each asking the Rust module and putting the answer's evidence
into the engine. A survey (the scratch test of Step 1, run again and not committed) showed what was still missing
after the analysis ops existed: only `value.logic` for `navigate` and `shared-cursor`. With it, `live.test.ts`
passes for every preset in the brief's list except `struct`, plus `stream`: eleven presets went live.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Phase 3: wire the analysis into the worker's engine and add the presets to `LIVE`.
**Inferred user intent:** The benches compute in the browser, identical to the recordings.
**Commit (code):** pending (Phase 3; the hash is in Step 5).

### What I did
- `web/src/worker/ops_code.ts` (new, registered by one import in `host.ts`):
  - `Fn` (engine.py) with `json()`; a per-file table of functions from `rewbAsk({op: 'functions'})`, kept in a
    `WeakMap` by `ElfFile`.
  - `macho.py`'s `split_name`, `name_matches`, `find_functions`, `function` (with `closest` for the hint), and
    `engine.py`'s `get_fn` ("N copies of …; the largest was used").
  - Ops: `bin.fn`, `bin.fns`, `bin.at`, `fn.info`, `fn.il` (level checked here, as `listing_of` does),
    `fn.cfg`, `fn.context`, `fn.callers`, `fn.callees`, `graph.edges` (one binary; a project is NotPorted),
    `value.prop` (Fn columns `name`, `address`, `size`, `short`, `class`, `binary`, else the engine's `prop`),
    `value.rows`, `value.logic`, `value.choose`.
- `engine.ts`: `json()` prints any object with a `json()` method through it (Fn); `ASSUMPTIONS` now holds the
  original's texts for A1–A6 and A11–A14 (its three entries had different texts and no op used them).
- `rewb.ts`: `rewbAsk(file, request)`.
- `live.test.ts`: `LIVE` gains agent, cfg, describe, first-bench, frames, il-levels, navigate, shared-cursor,
  side-by-side, spreadsheet, stream; the replay example is now `copies` (missing `bin.calls`) instead of
  `first-bench`. `eval.test.ts`: the "op the worker lacks" snippet is now `refs('main')` (`bin.refs`), as
  `fns()` exists now.

### Why
- The engine glue is TypeScript because it is about plan values (Fn objects, evidence, errors with hints); the
  answers themselves come from Rust, so a Go runner can ask the same module the same questions.

### What worked
- `npx vitest run src/test/live.test.ts` with the eleven presets added: `45 passed`, 1 failed — the replay test
  that used `first-bench` as its example of a replayed bench (fixed above).
- `pnpm test`: 8 files, 242 passed (was 220); `pnpm typecheck` clean.
- The presets run in the test's order in one App, so the expression pool carries over from one preset to the next
  as in the recording process; no listing differed.

### What didn't work
- `pnpm test` after adding the presets: `FAIL src/test/eval.test.ts > the eval event and the route > does not make
  a live bench replayed when the snippet needs an op the worker lacks` — its snippet used `fns()` as an op the
  worker lacks. Fixed by asking for `refs('main')`.

### What I learned
- The survey after the analysis ops: the remaining replays are about other parts of the engine (`types.declare`
  for struct, crash, file-format and protocol; `bin.calls` for copies and patch-diff; `bin.compare`; `rows.sort`;
  `graph.paths`; machine files), not about the analysis.

### What was tricky to build
- `value.prop` is registered by `engine.ts`; `ops_code.ts` registers it again, handling `Fn` and passing anything
  else to the engine's `prop`, so `engine.ts` did not need to know about functions.

### What warrants a second pair of eyes
- `engine.json()` now calls any `json()` method. Nothing else in the worker has one today.
- `_prop_more`'s third rule (a dict's integer `at`/`address` printed as hex) is not ported: it comes with
  `_addresses_as_numbers` (comparing '0x…' with numbers), and no live preset needs either.

### What should be done in the future
- `struct` needs `types.declare`/`types.get` (C types: a later phase of REWB-001's plan).

### Code review instructions
- `web/src/worker/ops_code.ts`, then `cd web && pnpm test && pnpm typecheck`.

### Technical details
- Survey output (scratch test, after this step): `callgraph: graph.paths`; `copies: bin.calls`;
  `struct/crash/file-format/protocol: types.declare`; `params: rows.count, rows.limit, rows.sort`;
  `patch-verify: patch, value.includes`; `tour: bin.info, fn.strings, rows.sort` (+ a machine file);
  `versions: bin.compare, compare.fn, rows.concat, summary.over`; `verdicts: value.text`.

## Step 5: graph.paths — callgraph goes live too

Phase 3 was committed as `36a2485` ("REWB-004: functions and their analysis as engine ops (ops_code.ts); eleven
more presets compute in the browser"). The survey left `callgraph` missing only `graph.paths`, a breadth-first
walk over the same call graph as `graph.edges`: nearly free. Its selections may be lambdas over functions, which
the engine applies, so the walk is TypeScript and Rust gives the graph by address (`{"op": "graph"}`).

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Take presets that come nearly free with the analysis.
**Inferred user intent:** As many presets live as the analysis allows.
**Commit (code):** pending (Phase 4; the hash is in Step 6).

### What I did
- `listing.rs`: `graph_of` factored into `graph_edges` (from, to, at); `graph` answers
  `{"nodes": [[address, name]], "edges": [[from, to, at]]}`; `edges` prints from the same list.
- `ops_code.ts`: `graph.paths` (ops.py: sources and targets through `selects` — a name, `file:name`, or a lambda
  applied to a `Fn`; paths shortest first up to `max`, no longer than `depth`) and `graphBinary` shared with
  `graph.edges`.
- `LIVE` gains `callgraph`.

### Why
- The walk calls back into the engine (`g.apply` for a lambda selection), which only the worker can do.

### What worked
- `npx vitest run src/test/live.test.ts`: 48 passed (callgraph's two tests included).
- `rust/build.sh --test`: 4 + 3 tests pass (the 1,731 answers too); `pnpm test`: 244 passed; `pnpm typecheck`
  clean.

### What didn't work
- N/A.

### What I learned
- `annotations` and `imports` would also need only analysis ops (`bin.stringRefs`, `bin.importCalls`) at first
  sight, but `annotations` proposes renames through the annotation layer (`annotate`, `layer.list`) and `imports`
  reads `/usr/bin/ls` (a file of the recording machine, replayed by design), so neither comes free.

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- The path labels assume a binary's graph: a project's (`f-project`) would prefix file names and kinds
  (`[import]`, `[link]`), and stays NotPorted.

### What should be done in the future
- N/A.

### Code review instructions
- `ops_code.ts: graph.paths, selects`; `listing.rs: graph_edges, graph`.

### Technical details
- N/A.

## Step 6: Browser check, design doc, tasks and changelog

Phase 4 was committed as `dae4162` ("REWB-004: graph.paths over the call graph; the callgraph preset computes in
the browser"). Then I checked four live presets in a real browser (my own playwright-core script against my own
dev server), wrote the design doc in full, and recorded the ticket's tasks and changelog with docmgr.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Deliver the design doc, the bookkeeping, and evidence that the presets work in the page,
not only in vitest.
**Inferred user intent:** A reviewable, mergeable branch with its reasoning written down.
**Commit (code):** pending (docs only; the hash is in the final report).

### What I did
- Started `npx vite --port 5471 --strictPort --host 127.0.0.1` in `web/` (port checked free with `ss -ltn`;
  PIDs 1349009 for `npx` and 1349026 for the `vite.js` child), ran
  `/tmp/claude-1000/s/010408090922/scratchpad/rewb004-check.mjs` (il-levels, cfg, callgraph, first-bench) and
  `rewb004-check2.mjs` (il-levels: choose `dispatch` in Controls), then stopped both PIDs with `kill`.
- Wrote `design-doc/01-analysis-engine-in-the-browser-decode-index-lift-flow-and-listings.md`.
- `docmgr task add` (10 tasks) and `docmgr task check` (7 done); three `docmgr changelog update` entries.

### Why
- The vitest runs use the worker `App` directly; the page adds the bridge, RTK Query and the widgets.

### What worked
- All four presets: `replay: 0` (no replay banner), no page errors, status `6 tiles · 147 ms` (il-levels),
  `6 tiles · 190 ms` (cfg), `5 tiles · 142 ms` (callgraph), `5 tiles · 185 ms` (first-bench). The il-levels
  screenshot shows crc16's asm (`1240 test esi, esi` …) and hlil (`if (0 >= low32(arg1)) goto L_1286;`).
- Choosing `dispatch`: status `6 tiles · 80 ms · re-ran: params.function changed`, still no replay; the hlil shows
  `printf("unknown command 0x%02x…`.

### What didn't work
- A search for a playwright-core install,
  `find / -maxdepth 6 -type d -name "playwright-core" 2>/dev/null | grep node_modules | head -5`, did not finish
  within the 120 s limit and was moved to the background; I stopped it (TaskStop) and used the copy an earlier
  script already imports (`/home/manuel/.npm/_npx/420ff84f11983ee5/node_modules/playwright-core/index.mjs`).
- `kill 1349009` stopped `npx` but left the `vite.js` child (PID 1349026, parent 1) listening on 5471; a second
  `kill 1349026` stopped it (`port 5471 free`).
- `docmgr doctor --ticket REWB-004`: one warning, `unknown_topics — unknown topics value(s): port (3 docs)`. The
  topic came with the ticket's creation; adding it to `ttmp/vocabulary.yaml` is a shared-file change I left to the
  main agent.

### What I learned
- N/A.

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- The design doc's section 5 (expression order) is the part a later change is most likely to break without
  noticing: any reordering of `make` calls changes listing text; `tests/code.rs` catches it.

### What should be done in the future
- See the design doc's section 8 (what is left) and the open tasks.

### Code review instructions
- Read the design doc first, then `lib.rs: ask`, `listing.rs`, `ops_code.ts`.

### Technical details
- N/A.
