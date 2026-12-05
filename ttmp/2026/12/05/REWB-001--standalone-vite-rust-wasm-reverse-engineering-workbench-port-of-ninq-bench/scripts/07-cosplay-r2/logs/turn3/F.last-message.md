Report written, no code changed, two files committed.

## The four answers, in short

**1. Why they passed, and what my tests did or did not cover.** All eleven go through one path (`bin.open` → Rust `object` loader → `bin.sections`/`bin.bytes` → rows/value ops), and the parts that could differ were pinned by measurement, not opinion: LIEF's section/segment tables, Python's `Counter`-ordered float sum and half-even `round(x,3)`, and the tile hash over Python's `0.0`. My own tests already covered **seven** whole — `sections-dwx` (the identical preset), `all-proto`, `first-empty`, `text-bytes`, `bad-column`, `bss-and-big`, `control-files` (via `live.test.ts`) — **three** only in pieces — `sections-libtlv` (the preset on a 16-byte `.rodata`), `code-stripped`, `dense-shapes` — and **one not at all**: `no-file`, which passes on `vfs.resolve`'s pre-existing `No demo file is called 'nope'`.

**2. Still wrong, missing or fragile** (none of it exercised by the suite): `elf.ts:56` blames every non-ELF on the Mach-O loader (so a corrupt file replays instead of saying "is not a Mac program file"); `ops_ui.ts:76` uses `parseInt(at, 16)` where Python has `int(at, 16)`; `ops_ui.ts:66` copies up to 1 MB per section through the ABI, one call each; `engine.ts:144` records no `sha256`, so `fingerprint`/`why`/`report` can't come next; no plan memoisation; `closest.ts:9`'s autojunk path (≥ 200) untested; `rust/rewb-wasm/src/lib.rs:215` never reuses a closed file slot; `app.ts:219` makes a forced run of a replayed bench pay a live attempt first.

**3. The review item that changed the implementation: the float marker (#2).** Without "hash with the markers, then plain numbers in the value", every tile holding an integral entropy (`all-proto`'s `.bss` 0.0, `bss-and-big`, both `c-sections` ribbons) would have hashed `0` instead of `0.0` and `wire()` would have sent `{}` — most of the eleven would have failed. Review item #3 (compare the recorded hash, never re-hash) is what made my own test able to see that at all.

**4. What cost the most time.** Reading the original to find where a word actually lives (`b.sections()` is added by `ui.js`, not `prelude.js`; `ui.hex({title: …})` forces `.run()`), and then the two places a Python float escaped — `host.ts:363` (`big()` flattening it into `{value: …}`) and `engine.ts:156` (`json()` printing an `ElfFile` as a dict) — each found only by a failing tile.

## Commit

`66db3d9` — "REWB-001 cosplay-F: report on the hidden acceptance run (11 of 11)" (previous: `1398b0c`, the one the suite ran against).
