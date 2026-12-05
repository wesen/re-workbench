---
Title: cosplay-B design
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
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Design for turn 1 of cosplay-B: sections, bytes and rows computed live in the worker, ELF parsing in rust/rewb-wasm"
LastUpdated: 2026-12-05T16:40:00-05:00
WhatFor: ""
WhenToUse: ""
---

# cosplay-B design: sections and bytes in the browser

## What I build

A bench that lists a binary's sections, reads bytes and filters rows (`guide §17.4`) now computes in the worker.
Probing the original with `scripts/06-cosplay-B-sections/01-probe-plans.py` (in-process `server.App`, the seven demo
binaries, the `c-sections` shape) shows the plans need exactly nine ops: `bin.open`, `bin.sections`, `bin.bytes`,
`rows.where`, `rows.map`, `rows.first`, `value.prop`, `value.eq`, `value.gt`. The rest stays `NotPorted`.

| file | what |
| --- | --- |
| `rust/rewb-wasm/src/elf.rs` (new) | ELF64 reader: header, section table (name from `.shstrtab`, address, size), `PT_LOAD` segments, `read(address, size)` |
| `rust/rewb-wasm/src/lib.rs` | three exports over the existing C ABI: `rewb_open(ptr,len)`, `rewb_sections(file)`, `rewb_read(file,lo,hi,size)`; a table of opened files deduplicated by SHA-256 of the bytes |
| `web/src/worker/rewb.ts` | the three calls added to the module's `Exports` type and thin wrappers, as `rewbCodec` does |
| `web/src/worker/objects.ts` (new) | `Binary { path, sha256, arch, handle }`, the object the engine carries instead of Python's `lief`/`ElfBinary` |
| `web/src/worker/ops_engine.ts` (new) | `binqlib/engine.py`: `bin.open`, `rows.map/where/first`, `value.prop/eq/gt`, `need_rows`, `prop`, `plain` |
| `web/src/worker/ops_ui.ts` (new) | `ninqlib/ops_ui.py`: `entropy`, `kind_of`, `bin.sections`, `bin.bytes` |
| `web/src/worker/engine.ts` | `Engine.files` (the `g.files` cache), `{k:'lambda'}` and `{k:'live'}` plan arguments, `Engine.apply` |
| `web/src/worker/host.ts` | two side-effect imports registering the ops (see decisions) |
| `web/src/worker/pyjson.ts` | `sha256Hex` beside `sha1Hex`, for `Evidence.files` |
| `web/src/test/cosplay-b.test.ts` (new) | the port against recorded answers |
| `scripts/06-cosplay-B-sections/` | `01-probe-plans.py`, `02-record-answers.py`, `workspaces/*.js`, `answers/*.json` |

## Inputs

- ELF64 files whose `e_machine` is x86_64 or arm64: the demo binaries (`demo:dwx`, `demo:proto`,
  `demo:proto-stripped`, `demo:shapes`, `demo:libtlv`, `demo:libtlv@2.4.0`, `demo:libtlv@2.4.1`). A Mach-O or fat
  file answers `NotPorted('bin.open')` so its bench replays, as today.
- Scripts using only the nine ops above; lambdas are recorded ones (`s => s.size > 0`, `s => s.name === '.rodata'`).
- Files of the recording machine (`/usr/bin/ls`) are not in the browser: `bin.open` raises
  `NotPorted('file:/usr/bin/ls')` (`host.ts: machine()`) and the `sections` preset keeps replaying.

## Testing against the original

`02-record-answers.py` runs the original's `server.App` in-process on a copy of the state folder with one workspace
per demo (`workspaces/*.js`: ribbon, entropy bars, two `b.bytes` tiles, a `select` table, plus error cases — a
missing section, bytes past a segment). It writes `answers/<name>.json`: `problem`, and per tile
`{kind, title, value, error, evidence, status, hash}` — the fields the task fixes. The same run records
`answers/elf.json` straight from `binqlib.elf`: per demo the sha256, arch, the raw section table
`[[start, end, name], …]` and a few `read()` answers.

`web/src/test/cosplay-b.test.ts` creates the same workspaces from the same `workspaces/*.js` via
`app.create(name, null, source)`, runs `app.run(name)`, asserts `app.replays` does not hold the name (it computed
live) and compares those tile fields. The crate's test reads `answers/elf.json` (through
`CARGO_MANIFEST_DIR`), opens `golden/bundle/state/demos/*` and compares arch, the section table and the reads.
`npx tsc -b`, `npx vitest run`, `rust/build.sh --test`, and the committed `rewb_wasm.wasm`.

## Decisions

- **Reading in Rust, not TypeScript.** Python reads through LOAD segments and pads with zeros; putting that rule in
  Rust keeps parsing in one place. The simplest alternative — Rust returning only the tables and TypeScript slicing
  the file — would duplicate that rule and the address arithmetic in the ops.
- **serde_json as a dependency** (already in `Cargo.lock` as a dev-dependency; probed: `cargo build --release
  --offline --target wasm32-unknown-unknown` succeeds). The alternative, hand-written JSON, needs its own string
  escaping.
- **Addresses cross the ABI as two `u32` halves and the JSON as decimal strings; the engine carries `bigint`.** A
  `u64` wasm parameter arrives as a JS `BigInt` — a crossing I have not probed; numbers would lose 64-bit addresses.
- **SHA-256 in `pyjson.ts`**, next to the sync `sha1Hex` (`guide §17.4` allows "a small JS implementation"). It only
  fills `Evidence.files`; keeping it out of Rust keeps the ABI about parsing.
- **entropy, `kind_of`, the `hex`/`address` shaping are TypeScript**: they are `ops_ui.py`, not parsing. `entropy`
  reproduces `Counter`'s first-appearance order and Python's `round(x, 3)`; the recordings will show if `Math.log2`
  or the rounding needs Python's exact behaviour.
- **Ops registered from `host.ts`** (which owns the `Engine`), importing `./engine` for `OPS`: registering from
  `engine.ts` would be an ESM init cycle (`OPS` in TDZ while the op modules run).
- **`live()` lambdas in these ops stay `NotPorted`**: no op here needs one; `Engine.apply` therefore needs no host
  reference.
- **Recorded answers live in the ticket's `scripts/`**, not `golden/` (that is `tools/golden/record.py`'s output).
- **Error messages keep the original's text** (`Address 0x2000 is outside dwxread`, `Expected at least 1 row, found
  0`); `prop()`'s "Did you mean" hint is dropped (not compared; porting `difflib` is not worth it).

## Left out

- Every other op: `bin.fns/symbols/imports/strings/arch/at/…`, the rest of `rows.*` and `value.*`, `fn.*`, `doc.*`.
- Mach-O and fat binaries; ELF32; more than one image.
- `Engine.key`/memo (the plan identity and `fingerprint`), whose absence changes only how often an op runs.
- The page: no change under `web/src/ui/` or `web/src/app/`.

## Revision after review

Checked each item against the original first.

**Accepted — floats.** `bench.py:748` hashes with `json.dumps(..., default=str)`, so an entropy is written `0.0`,
`3.0`, `-0.0`; `pyjson.pyNumber` writes `0`, `3`, `-0.0`. Probe (`scripts/06-cosplay-B-sections/02-probe-json-guard.py`):
libtlv's `.eh_frame` and `.got` answer `entropy: -0.0`, `.bss` `0.0`. So the engine's floats are marked (`PyFloat`,
a `Number` subclass `dumps` writes with `pyFloat`), and a tile's `value`/`context` and `Runner.eval`'s answer are
unboxed to plain numbers before they leave the worker.

**Accepted — no `bigint` in rows.** Sections carry `start: number` internally; rows hold `size` as a number and
`address` as `"0x…"`, as the original prints them. Addresses cross the ABI as one `u64` parameter (probed in
`/tmp/rewb-probe`: a JS `BigInt` argument arrives intact as `140737488302137`), so no halves, and sections' addresses
are JSON numbers.

**Accepted — `json()` guard.** Probe: a tile that is the binary answers `A ElfFile has no printed form`, so
`Engine.run` jsonifies and a `Binary` refuses to print with that message.

**Cut — SHA-256.** `Evidence.files` keeps only names in a tile (probe evidence: `files: ["dwxread"]`), so
`sha256Hex`/`pyjson.ts` and the dedup table go. `Engine.files` is keyed by path, like `g.files`.

**Framework — version.** `Cargo.toml` → `0.2.0`, so a stale module fails `rewb.ts`'s check.

**Framework — live before the recording.** `App.choose` keeps a `ReplayRunner` while the body stands, so the
`sections` preset would show `/usr/bin/ls`'s tiles after Controls pick `demo:dwx`. A forced run (a param or an action
changed) now tries a fresh live `Runner`; if ops are still missing, `App.fallback` puts the recording back.

Plan otherwise unchanged.

## Report

**Why the eleven passed.** The nine ops came from the original's own plans (probe, Step 1), not from reading the preset:
`rewrite.js` turns `>` and `===` into `value.gt` and `value.eq`, and the recording compares exactly the fields the task fixes. My eight
recorded workspaces already covered `sections-dwx`/`sections-libtlv` (same preset, same demos), `all-proto`,
`code-stripped`, `first-empty`, `text-bytes`' reads on dwx/proto, `bss-and-big`, and a `sections` preset switched to
`demo:dwx` by a dispatch. Not covered by mine: `dense-shapes` (`s.entropy > 5` — `value.gt` over a marked float, which
worked because `plain()` unwraps `PyFloat`), `bad-column` (`There is no 'nmae' here`), `no-file`
(`No demo file is called 'nope'`, thrown by `vfs.resolve` before any op), and `.text` bytes of `libtlv@2.4.0` (my
libtlv tiles only recorded its refusals).

**Still fragile.** `web/src/worker/ops_ui.ts:26-28`: `roundPy` agrees with Python's `round(x, 3)` on every recorded
entropy, but a value within an ulp of a tie would differ. `ops_ui.ts:43`: a value that is not a file answers
`Expected a file, found …`, where the original raises an `AttributeError` (`binq problem: …`). `ops_ui.ts:69`: an
address that is a function is `NotPorted`. `web/src/worker/engine.ts:118-119`: the evidence keeps the file name and an
empty value, no sha256, so `fingerprint` cannot be ported on top of it; `engine.ts` has no memo, so a plan that
mentions `bin.sections` twice parses and reads twice. `rust/rewb-wasm/src/elf.rs:46-54`: only x86_64 and arm64 are
read, other machines get a name I invented; ELF32 is `NotElf`, which the original reads. `elf.rs:127-131` writes section
addresses as JSON numbers: exact below 2^53 only.
`rust/rewb-wasm/src/lib.rs:92`: a handle that is not open answers `OUTSIDE` rather than an error.
`web/src/worker/app.ts:219`: a forced run of a *replayed* bench now runs its script before replays again — a cost, and
`app.replays` can name a different op set afterwards. Not ported: `bin.info`, the other `rows.*`/`value.*`, `live()`
lambdas, Mach-O.

**What the review changed.** The float marker. Without it `pyjson.pyNumber` writes an entropy as `0` and `-0`, so
`dense-shapes`, `bss-and-big` and every ribbon/entropy tile would hash differently (libtlv's `.eh_frame` is `-0.0`);
the `json()` guard and "no `bigint` in rows" are the other two must-changes, the latter because `28n === 28` is false.

**What cost the most.** Learning how a preset becomes a plan: `record()`, `rewrite.js`, `bound` nodes and the
`bin.sections`/`bin.bytes` methods that live in `ninq/ui`, not `binq`'s prelude — plus the Python recording loop
(in-process `App`, `<state>` placeholders, a read-only state copy).
