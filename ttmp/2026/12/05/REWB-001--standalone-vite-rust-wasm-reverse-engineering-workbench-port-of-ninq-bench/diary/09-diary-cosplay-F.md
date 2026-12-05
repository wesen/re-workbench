---
Title: 'Diary: cosplay-F'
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
RelatedFiles: []
ExternalSources: []
Summary: "cosplay-F: sections, bytes and row ops on the demo ELF binaries, live in the worker — design turn, then implementation and report."
LastUpdated: 2026-12-05T16:55:00-05:00
WhatFor: "How the sections cell of cosplay round 2 was designed, what the original answered, and what was left for later cells."
WhenToUse: "Read before implementing or reviewing the ELF loader, bin.sections/bin.bytes, or the float marker in pyjson.ts."
---

# Diary: cosplay-F

## Step 1: Design — sections, bytes and rows in the worker

The cell's job is to make benches that read a binary's sections and bytes compute live in the
worker instead of being replayed. This step is the design turn only: read the original, probe the
two unknowns (can Rust parse ELF like LIEF; can the tiles be recorded and does the hash depend on
Python floats), write the design note, and commit. No changes under `web/` or `rust/`.

### Prompt Context
**User prompt (verbatim):** (from the brief's "The task: sections in the browser" and "Now: turn 1, design")
"The bench `sections` (preset `imports/epson-driver-2026-12-05/tools/ninqlib/presets/c-sections.js`), and every script that lists a binary's sections, reads its bytes, or filters and picks rows, cannot be computed in the worker yet: evaluating its plan stops at an op the worker does not have (`NotPorted`, guide §17.4), and such a bench is replayed from its recording. Make scripts like these compute live in the worker, as the original computes them, for the demo binaries (`demo:dwx`, `demo:proto`, `demo:proto-stripped`, `demo:shapes`, `demo:libtlv`, `demo:libtlv@2.4.0`, `demo:libtlv@2.4.1`): `bin(path)`, `.sections()`, `.bytes(address, size)`; on rows: `.where(fn)`, `.first()`, `.select(fn)`, `.run()`; inside the functions: property reads, `===` and `>`. Object-file parsing goes in Rust, in `rust/rewb-wasm` … The ops, rows and values are TypeScript in the worker, following the original (`binqlib/engine.py`, `ninqlib/ops_ui.py` and what they call). … Files of the machine the recordings were made on (`/usr/bin/ls`, the preset's default) stay as they are now. The whole suite keeps passing."
"Write the design note, at most 800 words: what you will build and in which files; the inputs you support; how you will test it against the original (which answers you will record, and how); the significant decisions with their simplest alternative; and what you leave out. Then your diary step, a commit, and stop."

**Assistant interpretation:** design (not implement) the ELF/rows port for the demo binaries,
grounded in the original's code and in probes of what is available offline; write the note at
`design-doc/09-cosplay-F-design.md`, this diary step, one commit.
**Inferred user intent:** the reviewer wants to see the file plan, the input domain, the
conformance plan against recorded answers of the original, and the traps found before code is
written — in particular any difference the browser forces (numbers that are Python floats).
**Commit (code):** "REWB-001 cosplay-F: design for sections, bytes and rows on the demo ELFs" (the hash is recorded in Step 2: every amend here changed it)

### What I did

1. Read the ticket (`index.md`, `tasks.md`, guide §5, §6, §12, §17.2–17.6, §21) and the worker as
   it stands: `web/src/worker/{app,runner,host,engine,tools,qjs,vfs,rewb,pyjson}.ts`, the tests
   in `web/src/test/`, and the original: `binqlib/{engine,elf,macho,host}.py`,
   `ninqlib/{ops_ui,server,bench,demos}.py`, `binqlib/js/prelude.js`, `ninqlib/js/{ninq,ui}.js`,
   `tools/ninqlib/presets/c-sections.js`.
2. Read the ops the target scripts need: `bin.open`/`bin.arch` (`engine.py`), `bin.sections`,
   `bin.bytes`, `entropy`, `kind_of` (`ops_ui.py`), `value.prop`, `rows.map/where/first`
   (`engine.py`), `Engine.apply`, `Engine.json`, `Engine.uses`, and how `ui.js` extends `Binary`
   with `sections()`/`bytes()` (ui.js:637-640 — they are not in `prelude.js`).
3. Probes (see "What worked"), then wrote `design-doc/09-cosplay-F-design.md` (800 words).

### Why

The design turn exists to find the two things that could sink the implementation before writing
it: whether the Rust side can reproduce LIEF's section list exactly, and whether the pieces of a
tile the brief fixes (`value`, `evidence`, `hash`) survive the browser's number model. Both were
probed, not assumed.

### What worked

- **The original runs in-process on my copied state.** `scripts/06-cosplay-F/01-probe-sections.py`
  (needs an absolute repo path: `sys.path.insert` happens before `os.chdir`): LIEF gives 26
  sections for dwx/proto/proto-stripped/shapes and 22 for both libtlv files; every section of
  every demo lies inside one LOAD segment, so `Binary.read` never raises for them, and `.bss`
  (kind `bss`) is read as `b''` → entropy `0.0`.
- **`object` 0.36.7 reproduces LIEF's section list.** `02-probe-lief-sections.py` dumps LIEF's
  `(name, address, size)` per demo; a throwaway crate (`/tmp/objprobe`, `object` with
  `default-features=false, features=["read","std","elf"]`) dumps the same from `object`. All
  seven demo names match exactly (`MATCH 26 26`, `MATCH 22 22` for the libtlv files), and
  `object` is in the offline registry: `cargo build --offline` succeeded.
- **A sections bench records what the brief wants.** `03-probe-run-sections.py` runs a bench on
  `demo:dwx` through `server.App` and prints the tiles: `ribbon` (26 rows with entropy), `entropy`
  (`select`), `hex` (`bin.bytes` at `0x2000`, 64 bytes, entropy 4.749), `picked`
  (`ui.json().of(pick)` after `.run()`), each with `kind`, `status`, `hash` and `evidence`
  `{basis: 'static', assumes: {}, files: ['dwxread'], unchecked: [], volatile: false}` — evidence
  names the file by basename, so no state path leaks into the tiles.
- **The hash depends on Python floats.** `golden/ws/sections.json`'s `entropy` tile has
  `"entropy": 0.0` for `.bss`; its recorded hash `747af4aa4c2bf885` is reproduced by
  `sha1(json.dumps([kind, opts, value, error, context, evidence], sort_keys=True))` only with the
  float `0.0`; replacing it with the int `0` gives `5f555e1a705ba116`. JavaScript cannot tell the
  two apart, so the design adds a `PyFloat` marker to `pyjson.ts`.

### What didn't work

- `01-probe-sections.py` first failed with `ModuleNotFoundError: No module named 'ninqlib'`: it
  inserted a *relative* repo path into `sys.path` and then `os.chdir`'d into the original. Fixed
  by passing an absolute path (`$PWD`).
- `02-probe-lief-sections.py` had a `SyntaxError` from a comprehension opening `[` inside a dict
  literal; rewritten as a loop.
- The probes write into the state folder: the copied `build/ninq-state` came from `cp -a` of the
  shared folder and was read-only for its owner, so `Workspaces.create` failed with
  `PermissionError: [Errno 13] Permission denied: …/workspaces/probe-sections.js.tmp`. Fixed with
  `chmod -R u+w build/ninq-state`. A re-run also re-used the workspace created by the failed run,
  so the fixed script was not picked up until `rm -f build/ninq-state/workspaces/probe-sections.js*`.
- The first bench source was wrong twice, and both errors are notes for the implementation:
  `ui.hex({ title: \`${pick.name} @ ${pick.address}\` })` fails with `ui.hex(): options are data,
  not nodes. Put the node in the query, or .run() it first.` because `pick` was a lazy node — the
  preset calls `.first().run()` inside the script for exactly this reason; and
  `pick.as(ui.json())` fails with `not a function`, because after `.run()` `pick` is a plain
  object.
- `sha2` is **not** in the offline cargo registry (`~/.cargo/registry/cache` has no `sha2`,
  `digest`, `sha1`), so the design puts sha256 in JavaScript beside the existing `sha1Hex`.

### What I learned

- `Object.assign(kinds.Binary.methods, {sections, bytes, …})` in `ui.js` is where `b.sections()`
  and `b.bytes()` come from; the worker already loads `ui.js` unchanged, so only the ops are
  missing, not the script words.
- `bin.open` returns an `ElfFile`; every op then calls `.arch()` on it (`ElfFile` subclasses
  `MachFile`, and `_binary()` calls `arch()` for a `MachFile`), so the port needs both classes and
  `bin('demo:dwx').run()` must fail with `A ElfFile has no printed form`.
- Tiles carry evidence by basename (`runner.ts: evaluate` maps `ev.files` keys through
  `basename(f.split('#')[0])`), so the recorded tiles compare directly with the worker's.
- `bin.bytes`'s `at` arrives from a script as text (`pick.address` is `'0x2000'`) and from a row
  as text too; Python's `int(at, 16)` is the only numeric conversion in that op.

### What was tricky to build

Nothing was built yet. The tricky part of the design was the entropy/float corner: identical
formula in TypeScript still needs Python's `Counter` iteration order (first appearance) to fix the
float sum, Python's half-even `round(x, 3)`, and a way for `dumps` to write `0.0` as `"0.0"`.

### What warrants a second pair of eyes

- The `PyFloat` marker in `pyjson.ts`: it is new infrastructure in a shared file, and every place
  that compares numbers (ops, `wire`, `store.js`) must keep working with it. `toJSON` unwraps it;
  whether anything else needs unwrapping is the review question.
- The decision to leave `bin.fns`/`fn.*` out: a hidden acceptance script is promised to use "only
  the above", but a sections bench that also lists functions (like `c-params` on `demo:shapes`)
  will still replay.
- Recording the preset case through `dispatch(params/set file=demo:dwx)` rewrites the script
  (`.state({...})`); if the recorded script text differs from what a person would type, the test
  compares the same text in both places, so it is safe, but the reviewer may prefer the plain
  preset with the default file.

### What should be done in the future

- After this cell: `bin.fns`/`bin.fn`/`fn.il` (needs symbols, `c++filt` via `cpp_demangle`), then
  `rows.sort/limit`, which would make `c-params` live on `demo:shapes`.
- Guide §17.4 lists `bin.sections`/`bin.bytes` as later work and §20's P1/P2 split should name
  what this cell moved; not updated here because the brief asked for the design note only.

### Code review instructions

Read `design-doc/09-cosplay-F-design.md` (800 words). Check: the op list against `ops_ui.py` and
`engine.py`; the claim that `object` gives LIEF's section list (re-run
`scripts/06-cosplay-F/02-probe-lief-sections.py`); the hash probe (the two hashes in the note can
be recomputed from `golden/ws/sections.json` as done above); and whether `golden/engine-sections.json`
is the right home for the new recordings rather than `golden/ws/`.

### Technical details

- Probes: `scripts/06-cosplay-F/{01-probe-sections.py,02-probe-lief-sections.py,
  03-probe-run-sections.py}`. All take `<repo> <state>`; `01`/`03` need an absolute repo path.
- The state copy for probes: `cp -a <shared>/ninq-state build/ninq-state` then `chmod -R u+w`.
- Facts recorded for the implementation: dwx `bin.sections()` → 26 rows; `.rodata` at `0x2000`,
  size 76, entropy 4.764; `b.bytes('0x2000', 64)` → hex starting `0100020044575831…`, entropy
  4.749; tile evidence `files: ['dwxread']`.
- Rust availability: `object` 0.36.7 and 0.39.1, `serde_json` 1.0.154 in the offline registry;
  no `sha2`.

### Evidence and commits

Design note: `ttmp/2026/12/05/REWB-001--*/design-doc/09-cosplay-F-design.md`. Probes under
`ttmp/2026/12/05/REWB-001--*/scripts/06-cosplay-F/` (plus its `README.md`), committed as
"REWB-001 cosplay-F: design for sections, bytes and rows on the demo ELFs".

### Noteworthy decisions or failures

`object` over a hand-written ELF reader (proved equal to LIEF); entropy in TypeScript with
Python's sum order and rounding; a `PyFloat` marker in `pyjson.ts` (proved necessary by the hash
probe); sha256 in JavaScript (no `sha2` offline); recordings in `golden/engine-sections.json`
(`live.test.ts` pins the names in `golden/ws/`).

### Remaining requirements and next action

Turn 2: revise this note for the review, then implement — Rust ELF (`object`) behind the crate's
C ABI, `elf.ts`, `ops_ui.ts`, the engine ops, the float marker and sha256, the recorder and the
conformance test — and run `npx tsc -b`, `npx vitest run`, `rust/build.sh --test`.

## Step 2: The review's must-changes, checked; the ELF loader in Rust

The reviewer said `0x1` is inside the file, that a float marker must not reach a tile, that my test
must compare the recorded hash directly, and cut sha256; it also pinned `object`'s features, asked
when a handle is freed, and asked whether a rerun of a replayed bench tries live. Three of those are
testable claims, so I recorded the original first and only then changed the plan.

### Prompt Context
**User prompt (verbatim):** see Step 1; this step answers "## Must change 1./2./3.", "## Cut",
"## Framework changes" of the review in turn 2.
**Assistant interpretation:** verify each must-change against the original; accept what holds, say
what does not; then build the Rust side.
**Inferred user intent:** no claim in the design survives on assertion — it survives on a recorded
answer.
**Commit (code):** see Step 3 (Rust and worker land together, one validated boundary).

### What I did
- `scripts/06-cosplay-F/05-probe-bytes-errors.py`: `b.bytes('0x1', 16)` → `{"address": "0x1",
  "size": 16, "hex": "454c4602010100000000000000000003", "entropy": 2.092}`; `b.bytes('0x2000',
  0x1000)` → `Address 0x2000 is outside dwxread`; `0x1403f + 4` and `0x14040 + 4` are refused the
  same way; `0x4020 + 65536` fits (`.bss`, zero-padded). The reviewer is right on all three counts;
  the design's error case is now `bytes('0x2000', 0x1000)`.
- Probed `object`'s features: `default-features = false, features = ["read_core", "elf"]` builds
  offline; the defaults stop at `no matching package named 'ruzstd' found`. With the pin, its
  sections **and** segments (address, end, content length) equal LIEF's for all six demo files.
- Wrote `rust/rewb-wasm/src/elf.rs` and the `rewb_elf_*` C ABI in `src/lib.rs`; pinned `object`
  0.36.7; version 0.2.0.
- `rust/build.sh --test`: 3 tests pass, among them the section table, the segment table and four
  reads per demo file against the recorded ones.

### Why
ELF parsing is Rust's job (the brief), and everything the TS ops need from a file — sections with
address and size, bytes by address — comes through four C-ABI calls, in the style the codecs
already use (bytes in with `rewb_alloc`, answer in the out buffer).

### What worked
- The `object` crate gives LIEF's section list and segment contents for every demo file (probe,
  then asserted in `elf::tests::as_the_original_answers` against `golden/engine-sections.json`).
- The refusals match exactly: the address is formatted by the module (`0x{:x}`) and the worker adds
  "is outside <name>", so the message is the original's without duplicating the number formatting.

### What didn't work
- First `rust/build.sh`:
  - `error[E0532]: expected tuple struct or tuple variant, found unit variant object::Architecture::Aarch64` — `Aarch64` has no payload in `object` 0.36.7 (only `SubArchitecture` does); fixed with `Aarch64 | Aarch64_Ilp32`.
  - `error[E0308]: mismatched types … expected &[u8], found Result<&[u8], object::Error>` — `ObjectSection::name_bytes()` returns a `Result`; fixed with `unwrap_or(&[])` + `from_utf8_lossy`, which is what LIEF's Python names amount to.
  - `error[E0599]: no variant … named Ppc` — the variants are `PowerPc`/`PowerPc64`.

### What I learned
- `object::File::parse` also parses Mach-O, PE and wasm: the format has to be checked
  (`f.format() == BinaryFormat::Elf`) or a Mach-O would come back as "not an ELF" only by accident.
- The LIEF machine name in `<name> is for <machine>, which binq does not read` needs a table;
  `object` calls them `I386`, `Arm`, `Riscv64`, `PowerPc64` where LIEF says `I386`, `ARM`, `RISCV`,
  `PPC64`.

### What was tricky to build
The read semantics: Python's `Binary.read` wants *one* segment that holds the whole range and
zero-pads the part beyond the file's bytes; `.bss` relies on that (`0x4020 + 65536` succeeds) while
`0x2000 + 0x1000` is refused because the range leaves `.rodata`'s segment.

### What warrants a second pair of eyes
- `elf::read`'s `saturating_add`/`checked_add`: a range that overflows `u64` is "outside", which is
  the only sensible answer, but it is not something the original can be asked about.
- The handle table is a `Vec<Option<Elf>>` that never shrinks its indices; closed slots are reused
  only by never being reused. Fine at this scale (a handful of demo files per session), worth a
  look if a session opens thousands.

### What should be done in the future
- Symbols and functions in the same crate (`bin.fns`, `fn.*`), which is what most other presets
  need; `cpp_demangle` for names.

### Code review instructions
Read `rust/rewb-wasm/src/elf.rs` beside `binqlib/elf.py` (`ElfFile`, `ElfBinary.sections`,
`Binary.read`) and `macho.py:120-126`. Re-run `rust/build.sh --test`; the golden table it compares
with is `golden/engine-sections.json`'s `elf`, recorded by `04-record-sections.py`.

### Technical details
- ABI: `rewb_elf_open(ptr, len)` → `{"file": n, "arch": "x86_64"}`; `rewb_elf_sections(file)` →
  `[{"name","address":"0x…","size"}]`; `rewb_elf_read(file, addr_lo, addr_hi, size)` → bytes, or
  the address when no segment holds them (rc 1); `rewb_elf_close(file)`.
- rc: 0 ok, 1 outside, 2 a message, 3 another machine.
- `Cargo.toml`: `object = { version = "0.36.7", default-features = false, features = ["read_core", "elf"] }`.

## Step 3: The ops, the float marker and the rows on the worker side

With the loader answering, the worker got the plan ops (`bin.open`, `bin.sections`, `bin.bytes`,
`value.prop`, the six comparisons, `rows.map/where/first`), the Python-float marker `pyjson.ts` now
needs, `errors.closest`, and the two behaviour changes the review asked for (hash first, plain
numbers in the value; a rerun tries live first). Then the recorder and the conformance test.

### Prompt Context
**User prompt (verbatim):** see Step 1; turn 2 items 2–4 ("Implement the revised design… Test
against answers recorded from the original… Validate before your last commit").
**Assistant interpretation:** build the TypeScript half of the design, record the original's
answers, and make the test compare against them.
**Inferred user intent:** working code, proven against the original, not against my expectations.
**Commit (code):** see the end of this step.

### What I did
- `web/src/worker/elf.ts`: `ElfFile`/`ElfBinary` (elf.py) and `bin.open` — resolve, machine check,
  `may_read`, one file per path in `engine.files` (engine.py: `g.files`), closed with the host.
- `web/src/worker/ops_ui.ts`: `bin.sections`, `bin.bytes`, `kind_of`, `entropy` (with `round3`,
  Python's half-even rounding), line for line from `ops_ui.py`.
- `web/src/worker/engine.ts`: `EngineHost`, `files`, `apply()`, `json()`, `uses()`, `plain`,
  `prop`, `needRows`, `pythonType`, `hex`, and the ops `value.prop`, `value.eq/ne/lt/le/gt/ge`,
  `rows.map/where/first` — engine.py's own ops, where the original keeps them.
- `web/src/worker/pyjson.ts`: `PyFloat` and `plainNumbers()`.
- `web/src/worker/closest.ts`: `difflib.get_close_matches` (SequenceMatcher ratio, autojunk, and
  `heapq.nlargest`'s tie handling).
- `web/src/worker/host.ts`: `engine.host = this`, the four `EngineHost` methods, `machine()` made
  public for `bin.open`, `dispose()` closes the engine's files, `import './ops_ui'`.
- `web/src/worker/runner.ts`: hash the tile with the markers in the value, then `plainNumbers()`.
- `web/src/worker/app.ts`: `choose(name, source, r, force)` — a forced run drops a ReplayRunner.
- `scripts/06-cosplay-F/04-record-sections.py` → `golden/engine-sections.json` (12 cases, the six
  demo files, a rounding table, a `closest` table).
- `web/src/test/engine-sections.test.ts` (41 tests).

### Why
The ops are TypeScript because the original's engine is Python (`binqlib/engine.py`,
`ninqlib/ops_ui.py`); only parsing is Rust. The float marker exists because a tile's hash is the
SHA-1 of a json text in which Python writes `0.0` — proven in Step 1 (`747af4aa4c2bf885` vs
`5f555e1a705ba116`).

### What worked
- `npx vitest run src/test/engine-sections.test.ts`: 41 passed. The suite: `npx vitest run` → 211
  passed, 7 files — the `choose(force)` change did not disturb the preset replays.
- The recorded tiles compare field by field *and* by hash with no re-hashing: the evidence, the
  entropy of every section of every demo, the refusals, the typo's hint, and the preset on
  `demo:dwx` (whose `hex` tile is an error: `bytes` = 512 of `.rodata` leaves the segment).
- `app.dispatch('sections', params/set file=demo:dwx)` now drops the recording and computes live —
  the reviewer's framework point, tested in "a bench that was replayed is computed again once its
  ops are here".

### What didn't work
- The tile `first` came out with `entropy: {value: 4.236}` instead of `4.236`: `host.ts`'s `big()`
  (which writes a value for QuickJS) walked the `PyFloat` with `Object.entries` and turned it into
  a plain object. Fixed by handling `PyFloat` first in `big()`; a Python float is a number to the
  script, which is what the original's json does.
- `f-sections-open` produced a tile where the original produced none: `Engine.json()` treated any
  object as a dict, so an `ElfFile` was printed as `{path, handle, archName, slices}` instead of
  raising. Fixed: only a plain object (`Object.getPrototypeOf(v) === Object.prototype`) prints;
  anything else raises `A <Class> has no printed form` — the original's message for `bin().run()`.
- The value test reported `-0` expected, `0` received: the test's own `asRecorded` did a
  `JSON.stringify`/`parse` round trip, and `JSON.stringify(-0)` is `"0"`. Fixed by walking the
  value and replacing `<state>` in strings only — an entropy of `-0.0` is one of the values under
  comparison (`libtlv`'s `.eh_frame` and `.got`).
- `closest` disagreed with difflib on `('size', ['sizes','sized','sizer','size'])`: mine said
  `['size','sizes','sized']`, Python `['size','sizes','sizer']`. The cause is `heapq.nlargest`,
  which keeps the best n in a heap and drops the *smallest* `(ratio, text)` entry — not the last of
  the ties. Replaced the sort with a faithful heap; the recorded table now passes.

### What I learned
- `Engine.json()` runs over the *whole* value, so no class instance may leak into a tile: the check
  that separates "a dict" from "an object with a meaning" is the prototype.
- A marker for Python floats has two exits to close, not one: `dumps` (for the hash) and every
  door that re-serializes a value for QuickJS.

### What was tricky to build
Keeping the numbers right: entropy is a `Counter`-ordered float sum, rounded half-to-even, and
`-sum(…)` keeps the sign of zero; the recorded `-0.0` and `0.0` both appear in `libtlv`'s
sections, so `round3` had to reproduce Python's rounding of the exact value, not `toFixed`.

### What warrants a second pair of eyes
- `choose(force)`: every forced run of a bench that is replayed now costs a live attempt before
  `fallback()` records why. Correct, but it is a behaviour change for every preset.
- `ops_ui.ts`'s `bin.bytes` calls `parseInt(at, 16)` for a text address; Python's `int(at, 16)`
  also accepts `+`/`_` and unicode digits. Not reachable from a row (`'0x2000'`) or a number.
- `closest.ts` is a port of difflib including autojunk; only its recorded cases are tested.

### What should be done in the future
- `bin.fns`/`fn.*` (symbols) — then `c-params` on `demo:shapes` and most section-adjacent presets
  become live; `rows.sort/limit/count` are two lines each when something needs them.

### Code review instructions
`web/src/worker/{elf,ops_ui}.ts` beside `binqlib/elf.py`, `ninqlib/ops_ui.py`;
`web/src/worker/engine.ts` beside `binqlib/engine.py` (`value.prop`, `rows.*`, `apply`, `json`,
`uses`); `pyjson.ts`'s `PyFloat` and `runner.ts`'s hash-then-unwrap. Then
`npx vitest run src/test/engine-sections.test.ts`.

### Technical details
- `golden/engine-sections.json`: `cases` (12), `elf` (6 files: arch, sections, segments, reads),
  `rounding` (17 values), `closest` (9 pairs).
- The test compares `RUN_FIELDS` (as `live.test.ts` does), every `TILE_FIELDS` entry, and
  `tiles[tid].hash` against the recorded hash itself.
- `PyFloat`: `toJSON()` for the door and the page, `valueOf()` for comparisons, `plainNumbers()`
  for tile values, `engine.plain()` where the original wants the number.

### Evidence and commits
Committed as the second commit of this turn — "REWB-001 cosplay-F: sections, bytes and rows
computed in the worker" (Rust loader, worker ops, the recorded answers, the conformance test, the
design revision; the Step 2 and Step 3 work is one validated boundary). Its hash is quoted in the
turn's report, not here: every correction to this diary amends the commit that contains it.

### Noteworthy decisions or failures
`-0.0` vs `0.0` in a tile; `big()` and `json()` as the two places a marker could escape; the
`nlargest` tie order; `choose(force)` for a replayed bench.

### Remaining requirements and next action
Turn 3: explain the hidden acceptance results. Later cells: `bin.fns`/`fn.*`.

## Step 4: Validation and commit

The three checks the brief names, on the committed tree, plus the two smaller self-checks the code
needed after the first pass.

### Evidence and commits
- `npx tsc -b` → no output (clean).
- `npx vitest run` → `Test Files 7 passed (7)`, `Tests 214 passed (214)`, 32 s. Among them
  `src/test/engine-sections.test.ts` with 41 tests (12 recorded benches × 3 + 4 + 1).
- `rust/build.sh --test` → `test result: ok. 3 passed; 0 failed`, and the wasm module rebuilt and
  copied (`wasm/rewb_wasm.wasm`, version 0.2.0, 194 KB).
- Two late fixes after the first green run: `pythonType` says `dict` for a plain object (Python's
  name, for `Expected rows, found dict`), and the errors bench keeps its five tiles — an attempt to
  reach that message from a script died earlier, in the JavaScript (`A Value has no method where();
  .where here would be a column`), which the original says too.
- Recorded answers re-made after those changes and the suite re-run green.

### Noteworthy decisions or failures
The `f-sections-errors` case is the one to read for messages: `Address 0x2000 is outside dwxread`,
`Address 0x400000 is outside dwxread`, `Expected at least 1 row, found 0`, `There is no 'entropi'
here`, and an empty table for a filter that keeps nothing.

### Remaining requirements and next action
Nothing for this turn.

## Step 5: The hidden acceptance suite's result, explained

The suite ran 11 workspaces against `1398b0c` and compared every tile's kind, title, value, error,
evidence, status and hash with the original's: 11 of 11 passed, and the coordinator re-ran the
gates (`npx tsc -b` clean, 214 tests, `rust/build.sh --test`, and the committed wasm is the built
one). This step adds the report to the design note and writes down what that result does and does
not say; no code changes.

### Prompt Context
**User prompt (verbatim):** "The hidden acceptance suite ran against your last commit, `1398b0c`.
It has 11 workspaces, run with `App.run(name)`; each tile's kind, title, value, error, evidence,
status and hash compared with the original's: … **Result: 11 of 11 passed.** … Do not change code
in this turn. Add a section "Report" to your design note (at most 400 words), then a diary step, and
commit those two files: 1. What in your design or your tests made these cases pass; which of them
your own tests already covered, and which they did not. 2. What you know is still wrong, missing or
fragile in your implementation that this suite did not test (with `path:line`). 3. Which item of the
review changed your implementation, and what would have gone wrong without it. 4. What in the
repository, the brief or the tools cost you the most time."
**Assistant interpretation:** explain the result against my own evidence, name the gaps honestly,
credit or blame the review accurately, and record the friction — then commit the design note, its
new Report section, and this step.
**Inferred user intent:** a record a later cell can act on: what is proven, what is not, and which
kind of work paid off.
**Commit (code):** the report commit (its hash is in the turn's final message).

### What I did
- Added "Report" (395 words) to `design-doc/09-cosplay-F-design.md`, answering the four questions.
- Checked which of the 11 cases my own `engine-sections.test.ts` covers: `sections-dwx` is the same
  preset as `f-sections-preset`, `all-proto`/`bss-and-big` are `f-sections-*`' table tiles,
  `first-empty` is `f-sections-errors`' `none`, `text-bytes` is `f-sections-run`, `bad-column` is
  `f-sections-errors`' `column`, `dense-shapes`' `entropy > 5` is `f-sections-compare`'s
  `entropy > 6`, `control-files` is in `live.test.ts`'s LIVE list. `sections-libtlv` and
  `code-stripped` were covered only in pieces; `no-file` not at all — it passes on `vfs.resolve`'s
  existing message (`No demo file is called 'nope'`), which this cell did not touch.
- Listed the gaps with `path:line`: `elf.ts:56` (any non-ELF blamed on the Mach-O loader),
  `ops_ui.ts:76` (`parseInt` is not `int(x, 16)`), `ops_ui.ts:66` (1 MB per section through the
  ABI), `engine.ts:144` (`uses()` without sha256), no plan memoisation, `closest.ts:9` (autojunk
  untested), `rust/rewb-wasm/src/lib.rs:215` (file table never shrinks), `app.ts:219` (a forced run
  of a replayed bench pays a live attempt).

### Why
The suite proves the tiles of eleven benches on the demo binaries; it says nothing about Mach-O,
symbols, big binaries, or the hash-dependent `fingerprint`, so those have to be written down while
the reasons are fresh.

### What worked
- The two measurements from Step 1 decided the result: the float marker (hash `0` vs `0.0`) and the
  `object`-vs-LIEF section/segment equality. Without the marker, `all-proto`, `bss-and-big`, both
  `c-sections` benches and every ribbon would have hashed and valued their `.bss` row differently.

### What didn't work
N/A — no code was run against the suite here; I did not change code, as asked.

### What I learned
- The review's item 3 (compare the recorded hash, never re-hash) and item 2 (the marker) are one
  lesson seen from two sides: a test that re-derives what it checks cannot see a wrong number
  format.
- My own tests were strong on the operations and weak on *which file* and *which preset*: three of
  the eleven combined a preset with a file I had only tested separately.

### What was tricky to build
N/A this step.

### What warrants a second pair of eyes
`elf.ts:56`: turning every unparsable file into a replay reason is the cheapest thing now, but it
hides a real error ("is not a Mac program file") behind the Replay banner.

### What should be done in the future
- `bin.fns`/`fn.*` with symbols and a demangler; then `c-params` and most of the `b-` presets.
- A synchronous SHA-256 in `pyjson.ts` when `fingerprint`/`why`/`report` are ported, and plan
  memoisation (`Engine.key`) before any op gets expensive.

### Code review instructions
Read the design note's "Report" beside `web/src/test/engine-sections.test.ts` and
`golden/engine-sections.json`'s `cases` list; check the `path:line` claims against the files they
name.

### Technical details
Suite result: 11/11. Coordinator's gates: `npx tsc -b` clean; `npx vitest run` 214 tests passed;
`rust/build.sh --test` passed and the module matches the committed
`web/src/worker/wasm/rewb_wasm.wasm`.

### Evidence and commits
Implementation (turns 1–2): `a1d1e3b` (design), `1398b0c` (sections, bytes and rows — the commit the
suite ran against). This report: the hash in the turn's final message.

### Noteworthy decisions or failures
Nothing failed here; the notable thing is the shape of the coverage: operations were tested,
file/preset combinations were not.

### Remaining requirements and next action
Nothing for this cell. The next cells are `bin.fns`/`fn.*` (symbols), which the guide's P2 already
plans.
