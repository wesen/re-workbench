---
Title: 'Diary: cosplay-A'
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - wasm
    - rust
    - reverse-engineering
    - binary-formats
    - architecture
    - vite
DocType: diary
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/worker/engine.ts
      Note: the plan engine the new ops register with
    - Path: repo://rust/rewb-wasm/src/lib.rs
      Note: the Rust module the ELF parsing goes in
ExternalSources: []
Summary: "cosplay-A: designing (and then porting) sections, bytes and rows so those benches compute live"
LastUpdated: 2026-12-05T16:45:00-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: cosplay-A

## Step 1: Design — sections, bytes and rows in the worker

The task is to make workspace scripts that list a binary's sections, read its bytes and pick rows compute live in the
worker instead of being replayed from their recordings. This turn is the design only: a design note, this diary
entry, a commit; no changes under `web/` or `rust/`. Before writing the note I ran the Python original in-process on
a copy of the shared state folder and recorded what it answers for 13 workspaces of that kind, so the note's test
plan is not a promise but a thing that already runs.

### Prompt Context
**User prompt (verbatim):** "The task: sections in the browser / The bench `sections` (preset
`imports/epson-driver-2026-12-05/tools/ninqlib/presets/c-sections.js`), and every script that lists a binary's
sections, reads its bytes, or filters and picks rows, cannot be computed in the worker yet: evaluating its plan stops
at an op the worker does not have (`NotPorted`, guide §17.4), and such a bench is replayed from its recording. / Make
scripts like these compute live in the worker, as the original computes them, for the demo binaries (`demo:dwx`,
`demo:proto`, `demo:proto-stripped`, `demo:shapes`, `demo:libtlv`, `demo:libtlv@2.4.0`, `demo:libtlv@2.4.1`):
`bin(path)`, `.sections()`, `.bytes(address, size)`; on rows: `.where(fn)`, `.first()`, `.select(fn)`, `.run()`;
inside the functions: property reads, `===` and `>`. / Object-file parsing goes in Rust, in `rust/rewb-wasm` (the
crate the worker already loads through `web/src/worker/rewb.ts`). The ops, rows and values are TypeScript in the
worker, following the original (`binqlib/engine.py`, `ninqlib/ops_ui.py` and what they call). / … / **Now: turn 1,
design** — Write the design note, at most 800 words: what you will build and in which files; the inputs you support;
how you will test it against the original (which answers you will record, and how); the significant decisions with
their simplest alternative; and what you leave out. Then your diary step, a commit, and stop."
**Assistant interpretation:** Design (not implement) the port of the sections/bytes/rows ops plus the Rust ELF
parsing, and record from the original the answers the later test will compare with.
**Inferred user intent:** A reviewer reads the note before any code is written; the recorded answers make the
implementation's correctness checkable against the original rather than against my own expectations.
**Commit (code):** see Step 2 (this step's commit is recorded there).

### What I did

- Read `AGENTS.md`, the ticket (`index.md`, `tasks.md`), the parts of the intern guide that decide this
  (§4, §5.1–5.4, §17.3–17.5), and the code on both sides: `imports/…/binqlib/engine.py` (`bin.open`, the `rows.*`
  and `value.*` ops, `Evidence`, `engine.py:node`), `imports/…/ninqlib/ops_ui.py` (`bin.sections`, `bin.bytes`,
  `entropy`, `kind_of`), `imports/…/binqlib/elf.py` and `macho.py` (`read`, `sections`, `segments`), and in the port
  `web/src/worker/engine.ts`, `host.ts`, `vfs.ts`, `runner.ts`, `app.ts`, `rewb.ts`, `pyjson.ts`, `sources.ts`, the
  vitest helpers and the existing tests.
- Copied the shared state folder to `build/ninq-state` (twice, actually: the first copy could not be written to,
  see below) and ran the original on it.
- Wrote and ran `scripts/06-cosplay-A-sections/01-record-sections-oracle.py`: it starts `server.App` in-process and
  records `App.run(name)` for 13 workspaces (the `sections` preset verbatim for `demo:dwx` and `demo:libtlv` at 64
  and 4096 bytes, a where/first/select/run/bytes script for each of the seven demos, a failing-tiles case and a
  count case). 13 cases, 0 failures.
- Wrote the design note, `design-doc/04-cosplay-A-design.md` (797 words).

### Why

The recorded answers are the specification (AGENTS.md: the port is tested against recordings of the original). They
also settled three questions I would otherwise have guessed at, listed under "What I learned".

### What worked

- Running the original in-process as `01-record-eval-oracle.py` (cosplay round 1) does: `host.DEMOS.update(...)`,
  `server.App(config)`, `app.create(name, source=...)`, `app.run(name, force=True)`.
- The demos already exist in the copied state folder, so `demos.build()` builds nothing (its folder name is a hash of
  the sources and flags only, `fe9684b7c5a7`, the same one `golden/bundle/` uses).
- The `sections` preset can be pointed at a demo by adding `params: { file: 'demo:dwx', bytes: 4096 }` next to
  `layout` inside its `.state({…})` — no surgery on the script's body, so the recording is of the real preset.

### What didn't work

1. `cp -a … build/ninq-state` failed: `cp: cannot create directory 'build/ninq-state': No such file or directory`
   (`build/` does not exist in a fresh worktree). Fixed with `mkdir -p build` first. The copy also arrived read-only
   (`drwxr-xr-x` from the shared folder) → `chmod -R u+w build/ninq-state`.
2. The recorder crashed with `ModuleNotFoundError: No module named 'ninqlib'` although it does
   `sys.path.insert(0, str(ORIGINAL / 'tools'))`: `REPO = Path(sys.argv[1])` was the relative `.`, and `os.chdir`
   (the original resolves some paths from its own root) made the relative `ORIGINAL` point somewhere else. Fixed by
   resolving `sys.argv[1]`.
3. `toy.build(STATE)` failed with `PermissionError: … build/ninq-state/toy/64e1b5a58014`: the toy's folder name is a
   hash that includes the compiler paths (`toy.py: key = sha256(sources + flags + [cc, cxx])`), so a different
   machine wants a new folder and tries to build; the shared copy has `aa735d6cbed0`. No case needs the toy driver
   (they all read `demo:` files), so the recorder builds the demos only and passes `swaps = {}`. A bench that reads
   `epson:…` would need the toy built with this machine's compiler; that is a recording-machine difference, not a
   port question.
4. The first recording of the "failing tiles" case recorded the *old* script: `app.create` does nothing when the
   workspace exists, and the workspace had been written by an earlier run of the same script. Fixed by deleting
   `workspaces/<name>.js` before `create`. The symptom was a `problem` for a line the new source no longer had
   (`A Value has no method select()`).

### What I learned

- **Entropy is a Python float and the tile hash sees it.** `sections` rows carry `entropy` from
  `ops_ui.py:entropy()`, which returns `0.0` for an empty section (`.bss`) and `-0.0` for a section of one repeated
  byte; `json.dumps` writes `0.0` and `-0.0`, and `bench.py` hashes the tile value. The recorded answers contain six
  `-0.0` and eleven `0.0`, so a JS number (which cannot tell `0.0`/`-0.0` from `0`) hashes differently. The note
  therefore plans a `PyFloat` marker in `pyjson.ts`.
- **`bin.bytes` on `.rodata` of a demo fails.** The `sections` preset with `demo:dwx` and 4096 bytes answers
  `error: "Address 0x2000 is outside dwxread"`: `Binary.read` needs the whole range inside one `PT_LOAD` segment,
  and `.rodata`'s segment is shorter than 4096 bytes. The error is part of the answer to reproduce, message included.
- The failing-tile messages are `Expected at least 1 row, found 0`, `There is no 'nope' here` and
  `Address 0xffffff is outside dwxread`.
- Adding a crate is not possible offline: `cargo add object --offline` → `error: no matching package named 'ruzstd'
  found … required by package 'object v0.39.1'`; `cargo add sha2 --offline` fails the same way
  (`block-buffer "^0.12" … digest "^0.11"`). So the ELF parser and `sha256` are written by hand in the crate.
- `cargo`/`wasm32` work: `rust/build.sh --test` passes and rewrites `web/src/worker/wasm/rewb_wasm.wasm` (165252
  bytes).
- The `hex` tile's title (`.rodata @ 0x2000`) comes from `ui.selected('ribbon', …first().run())`, i.e. from a plan
  the *script* runs through the door (`do_run`), not from a tile: a NotPorted there makes the whole script fail and
  the bench empty — which is why `sections` replays today.

### What was tricky to build

Not the port, yet: the tricky part is knowing which of the original's behaviours are observable. Two of them are
easy to miss — the float-ness of `entropy`, and the fact that a plan error inside `.run()` in the script surfaces as
a script `problem` (with the door's message **and hint**), while the same error inside a tile surfaces as the tile's
`error` (message only). The note keeps the message and drops the hint in both, and says so.

### What warrants a second pair of eyes

1. `PyFloat` (a `Number` subclass) travelling in a tile value: it keeps `JSON.stringify` (the wire) and
   `structuredClone` (postMessage) intact, but the page then holds a `Number` object where it expects `0`. If that is
   judged too clever, the alternative is to hash a marked copy and hand the page plain numbers — one more pass over
   the value in `Runner.evaluate`.
2. `bin.open` returning a ready `Bin` rather than the original's file/`.arch()` pair.
3. The test's hash comparison: `live.test.ts` re-hashes a recorded tile when the recording names a path
   (`hashOf(asHere(gt))`), which *loses* float formatting (`0.0` → `0`). For these benches the hash inputs contain no
   path, so I plan to compare with the recorded `hash` directly — worth confirming that is the intended reading of
   "gives the tiles the original gives (… and hash)".

### What should be done in the future

- The recorder should be the thing that also refreshes `golden/sections.json` whenever `ops_ui.py` changes.
- `App.run` on a workspace whose name is new but whose script is a preset's: a small helper would make the
  "the same script, another parameter" case (here: 2 files × 2 sizes) a loop rather than string surgery on
  `.state({`.

### Code review instructions

Start with `design-doc/04-cosplay-A-design.md` (797 words) and the recorder
`scripts/06-cosplay-A-sections/01-record-sections-oracle.py`; then run it as the brief says
(`PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I … <repo> build/ninq-state /tmp/sections.json`) and read the
answers it prints. Nothing under `web/` or `rust/` changed in this turn.

### Technical details

- Command that recorded the answers (0 failures, 13 cases):
  `PATH=/home/manuel/code/wesen/2026-12-05--re-workbench-shared/ccshim:$PATH /home/manuel/code/wesen/2026-12-05--re-workbench-shared/venv/bin/python -I ttmp/2026/12/05/REWB-001--*/scripts/06-cosplay-A-sections/01-record-sections-oracle.py . build/ninq-state /tmp/ca/sections.json`
- Cases: `A-sections-{dwx,libtlv}-{64,4096}` (the preset), `A-rows-<demo>` for the seven demos, `A-rows-none`,
  `A-rows-count`.
- `rust/build.sh --test`: `test tests::as_the_original_answers ... ok`.

## Step 2: The review, and the ELF64 parser in rust/rewb-wasm

Step 1 was committed as `520a1ad` (design note, the recorder and its 13 recorded answers). The review asked for
`PyFloat` to leave tile values, for `engine.py`'s `json()` guard, for the size clamp, and to cut `value.logic`,
`sha256` and the toy driver. I checked the three claims I could check against the original before acting: `3.0`
appears three times in my own recording (`.eh_frame_hdr` of proto, proto-stripped, shapes), a tile whose plan is
`bin(path)` answers `A ElfFile has no printed form`, and `b.bytes('0x1000', 100000)` fails with
`Address 0x1000 is outside dwxread` — i.e. it reads 65536 bytes, it does not refuse the size. All three accepted; the
cuts accepted too (they are outside the brief's list). This step is the Rust side: `rust/rewb-wasm/src/elf.rs`.

### Prompt Context
**User prompt (verbatim):** see Step 1 (turn 2 is the review quoted at the top of this step's work).
**Assistant interpretation:** Revise the note with a "Revision after review" section, then implement it.
**Inferred user intent:** a review that survives the original's own answers, and an implementation that matches them.
**Commit (code):** see Step 4.

### What I did

- `rust/rewb-wasm/src/elf.rs`: ELF64 header, section headers (name from `.shstrtab`, extended numbering), `PT_LOAD`
  segments, and `Loaded::read` — macho.py's rule that the whole range must be inside one segment, with the tail padded
  with zeros to `p_memsz`. Handles are indexes into a thread-local file table.
- `rust/rewb-wasm/src/lib.rs`: the C ABI `rewb_open` (handle plus `{"arch","sections":[{"name","address","size"}]}` in
  the out buffer, or 0 and why), `rewb_read` (address as hexadecimal text), `rewb_reset`.
- A Rust test, `sections_as_the_original_answers`, that reads `golden/sections.json` and checks `.text` of
  `demo:dwx` at the recorded address and size, the 64 bytes at it against the recorded `hex`, and that `0xffffff` is
  outside every segment.

### Why

The parse belongs in Rust (the brief says so) and `object` cannot be added offline, so it is the few fields elf.py
actually reads.

### What worked

- `cargo test --release` → `2 passed` (`as_the_original_answers`, `sections_as_the_original_answers`);
  `rust/build.sh --test` rebuilds `web/src/worker/wasm/rewb_wasm.wasm` (178677 bytes at that point).

### What didn't work

- First `cargo test` run:
  `error[E0308]: mismatched types --> src/elf.rs:87:41 … let to = off.saturating_add(len).min(data.len()).max(from); expected usize, found u64`
  (the name table's size is a `u64`) — fixed with `len as usize`. Same run: `error[E0425]: cannot find function
  parse in this scope` in the test — fixed with `use crate::elf::parse;`.
- My first draft of the module had leftovers from two attempts at the string table (an unused `sh0` closure and a
  `strings_at` closure); I rewrote the module instead of patching it. The commit has the clean one.

### What I learned

- `rewb_open` must put the section table in the out buffer *before* returning the handle: the first version only
  returned the handle, so `rewbOpen` parsed whatever the buffer held from before (the version string) and the bench
  failed with `binq problem: SyntaxError: Unexpected non-whitespace character after JSON at position 3 (line 1
  column 4)`. One call answers both (handle and table): no second `rewb_sections` entry point.

### What was tricky to build

Telling "not a file this port reads" (NotPorted: the bench replays) from "an address outside the file" (the original's
refusal, an answer): the ABI returns codes 0/1/2/3 and TypeScript names the error, so the message text stays in one
place (ops.ts, ops_ui.ts) where the original's wording is visible.

### What warrants a second pair of eyes

The ELF edge cases I chose not to handle: `p_filesz > p_memsz`, a `sh_offset` past the end (clamped to an empty
name), and a section whose name is not UTF-8 (`from_utf8_lossy`). None can occur in the seven demos.

### What should be done in the future

The remaining whole-binary ops (`bin.fns`, `bin.info`) can hang off the same `Loaded`.

### Code review instructions

`rust/rewb-wasm/src/elf.rs` top to bottom (parse → read → the three ABI functions in lib.rs → the test), then
`web/src/worker/rewb.ts`.

### Technical details

- Codes: `rewb_open` 0 = error/handle; `rewb_read` 0 ok, 1 no such handle, 2 address not hexadecimal, 3 outside.
- `rust/build.sh --test` output: `test result: ok. 2 passed; 0 failed`.

## Step 3: The ops in TypeScript, and the float that has to hash like Python's

With the parser answering sections and bytes, the engine needs the ops that ask it: `bin.open`, `bin.sections`,
`bin.bytes`, `rows.where/first/map`, `value.prop` and the comparisons. `PyFloat` moves out of tile values: the hash is
built while the markers are still there, then the page gets plain numbers. `Engine.json` arrives with them, because
the original refuses to print a file.

### Prompt Context
**User prompt (verbatim):** see Step 1 (turn 2 is the review).
**Assistant interpretation:** Implement the revised design: ops in TypeScript following `binqlib/engine.py` and
`ninqlib/ops_ui.py`, with the float marker only in the hash.
**Inferred user intent:** the same tiles as the original, hashes included, without a JS type leaking into the page.
**Commit (code):** see Step 4.

### What I did

- `web/src/worker/ops.ts` — engine.py's ops: `bin.open` (resolve → the machine check → `may_read` → open and cache per
  host), `rows.where` (with Python truthiness), `rows.first` (`Expected at least 1 row, found 0`), `rows.map`,
  `value.prop` (`There is no 'nope' here`), `value.eq/ne/lt/le/gt/ge` (with ninqlib/ops.py's address-as-a-number
  rule), and the `Bin` value (`ElfFile`, `read` → macho.py's `Address 0x… is outside <file>`).
- `web/src/worker/ops_ui.ts` — ops_ui.py's `entropy()` (Counter order, `round(x, 3)`, `-0.0` kept), `kind_of()`,
  `bin.sections`, `bin.bytes` (the size clamped to 65536, `int(text, 16)`).
- `web/src/worker/engine.ts` — `OPS = {...ENGINE_OPS, ...UI_OPS}`, `Engine.host`, `Engine.files`, `apply()`,
  `uses()`/`assume()`, `ASSUMPTIONS`, and `json()`.
- `web/src/worker/pyjson.ts` — `PyFloat`, `pyF`, `plainNumbers`, and `dumps` writing a `Number` object with `pyFloat`.
- `web/src/worker/runner.ts` — `evaluate` hashes `[kind, opts, value, error, context, evidence]` with the markers,
  then replaces them with plain numbers.
- `web/src/worker/protocol.ts` — `NotPorted` moved here (engine.ts re-exports it) so ops.ts can throw it without an
  import cycle; `host.ts` — `new Engine(this)`, `machine()` public, `dispose()` drops the files (`rewbReset`);
  `big()` passes a `Number` through.

### Why

One place per job: `ops.ts`/`ops_ui.ts` mirror the original's two files, `engine.ts` is the machine, and the float
marker exists only between an op and the hash.

### What worked

- `npx tsc -b` is clean after the changes below.
- The whole existing suite still passed *before* the new test existed: `npx vitest run` → `6 passed (6)`, `173 passed
  (173)`. So no bench that was replayed becomes live by accident, and no fmt preset changed.

### What didn't work

- `npx tsc -b` on the first pass: `src/worker/host.ts(48,12): error TS2554: Expected 1 arguments, but got 0`
  (`new Engine()` now takes the host), and `Type '(g: Engine, a: Arg) => {}' is not assignable to type 'Op'` (ops take
  `Record<string, Arg>`, not `Arg`) — fixed by typing them as `Op`s and taking `Record<string, Arg>`; `Object is of
  type 'unknown'` for `g.value(a.args)[0]` — fixed with a cast.
- First draft of `ops_ui.ts` imported `type plain as Plain` (nonsense: `plain` is a function) and typed `entropy()`
  as `number` although it answers a `PyFloat`; rewritten.
- After the ops worked, 8 of 26 new assertions failed on the `picked`/`first` tiles with
  `"entropy": {}` where the original has `5.938`: `host.ts:big()` — the JSON packer for the door — treats any object
  as a map, and a `Number` object has no own enumerable keys. `big()` now passes a `Number` through (JSON writes its
  number). The review's point about a marker escaping a tile value, found by a test one layer away.

### What I learned

- The evidence entry for a file only ever shows a basename, so `uses()` stores `{path, arch}` and no `sha256`.
- A tile's value reaches the hash without passing through JSON, so a `PyFloat` survives into `dumps` (which is what
  writes `-0.0`); a value the *script* worked out with `.run()` has been through the door's JSON, where `-0` becomes
  `0`. Nothing in this domain reads that sign back from a script.

### What was tricky to build

Deciding where a Python float may live: inside the engine, yes (the comparisons unbox it with `plain()`); in the hash
input, yes (it is required); in the tile value the page gets, no (the page would hold `Number` objects, and the
review found two places where that changes the answer).

### What warrants a second pair of eyes

`Engine.json`'s rule for "plain object": `v.constructor === Object`. A null-prototype object would be refused as
having no printed form; nothing produces one.

### What should be done in the future

`Engine.key`/memoization: the port re-evaluates a node per tile, the original memoizes.

### Code review instructions

Read `ops.ts` next to `binqlib/engine.py` (`prop`, `rows.where`, `binary_op`), `ops_ui.ts` next to
`ninqlib/ops_ui.py` (`entropy`, `kind_of`, `bin.sections`, `bin.bytes`), then the four changes in `runner.ts`,
`engine.ts`, `host.ts` and `pyjson.ts`.

### Technical details

- `npx vitest run`: `Test Files 6 passed (6)`, `Tests 173 passed (173)`.

## Step 4: The test against the original's answers, a rerun that tries live first, and the table fix

`web/src/test/sections.test.ts` runs every recorded workspace in the worker and compares it with the recording, field
by field and by tile hash (`28 passed` with 14 cases). Extending the recorder with two more cases (a value with no
printed form, and a size past the clamp) turned up a hole in the door's JSON packer that the review had predicted one
layer away. The replay policy changed too: a rerun now tries the script live before falling back.

**Correction to Step 2 (attributed: this agent, same turn):** `rewb_reset` (drop *every* file) is not in the final ABI.
It became `rewb_table` / `rewb_drop`: files are held per table, one table per bench host. See "What was tricky".

**Commit (code):** `c2df794` — "REWB-001 cosplay-A: sections, bytes and rows compute live in the worker" (the
parentheses nit in `ops.ts` and this line follow in the next commit).

### Prompt Context
**User prompt (verbatim):** see Step 1 (turn 2 is the review).
**Assistant interpretation:** Test against answers recorded from the original, keep the whole suite passing, and
settle the review's "decide whether a rerun tries live first".
**Inferred user intent:** the acceptance suite compares tiles; my own tests should compare with the original the same
way, hashes included.

### What I did

- `web/src/test/sections.test.ts`: for each recorded case, `app.create(name, null, script)`, `app.run(name)`, then
  `RUN_FIELDS` of the run and `TILE_FIELDS` + `hash` of every tile, against `golden/sections.json`. A tile whose hash
  inputs name `<state>` is re-hashed here; the rest are compared with the recorded hash
  (`expectedHash`, sections.test.ts).
- A second test: the shipped `sections` bench replays for `/usr/bin/ls`, then `params/set` chooses `demo:dwx` and 64
  bytes, and the tiles it then computes match the recorded preset case (values and hashes).
- The recorder grew an `A-rows-bare` case: `ui.json().of(bin('demo:dwx'))` (`A ElfFile has no printed form`),
  `b.bytes('0x4020', 100000)` (65536 zero bytes, entropy `-0.0`), `b.bytes('0x1000', 100000)`
  (`Address 0x1000 is outside dwxread`). Re-recorded: `14 cases; 0 failed`.
- `web/src/worker/app.ts`: `choose(name, source, r, force)` — a `ReplayRunner` is kept only for a plain GET with the
  same script; a rerun gets a fresh live `Runner` (keeping `gen`), deletes the replay mark, and falls back again if an
  op is still missing.

### Why

The hidden suite compares tiles with the original; my test has to compare the same things, and a bench that becomes
computable because a Control changed has to stop being replayed, or it shows the recording instead of the answer.

### What worked

- `npx vitest run src/test/sections.test.ts` → `29 passed` (14 cases × 2 + the preset test).
- `npx vitest run` → `Test Files 7 passed (7)`, `Tests 202 passed (202)`, three runs in a row.

### What didn't work

- `golden/sections.json` could not be written from the recorder:
  `FileNotFoundError: [Errno 2] No such file or directory: 'golden/sections.json'` — `OUT` was relative and the
  script `os.chdir`s into the original. Fixed by resolving `sys.argv[3]`.
- A stale workspace again: `app.create` does not overwrite, so the re-record needs `rm -f build/ninq-state/workspaces/A-*.js`
  first (the recorder now unlinks the file it is about to create).
- The 8 assertions on the `picked`/`first` tiles failed with `"entropy": {}` (Step 3): `big()` in `host.ts`.
- One full-suite run (right after rebuilding the wasm, 34 s long) failed one test —
  `src/test/eval.test.ts > eval() after the workspace script > sees the script's top-level names, both consts and
  imports` — and six later full runs passed it. I did not reproduce it and did not capture its message; the run was
  under heavy load, which fits a 5 s test timeout, but that is a guess, not evidence.

### What I learned

- The preset's tiles for `demo:dwx` at 64 bytes are reachable from the shipped `sections` workspace by two
  `params/set` actions, so the replay policy is testable end to end.
- `JSON.stringify` turns a `-0` into `0`, so `do_run`'s answer cannot carry the sign of `-0.0`; the *tile* hash can,
  and does (`A-rows-bare`'s clamp tile, entropy `-0.0`).

### What was tricky to build

Where the files live in Rust. `rewb_reset` in `BenchHost.dispose` looked right until I asked what happens to *another*
bench's handles: the module is one instance per worker, `App.runners` keeps a host per bench, and `Runner.execute`
disposes its own old host whenever the script runs again — so a global reset would leave a second bench's cached
`Bin` pointing at nothing, and `bin.bytes` would answer `Address 0x… is outside <file>` instead of the bytes. Hence a
table per host: `Engine.table` is asked for on the first `bin.open` and dropped in `Engine.dispose`.

### What warrants a second pair of eyes

The replay policy: `App.choose(force)` now re-runs the script of a replayed bench on every dispatch that touches what
it reads, and re-records the answer if it still cannot compute (`layout`, for instance). That is a cost the original
shortcut avoided on purpose; the alternative is a narrower rule (retry only when a parameter that names a file
changed), which would need to know which parameters feed `bin()`.

### What should be done in the future

A recorded case for the toy driver (an `epson:` path) once the recording machine builds its toy with this compiler.

### Code review instructions

`web/src/test/sections.test.ts` first (it states what is compared), then the recorder next to `golden/sections.json`,
then `app.ts:choose`.

### Technical details

- `npx tsc -b`: clean. `npx vitest run`: 7 files, 202 tests. `rust/build.sh --test`: 2 tests,
  `web/src/worker/wasm/rewb_wasm.wasm` 179145 bytes.

## Step 5: The hidden acceptance suite: 11 of 11

The suite has 11 workspaces of the kind the brief named and compared each tile's kind, title, value, error, evidence,
status and hash with the original's: `sections-dwx`, `sections-libtlv`, `all-proto`, `code-stripped`, `dense-shapes`,
`first-empty`, `text-bytes`, `bad-column`, `no-file`, `control-files` (the `i-files` preset, live before this work)
and `bss-and-big`. All 11 passed against `14aeb8c`. The coordinator reran the gates: `npx tsc -b` clean, 202 tests,
`rust/build.sh --test` passing with the committed module.

### Prompt Context
**User prompt (verbatim):** "The hidden acceptance suite ran against your last commit, `14aeb8c`. … **Result: 11 of 11
passed.** … Do not change code in this turn. Add a section "Report" to your design note (at most 400 words), then a
diary step, and commit those two files: 1. What in your design or your tests made these cases pass; which of them your
own tests already covered, and which they did not. 2. What you know is still wrong, missing or fragile in your
implementation that this suite did not test (with `path:line`). 3. Which item of the review changed your
implementation, and what would have gone wrong without it. 4. What in the repository, the brief or the tools cost you
the most time."
**Assistant interpretation:** Explain the result without touching code: one "Report" section in the design note (≤400
words) and this step, committed together.
**Inferred user intent:** a record of why it passed, what is still not trustworthy, and where the effort went, so the
next agent knows what to look at first.
**Commit (code):** n/a — no code changes this turn; the commit carries the design note and this step.

### What I did

- Wrote "Report" (366 words) in `design-doc/04-cosplay-A-design.md`, with the four answers and `path:line` references
  for the fragile spots. Every line number was read back out of the file before writing (`grep -n` for `plain`,
  `value.prop`, the comparisons, `resolve`, `choose`, `Math.log2`/`toFixed`, `from_utf8_lossy`, `big`).
- Re-read my own test's coverage against the suite's 11 names, case by case.

### Why

The result is not the whole answer: the suite passing says the tiles match, not that the port is right everywhere.
Two of the 11 are worth naming as *not* covered by my recordings (`dense-shapes` compares an entropy, `no-file` needs
the resolver's message), because a later change could break them silently.

### What worked

- The hash comparison against the *recorded* hash was the thing that made the float formatting (`3.0`, `0.0`, `-0.0`)
  and the hex addresses right; `live.test.ts`'s re-hash (`hashOf(asHere(gt))`) would have thrown that away, and the
  review confirmed the choice.
- Fixing `host.big()` (a `Number` object was packed as `{}` on the way back through the door) is what lets a `select`
  that carries `entropy` — `code-stripped`, `dense-shapes`, `all-proto` — match.

### What didn't work

Nothing this turn: no code was changed, and both files were read back after writing.

### What I learned

- The suite's `dense-shapes` is exactly the case the `plain()` unboxing in the comparisons exists for (`s.entropy > 5`
  compares a `Number` object with a number); my recordings never compared an entropy, so that op was right by
  construction and only now by evidence.
- `first-empty` and `bad-column` are the two error messages my `A-rows-none` case had already pinned; `no-file` is a
  resolver message (`vfs.ts:93`) my cases never reached.

### What was tricky to build

N/A (no code this turn).

### What warrants a second pair of eyes

The list in the note's Report section: `app.ts:219` (a replayed bench re-runs its script on every dispatch),
`ops_ui.ts:58` (`bin.bytes` with a non-number address reaches `BigInt(NaN)` and the door calls it
`This is nested too deeply`), `ops.ts:57` (prototype members through `value.prop`).

### What should be done in the future

Record `dense-shapes`-like and `no-file`-like cases in `scripts/06-cosplay-A-sections/01-record-sections-oracle.py` so
those two are pinned by my own suite as well; and give `bin.bytes` the original's `Fn` branch or a real message for a
value that is not an address.

### Code review instructions

Read the note's "Report" section next to `sections.test.ts` and `golden/sections.json`; the line references there are
the list of things to be careful about.

### Technical details

- `14aeb8c` is the commit the suite ran against (`c2df794` is the implementation, `14aeb8c` the nit and hash note).
- The suite's 11: `sections-dwx`, `sections-libtlv`, `all-proto`, `code-stripped`, `dense-shapes`, `first-empty`,
  `text-bytes`, `bad-column`, `no-file`, `control-files`, `bss-and-big` — 11 of 11.
