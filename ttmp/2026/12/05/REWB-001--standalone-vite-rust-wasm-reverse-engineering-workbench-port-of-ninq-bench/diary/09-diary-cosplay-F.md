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
