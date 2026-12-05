---
Title: cosplay-A design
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
Summary: "bin(path)/.sections()/.bytes(), rows.where/first/select and lambda property reads and comparisons computed live in the worker: an ELF64 parser in rust/rewb-wasm, the ops in TypeScript, tested against answers recorded from the original"
LastUpdated: 2026-12-05T16:42:42-05:00
WhatFor: "The work of cosplay-A: making the sections/bytes/rows ops live"
WhenToUse: "When porting more engine ops, or when a sections bench replays instead of computing"
---

# cosplay-A design: sections, bytes and rows in the worker

## Executive Summary

A workspace script that lists sections, reads bytes or picks rows today stops at its first plan op (`NotPorted`)
and the bench is replayed from its recording. This adds the ops the plan needs — `bin.open`,
`bin.sections`, `bin.bytes`, `rows.where`, `rows.first`, `rows.map` (`select`), `value.prop` and the comparisons —
with the object-file parsing in `rust/rewb-wasm`, so those benches compute live and give the tiles the original
gives, hash included.

## Supported input domain

- Files in the worker's VFS that are **ELF64, little-endian, x86-64 or aarch64**: the seven demo binaries (all of
  them are, `file(1)` on `golden/bundle/state/`). A format the port does not parse raises `NotPorted`, so its bench
  keeps replaying instead of answering wrongly.
- Scripts that use only: `bin(path)` with `demo:`, `epson:` or VFS paths; `.sections()`; `.bytes(address, size)` with
  the address as `'0x…'` text or a number (the size is clamped to 65536, as the original clamps it); on rows `.where(fn)`, `.first()`, `.select(fn)`,
  `.run()`; in the functions property reads and `===`/`!==`/`<`/`<=`/`>`/`>=`.
- A file of the machine the recordings were made on (`/usr/bin/ls`, the `sections` preset's default) stays replayed,
  with the reason `file:/usr/bin/ls` — the same reason `layout` already gives.

## Where it goes

| File | What |
| --- | --- |
| `rust/rewb-wasm/src/lib.rs`, `elf.rs` | ELF64 section and program headers; C-ABI `rewb_open`, `rewb_read`, `rewb_reset`; `web/src/worker/wasm/rewb_wasm.wasm` recommitted |
| `web/src/worker/rewb.ts` | `rewbOpen(bytes)` / `rewbRead(handle, address, size)` over the module's out buffer |
| `web/src/worker/ops.ts` | binqlib/engine.py's ops I port: `bin.open`, `rows.where`, `rows.first`, `rows.map`, `value.prop`, `value.eq/ne/lt/le/gt/ge` |
| `web/src/worker/ops_ui.ts` | ninqlib/ops_ui.py: `bin.sections`, `bin.bytes`, `entropy()`, `kind_of()` |
| `web/src/worker/engine.ts` | one `OPS` table composed of both modules', `Engine.host`, `Engine.files`, `apply()`, `uses()`/`assume()`, `json()` |
| `web/src/worker/host.ts` | `engine.host = this`; `machine()` becomes callable from `bin.open` |
| `web/src/worker/pyjson.ts` | `PyFloat`: a Python float hashes as `0.0`/`-0.0`/`3.0`, and `plainNumbers` drops it again |
| `web/src/test/sections.test.ts`, `golden/sections.json` | the test and the answers it compares with |

## Testing against the original

`<ticket>/scripts/06-cosplay-A-sections/01-record-sections-oracle.py` (written, run) starts `server.App` in-process
on a copy of the shared state folder and records `App.run(name)` for 14 workspaces: the `sections` preset verbatim
(for `demo:dwx` and `demo:libtlv`, the only demos its choice list offers, at the smallest and largest size), a
where/first/select/run/bytes script for each of the seven demos, and two cases for failing tiles (`first()` finding
nothing, a column that is not there, bytes outside every segment, a value with no printed form, a size past the
clamp). Answers go to `golden/sections.json`.

The test creates each workspace with that script, runs it in the `testApp()` App, and compares kind, title, opts,
value, error, evidence, status, paths and tags of every tile, plus the tile `hash`. The hash is what pins the
formatting of floats and of hex addresses, and it is compared with the recorded hash, not with a re-hash. A second
test runs the shipped `sections` bench (replayed, `/usr/bin/ls`), chooses `demo:dwx` and 64 bytes in Controls, and
compares the tiles it then computes with the recorded preset case.

## Decisions

**ELF parsed by hand in Rust, not with the `object` crate.** Probed: `cargo add object --offline` fails
(`no matching package named 'ruzstd'`, a dependency of `object 0.39.1`), and so does `sha2`; the crate's lock has no
such dependency and the build must work without a network. A hand parser is ~120 lines and keeps elf.py's semantics
exactly (sections with `sh_addr` and `sh_size`; `PT_LOAD` content padded with zeros to `p_memsz`; the
`Address 0x… is outside <file>` refusal).

**Section entropy and kind in TypeScript, not Rust.** The guide's API sketch puts entropy in the core; `entropy()`,
`kind_of()` and `bin.sections` are `ninqlib/ops_ui.py`, and the brief puts the ops in TypeScript. Keeping them there
also keeps `-0.0` and the `round(x, 3)` the original applies.

**No `sha256`.** `Engine.uses` records one, but every printed form of the evidence keeps only file names, so nothing
in the answer domain shows it; the file table keeps the path and the arch.

**A `PyFloat` marker, hashed and then dropped.** `json.dumps(0.0)` writes `0.0`, `-0.0` stays `-0.0`, and `3.0` is not
`3`; a JS number cannot tell them apart and the tile hash depends on it, so `entropy()` answers a marked number and
`Runner.evaluate` hashes it, then hands the page plain numbers.

**One `Bin` value, not a file and a slice.** Python's `bin.open` returns a `MachFile` and each op calls `.arch()`.
The port parses exactly one slice at `open`, so `bin.open` returns it ready; `.arch()` stays `NotPorted`.
`Engine.json` guards it: a tile whose plan is `bin(path)` fails with `A ElfFile has no printed form`, as the original's
`Engine.json` does.

**`bin.open` refuses a machine file with `NotPorted`**: letting it fail with a read error would turn a replayed bench
into a broken one.

**Hints that need `difflib` are dropped.** `value.prop`'s message (`There is no 'nope' here`) is kept; the
`Did you mean entropy or name?` hint is not, because `difflib.get_close_matches` is not ported. Tile errors carry the
message only, so no tile changes.

## Left out

Other ops (`rows.count/at/last/sort/…`, `bin.info/symbols/fns/at`, the rest of `value.*` including
`value.logic`/`value.not`, so `&&`, `||` and `!` are outside the domain), Mach-O and ELF32, the toy driver,
`Engine.key`/memoization/`fingerprint`, symbol and function tables, `prop()`'s int-address-to-hex rule (these rows
already carry hex text), and every other op the replayed benches still wait for.

**Later:** the rest of the ops below `bin.sections` (`bin.fns`, `fn.il`, …) as their phases land; the machine files
through the optional local runner (D15).

## Revision after review

**Accepted.** (1) `PyFloat` stays, but not inside a tile's value: `Runner.evaluate` builds the hash from the value
*with* the markers and then hands the page plain numbers (`plainNumbers`, `-0` kept). Whole floats were the case I had
missed: `.eh_frame_hdr` of proto, proto-stripped and shapes has entropy `3.0`, which `dumps` would write `3`. Mixed
values also break `value.eq` and `wire()`, as the review says; `host.big()` had the same hole and now passes a
`Number` through instead of answering `{}` (the A-rows-dwx test found it). (2) `Engine.json` is ported, so a tile
whose plan is `bin(path)` fails with `A ElfFile has no printed form` (recorded). (3) The size is clamped, not refused
(recorded: `b.bytes('0x4020', 100000)` answers 65536 zero bytes, entropy `-0.0`). (4) `value.logic`/`value.not` are
cut: outside the brief's list. (5) No `sha256`: no printed form shows one. (6) The toy driver leaves the stated
domain.

**Rejected.** A separate `rewb_sections` entry: `rewb_open` answers the handle and the section table in one call, so
each job keeps one path. Nothing else in the review was wrong.

**Changed in the plan.** Handles live in the module and are dropped by `rewb_reset`, called from
`BenchHost.dispose`; `Engine.files` (path → handle) is per host, as `engine.py`'s is. And a rerun gets one rule: a GET
with the recorded script keeps the recording, while every rerun (`force`: a new script or a changed state) tries the
script live first and falls back if an op is still missing — `App.choose` no longer keeps a `ReplayRunner` across a
parameter change, which `the sections preset with a demo file chosen in Controls` pins.

## Report

**What made the 11 pass.** The hash comparison in my own test (`sections.test.ts`, recorded hash, never a re-hash) is
what forced the two things the suite is sensitive to: every entropy is a Python float (`3.0`, `0.0`, `-0.0`) and every
address is the original's hex text. My recordings covered `sections-dwx`, `sections-libtlv`, `first-empty`,
`bad-column`, `text-bytes` and the plan forms of `all-proto`; they did **not** cover `dense-shapes` (an entropy
compared with a number, `s.entropy > 5` — the case `plain()` in `ops.ts:25` unboxes for), a filter on `kind`, or
`no-file` (`bin('demo:nope')`, whose message comes from `vfs.ts:93`). Those passed by construction, not by test.

**Still wrong, missing or fragile.**

- `app.ts:219` — a rerun of a replayed bench re-runs its script every time it is dispatched; `layout` pays that on
  every action.
- `ops_ui.ts:58` — `bin.bytes` with something that is neither text nor a number (the original has an `Fn` branch)
  reaches `BigInt(NaN)` and the door reports `This is nested too deeply` (`host.ts` RangeError), not a real message.
- `ops.ts:57` — `value.prop` uses `name in row`, so a prototype member (`s.toString`, `s.constructor`) answers a
  function where the original raises.
- `ops.ts:124` — `x === y` is not Python's `==` (`1 == True`).
- `ops_ui.ts:16,18` — `Math.log2` and `toFixed(3)`: a value within ~1e-13 of a rounding boundary could differ from
  glibc's `log2` + `round`; untested and unobservable in these files.
- `engine.ts:164` — a null-prototype object is refused as unprintable.
- Section names that are not UTF-8 come back `from_utf8_lossy` (`elf.rs:90`).

**The review item that changed the implementation.** Item 1: `PyFloat` out of tile values, hashed and then dropped.
Without it `host.big()` (`host.ts:361`) answered `{}` for every entropy handed to the script, so `code-stripped`,
`dense-shapes` and `all-proto` would have had `{}` where the original has a number, and `wire()` would have done the
same to the page. My own `picked`/`first` tiles showed exactly that before the fix.

**What cost the most time.** The recorder's surroundings, not the port: the shared state copy arrived read-only, its
toy driver folder is keyed by the compiler's path (`toy.py`), the script `os.chdir`s so `argv` paths must be resolved
first, and `app.create` silently keeps an existing workspace (four failures before the first answer).
