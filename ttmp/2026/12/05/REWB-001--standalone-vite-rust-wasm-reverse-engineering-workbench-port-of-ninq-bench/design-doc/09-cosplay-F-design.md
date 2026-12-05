---
Title: cosplay-F design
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
Summary: "Design: sections, bytes and row ops on the demo ELF binaries, computed live in the worker (Rust loader, TypeScript ops), tested against answers recorded from the original."
LastUpdated: 2026-12-05T16:45:00-05:00
WhatFor: "What to build in turn 2 of cosplay-F, and how it is checked against the Python original."
WhenToUse: "Read before changing the engine ops, rust/rewb-wasm's ELF side, or golden/engine-sections.json."
---

# cosplay-F design: sections in the browser

## Executive Summary

A bench that lists a binary's sections, picks rows out of them and reads bytes now computes in
the worker instead of being replayed: `bin(path)`, `.sections()`, `.bytes(address, size)`,
`.where(fn)`, `.first()`, `.select(fn)`, `.run()`, and inside the lambdas property reads, `===`
and `>`. Object-file parsing is Rust (`rust/rewb-wasm`); ops, rows and values are TypeScript in
the worker, following `binqlib/engine.py` and `ninqlib/ops_ui.py`.

## What I build, and where

- `rust/rewb-wasm/src/elf.rs` (new), `src/lib.rs`: ELF through the `object` crate — a table of
  open files, sections, byte reads — behind the crate's existing C ABI.
- `web/src/worker/rewb.ts`: `rewbElfOpen/Sections/Read`, version 0.2.0, new
  `wasm/rewb_wasm.wasm`.
- `web/src/worker/elf.ts` (new): `ElfFile`/`ElfBinary` (`binqlib/elf.py`) and `bin.open`.
- `web/src/worker/ops_ui.ts` (new): `bin.sections`, `bin.bytes`, `kind_of`, `entropy`
  (`ninqlib/ops_ui.py`).
- `web/src/worker/engine.ts`: `Engine.host`, `apply()`, `json()`, and the generic ops
  `value.prop`, `value.eq/ne/lt/le/gt/ge`, `rows.map/where/first` (with `plain`, `prop`,
  `need_rows`).
- `web/src/worker/pyjson.ts`: a float marker for Python-float numbers, and `sha256Hex`.
- `web/src/worker/host.ts`: `engine.host = this`; `import './ops_ui'` registers the ops.
- `web/src/test/engine-sections.test.ts`, `golden/engine-sections.json`,
  `scripts/06-cosplay-F/04-record-sections.py` (the recorder).

## Supported input domain

ELF files the bundle holds: the seven `demo:` names (six x86-64 files). A script using, on one
of them, only `bin`, `.sections()`, `.bytes(at, size)`, `.where`, `.first`, `.select`, `.run`,
property reads, and the operators `rewrite.js` turns into `value.eq`/`value.gt` and their
siblings (`===`, `!==`, `<`, `<=`, `>`, `>=`). `bin('demo:dwx').run()` gives the original's
`A ElfFile has no printed form`. Everything else keeps throwing `NotPorted`: those benches keep
replaying, and `/usr/bin/ls` stays one under `file:/usr/bin/ls`.

## How I test it against the original

`04-record-sections.py` runs `server.App` in-process on a copy of the state folder, as
`tools/golden/record.py` does, and records into `golden/engine-sections.json`: for each case (a
workspace made from a script source, then `app.run(name, force=True)`) the `script` and the run
as the original answered it — every tile's `kind, title, opts, value, error, evidence, status,
hash`, plus `problem`, `ids`, `params`, `notes`; and each demo's section table (`name, address,
size`) and sha256.

Cases: the `c-sections` preset opened on `demo:dwx` (created from the preset, then `params/set
file=demo:dwx` dispatched, as clicking the control does); one sections bench per demo binary;
one that calls `.run()` inside the script, as the preset does; three error cases (`.first()` of no
rows, bytes at `0x1`, a missing column).

`engine-sections.test.ts` creates each case in a fresh worker `App` (`app.create(name, null,
script)`), runs it, and compares the same fields with the `<state>` placeholder swapped as
`live.test.ts` does, and checks `app.replays` stays empty for these names. `sha256Hex` is checked
against the recorded digests; `rust/build.sh --test` compares `object`'s section table with the
recorded one. Full check: `npx tsc -b`, `npx vitest run`, `rust/build.sh --test`.

## Decisions

1. **`object` 0.36.7 for ELF, not a hand-written parser.** Probe: it is in the offline registry
   and builds; for all six demo files its section list equals LIEF's (name, address, size) and its
   LOAD segments give the same reads. Simplest alternative: ~150 lines of header reading in Rust —
   no dependency, but redoes what the guide gives to `object` (D4, §12).
2. **Entropy in TypeScript, in `ops_ui.ts`, matching `ops_ui.py` line for line** — counts in
   order of first appearance (Python's `Counter` order fixes the float sum) and Python's
   half-even `round(x, 3)`; checked against every recorded section entropy. Alternative: in Rust
   beside the bytes — same formula, but Python's rounding would live in Rust and send a float
   over the ABI for nothing.
3. **A float marker in `pyjson.ts`.** Probe: the sections bench's recorded `entropy` hash
   (`747af4aa4c2bf885`) comes out only when 0.0 is written `"0.0"`; with `0` it is
   `5f555e1a705ba116`. JavaScript cannot tell 0 from 0.0, so ops returning a Python float return
   a `PyFloat`: `dumps` prints it as `repr` does, `toJSON` unwraps it so the door, QuickJS and
   the page still see a number. `pyjson.ts` lacks this; the alternative (hashes modulo floats)
   would leave `hash`, a fixed field, wrong.
4. **The Rust ABI keeps its shape**: bytes in with `rewb_alloc`, the answer in the out buffer, a
   `RefCell<Vec<Option<Elf>>>` behind integer handles; `rewb_elf_sections` answers hand-written
   JSON, `rewb_elf_read(handle, addr_hi, addr_lo, size)` raw bytes, a failure the Python message
   ("Address 0x1 is outside dwxread"). Alternative: `serde_json` behind one JSON door — a
   dependency and a second binding style in this crate, for three fields.
5. **sha256 in JavaScript** (`pyjson.ts`, beside `sha1Hex`): the `sha2` crate is not in the
   offline registry (probe). Tiles never print it; `Evidence.files` carries it, as `Engine.uses`
   does.
6. **The recording goes to `golden/engine-sections.json`, not `golden/ws/`**, whose names
   `live.test.ts` pins to the presets.

## What I leave out

Mach-O (still `NotPorted`); LIEF's machine name in `… is for {machine}, which binq does not read`
(a table of common ELF machines, the debug name otherwise); `bin.fns/fn/arch/info/symbols/has`
and all of `fn.*`, which need symbols and a demangler; `rows.sort/limit/unique/keyBy/join/count/
pick/includes`, `value` arithmetic and `if/size/keys/at`, `live()` lambdas, plan memoisation,
`fingerprint`, `why`, `report`, `sources()`; guide updates. Each keeps its bench replayed until a
later cell ports it.

## Revision after review

**Accepted, and measured.** `0x1` is inside the first LOAD segment, which starts at 0: probe
`05-probe-bytes-errors.py` gives `b.bytes('0x1', 16)` → `{"address": "0x1", "size": 16, "hex":
"454c4602010100000000000000000003", "entropy": 2.092}`, while `b.bytes('0x2000', 0x1000)` →
`Address 0x2000 is outside dwxread` (also `0x1403f + 4` and `0x14040`, one past the segment end).
The error case becomes `bytes('0x2000', 0x1000)`. The markers stay out of tile values:
`Runner.evaluate` hashes `[kind, opts, value, error, context, evidence]` while the value still
carries them, then the tile's value gets plain numbers (`-0` kept), because `wire()` would turn a
`Number` object into `{}` and `toEqual` would not match. `plain()` and `value.eq` compare
`valueOf()`. My test compares the recorded `hash` directly, never re-hashing. sha256 is cut:
tiles keep file names only, and `uses()` records `{path, arch}` with a comment that
`engine.py`'s `sha256` belongs to `fingerprint`/`why`.

**Framework.** `object` is pinned `default-features = false, features = ["read_core", "elf"]`
(probe: the defaults need `ruzstd`, which is not in the offline registry; with the pin its
sections *and* segment contents equal LIEF's for all six files). Handles are freed by
`rewb_elf_close`, called from `BenchHost.dispose()`, so a thrown-away host takes its files with
it.

**A rerun tries live first.** `App.choose()` drops a ReplayRunner when the run is forced, not
only when the body changed: the seeded `sections` bench then computes live as soon as its
Controls name `demo:dwx`, and `fallback()` replays it again if an op is still missing. `bin.open`
reports a machine file as `file:<path>` first, so `/usr/bin/ls` still replays with that reason.

**Also added.** A port of `errors.closest` (`difflib.get_close_matches`), because `value.prop`'s
hint for a misspelt column comes from it; it is tested against pairs recorded from the original.

**Rejected.** Nothing.

## Report

**1. Why the eleven cases passed.** Every tile they compare goes through one path: `bin.open` →
`elf.ts` → `rewb_elf_*` → `bin.sections`/`bin.bytes` → the rows/value ops. The pieces that could
have differed were pinned by measurement, not by opinion: LIEF's section and segment tables (Rust
test), Python's `round(x, 3)` and `Counter` sum order (recorded table), and the tile hash over
Python's `0.0`. My own tests already covered `sections-dwx` (the same preset, recorded), `all-proto`,
`first-empty`, `text-bytes`, `bad-column`, `bss-and-big`, and `control-files` (via the whole suite).
`sections-libtlv` (the preset on a file whose `.rodata` is 16 bytes), `code-stripped` and
`dense-shapes` were only covered piecewise — the `.rodata` refusal by `f-sections-errors`, the
`entropy > 5` comparison by `f-sections-compare`. `no-file` I never tested: it passes on
`vfs.resolve`'s existing message.

**2. Still wrong, missing or fragile.**
- `web/src/worker/elf.ts:56`: any non-ELF is reported as needing the Mach-O loader; a corrupt or
  unknown file that Python calls "is not a Mac program file" instead replays.
- `web/src/worker/ops_ui.ts:76`: `parseInt(at, 16)` is not `int(at, 16)` (`'1_0'`, `'10x'`).
- `web/src/worker/ops_ui.ts:66`: up to 1 MB per section is copied out of wasm, one call per section —
  fine for the demos, slow for a real ELF.
- `web/src/worker/engine.ts:144`: `uses()` records no `sha256`, so `fingerprint`, `why` and `report`
  cannot be ported without a synchronous hash.
- No plan memoisation (`engine.py: Engine.key`/`memo`): a repeated `sections()` node is re-read per
  tile.
- `web/src/worker/closest.ts:9`: only nine recorded pairs; the `autojunk` path (≥ 200 elements) is
  untested.
- `rust/rewb-wasm/src/lib.rs:215`: the file table never shrinks or reuses a closed slot.
- `web/src/worker/app.ts:219`: a forced run of a replayed bench now always pays a live attempt first.

**3. The review item that changed the implementation.** The float marker (2). Without "hash with the
markers, then plain numbers in the value" the tiles holding an integral entropy (`all-proto`'s
`.bss` 0.0, `bss-and-big`, every `c-sections` ribbon) would have hashed `0` instead of `0.0`, and
`wire()` would have sent a `Number` object as `{}` — most of the eleven would have failed. Without
item 3 (compare the recorded hash directly) my test would have re-hashed those tiles and hidden it.

**4. What cost the most time.** Reading the original to find where a word lives (`b.sections()` is
not in `prelude.js` but added by `ui.js`; `ui.hex({title: …})` needs `.run()` first) — plus the two
places a Python float escaped (`host.ts:363`, `engine.ts:156`), each found only by a failing tile.
