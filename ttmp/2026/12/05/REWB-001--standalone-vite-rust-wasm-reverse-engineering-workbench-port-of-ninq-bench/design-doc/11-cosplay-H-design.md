---
Title: cosplay-H design
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - wasm
    - rust
    - reverse-engineering
    - binary-formats
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/worker/engine.ts
      Note: Engine gains host, files, apply(); bin.open and the rows/value ops (engine.py)
    - Path: repo://web/src/worker/ops_ui.ts
      Note: new; bin.sections, bin.bytes, entropy, kind_of (ops_ui.py)
    - Path: repo://web/src/worker/binary.ts
      Note: new; Binary.read/section_at and open_program (macho.py, elf.py)
    - Path: repo://rust/rewb-wasm/src/elf.rs
      Note: new; ELF headers, sections and load segments
    - Path: repo://golden/sections.json
      Note: recorded from the original; the answers of the scripts the port must compute
    - Path: repo://golden/elf.json
      Note: recorded from LIEF; sections, segments and reads per demo program
ExternalSources: []
Summary: "The sections bench, live in the worker: ELF parsing in Rust, the ops and rows in TypeScript."
LastUpdated: 2026-12-05T16:40:00-05:00
WhatFor: ""
WhenToUse: ""
---

# cosplay-H: `bin().sections()` and `bin().bytes()` computed in the worker

## What I will build

Evaluating the plan of a sections bench stops today at `bin.open`, the first op the worker lacks, so the bench is
replayed. I will port that op and the ones such a plan needs, following the original file by file, and move the
object-file parsing into the Rust crate the worker already loads.

- `rust/rewb-wasm/src/elf.rs` (new) + `rewb_elf_info(ptr, len)`: parse an ELF program's header, section table
  (names from `shstrtab`) and `PT_LOAD` segments; answer JSON `{arch, entry, sections: [{name, start, end}],
  segments: [{start, end, offset, size}]}`, addresses as hex strings. `lib.rs` registers the export; `rewb.ts`
  gains `rewbElfInfo(bytes)`.
- `web/src/worker/binary.ts` (new): `Binary` — `path`, `arch`, `sections`, `segments`, `read(address, size)`,
  `section_at(address)`: the `macho.py: Binary` methods both formats share (outside every segment raises
  `Address 0x… is outside <name>`; past a segment's file bytes it is zero-padded); and `openProgram(path, data)` =
  `elf.py: open_program`, which answers a `Binary` for ELF and `NotPorted` otherwise.
- `web/src/worker/ops_ui.ts` (new): `entropy`, `kind_of`, `bin.sections`, `bin.bytes`, from `ninqlib/ops_ui.py`.
- `web/src/worker/engine.ts`: `Engine` gets `host` (as `engine.py: self.host`), `files` (open programs by path),
  `apply(fn, item)` for recorded lambdas (the `bound` map exists), `uses` for evidence, and the ops `engine.py`
  holds: `bin.open`, `value.prop`, `value.eq`, `value.gt`, `rows.map`, `rows.where`, `rows.first`, with the Python
  messages and type names. `host.ts` makes `machine()` public so `bin.open` refuses a recording-machine file as
  `do_fmt_read` does.
- `web/src/worker/difflib.ts` (new): `closest()` = `errors.py: closest` (`get_close_matches`, n=3, cutoff 0.5),
  for `value.prop`'s hint.

## The input I support

- Programs: 64-bit little-endian ELF, x86-64 or arm64 — the seven demo binaries under
  `golden/bundle/state/demos/`. Anything else (Mach-O, the toy driver, another machine word or byte order) raises
  `NotPorted`, so a bench reading it is replayed as today; a machine-root path (`/usr/bin/ls`, the default) keeps
  raising `NotPorted('file:/usr/bin/ls')`, as `do_fmt_read` already makes it.
- Scripts: `bin(path)`, `.sections()`, `.bytes(address, size)`, and on rows `.where`, `.select`/`.map`, `.first`,
  `.run`; inside those lambdas property reads, `===`, `!==`, `>`, `<`, `>=`, `<=` (which reach `value.prop`,
  `value.eq`, `value.gt`, …) and object literals. After `.run()` a row is plain JSON, so the rest works as it is.

## How I test it against the original

Two recordings, both made by scripts in `scripts/06-cosplay-H-sections/` and committed with them:

- `golden/sections.json`: eight workspaces run through the original's `server.App` in-process on a copy of the
  state folder — one per demo binary (the preset's shape: `.where(s => s.size > 0)`, a `.where(s => s.name ===
  '.text').first().run()`, a `.select`, `b.bytes(pick.address, 64)`), plus one whose four tiles each make an op fail
  (misspelled column, `.first()` of no rows, bytes outside the file, a demo that is not there). The test
  (`web/src/test/sections.test.ts`) creates the same workspaces in the worker `App` and compares the tiles' kind,
  title, opts, value, evidence, error, status and hash and the run's fields with `live.test.ts`'s method, including
  its `<state>` and re-hash handling.
- `golden/elf.json`: per demo program, what LIEF gives for `sections` and `segments`, and the bytes of three reads
  (a section's start, the zero-padded tail of the last segment, an address outside every segment). The Rust test in
  `elf.rs` parses the bundle's file bytes and compares.

## Decisions, and the simpler alternatives

- **Rust answers facts, TypeScript answers the ops.** Alternative: a handle table of open programs, as the guide's
  `Core` sketch has (`open` → handle). Rejected: the files are 15 KB and parsed once per run, and stateless keeps
  the C ABI as it is (bytes in, JSON out). Alternative: read in Rust too (`rewb_elf_read`). Rejected because
  `Binary.read` is shared with Mach-O in `macho.py`; it belongs in `binary.ts`, so `bin.bytes` and `bin.sections`
  share one path and the zero-padding rule is written once.
- **Entropy is TS, with Python's rounding.** `Math.round` rounds halves up, `round(x, 3)` to even, so the test
  compares every demo section's entropy and I fix the rounding if any differ.
- **`closest` is ported rather than approximated.** Alternative: always answer `It has: …`, which `errors.py` says
  when nothing is near; it differs only in the wording of a hint a script-time typo shows.
- **New ops keep the existing `OPS` registry**, so an unported op still throws `NotPorted` and a bench falls back
  to its recording with the op named in the replay banner. Nothing in `app.ts` or the replay path changes.

## Left out, and why

- Mach-O (the toy driver, `epson:` files): the demo set is ELF, so a Mach-O file raises `NotPorted` and those
  benches stay replayed.
- `bin.info`, `.arch`, `.fn`, `.symbols`, `.strings`, `.at`: not in this task; they want symbols and disassembly
  (P2).
- `rows.sort/limit/count/one/at/keyBy/pick/unique/join/...`, `value.*` beyond `prop/eq/gt`, `value.is`, `strict`,
  `expect`: one line each in `OPS` when a bench needs them.
- `engine.py: key/memo/fingerprint`, and `sha256` in `Evidence.files` (no tile shows it; it belongs with
  `fingerprint()` and `bin.sha256`).
- The engine's `json()` guard: these scripts never `.run()` a `Binary`.

## Revision after review

I checked every must-change item against the original first.

- **Floats in the hash: accepted.** Recorded: `dumps([3.0, -0.0, 0.0])` must write `3.0`, `-0.0`, `0.0`; `pyjson`'s
  `pyNumber` writes `3`, `0`, `0` today, and `golden/sections.json` holds all three (`-0.0` in libtlv, `3.0` in
  proto and shapes). I re-hashed a recorded tile the JS way and got `39c103a0da91f6ee` against the recording's
  `a75cc86d7dce75e4`. So: engine floats become a `PyFloat` marker (`pyjson.ts`), `dumps` writes it with `pyFloat`,
  and it is unwrapped at the two boundaries where Python's JSON text has already lost the distinction — the door
  (`host.ts: big`) and a tile's `value`/`context` after its hash is taken.
- **The test compares the recorded hash: accepted.** No hashed field of these tiles (`kind`, `opts`, `value`,
  `error`, `context`, `evidence`) names `<state>`, so `live.test.ts`'s re-hash would only hide this bug.
- **`json()`: accepted.** Recorded on `demo:libtlv`: the tile's error is `A ElfFile has no printed form`, so
  `Engine.run` ends in a `json()` that raises for a `Binary`, as `engine.py:411`.
- **Sections filter and reads: accepted.** The address-and-size filter is `ElfBinary`'s (`elf.py:74`), so `elf.rs`
  drops those sections; a read must fit inside one segment, as `Binary.read` does. Recorded: the preset's shape on
  `demo:libtlv` fails with `Address 0x2000 is outside libtlv.so.2.4.1`.
- **`closest`: kept small.** Tile errors carry the message only, so no recorded answer depends on it; it changes only
  a script-time `problem`, where I port `difflib.get_close_matches` rather than drop the hint.
- **A rerun tries live first: accepted.** `App.choose` retries live when the run is forced (a parameter change), and
  falls back again if ops are still missing, so the seeded `sections` bench opens live once Controls choose a demo.

The plan changes: `pyjson.ts` (marker), `host.ts` (`big` unwraps), `runner.ts` (hash before unwrap), `engine.ts`
(`json`), and `elf.rs` drops the sections the ELF cannot use.

## Report

**Why these passed.** One path per job: `sections()` builds the rows once (Rust tables, `read` per section, entropy,
`kind_of`) and every filter is `rows.where` over them, so cases my recordings did not name still run the code they
did exercise. Mine covered the preset on `demo:dwx` and exactly on `demo:libtlv` (`sec-preset-libtlv` is
`c-sections.js` with only its default file changed), `.text` plus a 64-byte read on `demo:libtlv@2.4.0`, `.first()`
of no rows, the misspelled column, the missing demo and every hash. They did not cover what the suite did: an
unfiltered `.sections()` as a table (`all-proto`, `bss-and-big`), a filter on `kind` (`code-stripped`), and
`entropy > 5` (`dense-shapes`) — the one place a `PyFloat` is compared with `>`, not printed. `control-files` is the
pre-existing `i-files` bench, guarded by the repository's own suite (150-odd tests) against my `App.choose` change.

**Still wrong, missing or fragile.**
- `web/src/worker/binary.ts:52` — a Mac program (toy driver, `epson:` files) is `NotPorted`, so those benches still
  replay; `elf.rs:59` refuses 32-bit and big-endian files the same way.
- `web/src/worker/ops_ui.ts:55` — `.bytes(numericAddress)`: Python's `b.function_names and at` and `Fn` branch have
  no port here, so I take the number as an address (losing precision above 2^53).
- `web/src/worker/difflib.ts:59` — `heapq.nlargest` breaks equal scores by the word descending, my stable sort by
  input order: unreachable in the twelve checked cases, reachable in principle.
- `web/src/worker/app.ts:219` — a forced rerun tries live first, and `app.ts:229` falls back only when an op is
  missing: a live attempt that fails for another reason (a script error) would show that error, not the recording.
- `web/src/worker/runner.ts:389` — only `value`/`context` are unwrapped; `ops_ui.ts:15` sums with `Math.log2` where
  Python uses `math.log2` (the demos agree to the last bit, other data may not).
- `web/src/worker/engine.ts:138` — `pyType` invents `ElfBinary` for the one message naming a program's type.

**Which review item mattered.** The first: floats in the tile hash. Without it `pyjson` would write libtlv's `-0.0`
entropy as `0` and every integral one as digits, so `sections-libtlv`, `sections-dwx`, `all-proto`, `bss-and-big`
and `dense-shapes` would have differed in `hash` alone — invisible in the values, and hidden by my planned re-hash
(item two, which I also took).

**What cost the most time.** The float distinction: finding it, then making my test stop hiding it (`JSON.parse`
turned `-0` into `0`). Second, recording around a read-only shared state whose recorder `chdir`s into `imports/`:
read-only folders, workspace names without `@`, absolute output paths.
