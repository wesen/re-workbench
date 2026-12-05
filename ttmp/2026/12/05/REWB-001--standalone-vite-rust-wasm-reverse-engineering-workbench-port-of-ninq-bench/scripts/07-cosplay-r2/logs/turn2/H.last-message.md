Turn 2 is done. Everything below is committed on `cosplay-r2-h`.

## What I built

**Rust (`rust/rewb-wasm`)**
- `src/elf.rs` (new): `parse()` reads the ELF header, the section table (names via `shstrtab`) and the `PT_LOAD` segments — bounds-checked throughout, keeping only sections with an address and a size (`elf.py:74`, `ElfBinary`'s filter) and `PT_LOAD`s with a memory size. `to_json()` writes `{arch, entry, sections:[{name,start,end}], segments:[{start,end,offset,size}]}` with hex-string addresses; failures answer a tag (`!program`, `!machine:X`, `!unsupported:32-bit`). Test: every demo parsed out of `golden/bundle/state/` matches LIEF (`golden/elf.json`) for arch, entry, sections, segments, and the JSON re-reads.
- `src/lib.rs`: `rewb_elf_info(ptr, len)`; `set_out` is `pub(crate)`. `web/src/worker/wasm/rewb_wasm.wasm` committed.

**Worker (TypeScript)**
- `pyjson.ts`: `PyFloat` marker, `unwrapPyFloats`, `pyRound` (Python's `round(x, digits)`, halves to even), and `dumps` writes a `PyFloat` with `repr()`.
- `engine.ts`: `Engine.host/files/apply/uses/json` (`A ElfFile has no printed form`), `value()` for `lambda`/`live`/`$big`/`$bytes`, and the ops `bin.open`, `value.prop/eq/ne/lt/le/gt/ge`, `rows.map/where/first`; `NotPorted` moved to `protocol.ts` (re-exported).
- `binary.ts` (new): `Binary.read` (must fit one segment, zero-padded past its file bytes), `openProgram`.
- `ops_ui.ts` (new): `entropy`, `kindOf`, `bin.sections`, `bin.bytes`.
- `difflib.ts` (new): `closest` (SequenceMatcher ratio, cutoff 0.5, n=3).
- `host.ts`: public `machine()`, `big()` unwraps floats, engine gets its host, imports `ops_ui`. `runner.ts`: hash the marked value, then unwrap `value`/`context`. `app.ts`: `choose(..., retry)` — a forced rerun (parameter change) tries live first.

**Recordings & tests**
- `golden/sections.json` re-recorded (11 workspaces: 7 demos, the whole `c-sections.js` preset on `demo:libtlv`, and three failure benches), `golden/elf.json`, `scripts/06-cosplay-H-sections/{02-record-sections.py,04-probe-errors.py}`.
- `web/src/test/sections.test.ts` (24 tests): run fields, every tile incl. hash as recorded, the ELF facts and reads, and the replayed→live rerun; `web/src/test/difflib.test.ts`.

## Checks
- `npx tsc -b`: clean. `npx vitest run`: **8 files, 198 tests passed**. `rust/build.sh --test`: **3 passed**. `npx vite build`: builds.

## Review items
Accepted 1–4 and the framework item, each verified first: hash diff `39c103a0da91f6ee` vs recorded `a75cc86d7dce75e4`; recorded `A ElfFile has no printed form`; recorded `Address 0x2000 is outside libtlv.so.2.4.1` (and 512 bytes → `…outside dwxread`). The `closest` "cut" I kept but small — it only changes a script-time `problem`, pinned by `sec-problem`. Failures recorded in the diary: `TS2352` on `a.args`, `TypeError: … (reading 'k')`, and `-0` vs `0` in my test's `asRecorded` (JSON round-trip) while the worker's value was right.

## Left out
Mach-O (toy driver, `epson:` files → `NotPorted`, still replayed), `bin.info/arch/fn/symbols/strings/at`, rows/value ops beyond those listed, engine `key/memo/fingerprint` and `sha256` in evidence, `Binary.section_at`/`constant`.

## Last commit
`5a9bf4e` (previous: `29681d8`)
