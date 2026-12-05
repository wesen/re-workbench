Turn 2 complete: revised, implemented, tested, validated, committed.

## Review: what I checked, accepted, cut

- **`0x1` is inside — confirmed.** Probe (`scripts/06-cosplay-F/05-probe-bytes-errors.py`): `b.bytes('0x1', 16)` → `{"address":"0x1","size":16,"hex":"454c46020101…","entropy":2.092}`; `b.bytes('0x2000', 0x1000)` → `Address 0x2000 is outside dwxread` (also `0x1403f+4`, `0x14040+4`); `0x4020+65536` fits (zero-padded `.bss`). The error case is now `bytes('0x2000', 0x1000)`.
- **Markers out of tile values — accepted.** `Runner.evaluate` hashes with the markers, then the value gets plain numbers (`-0` kept); `wire()`/`toEqual` can't see a `Number` object. `plain()`/comparisons go through `valueOf()`.
- **Recorded hash compared directly — accepted** (no re-hash in my test).
- **sha256 cut — accepted**; `uses()` records `{path, arch}` with a comment that `engine.py`'s `sha256` belongs to `fingerprint`/`why`.
- **`object` pinned** `default-features = false, features = ["read_core","elf"]` (defaults need `ruzstd`, not offline; with the pin its sections *and* segment contents equal LIEF's for all six files).
- **Handle lifetime**: `rewb_elf_close`, called from `BenchHost.dispose()`.
- **Rerun tries live first — accepted**: `App.choose(name, source, r, force)` drops the ReplayRunner on a forced run, `fallback()` replays again if ops are still missing; `bin.open` reports machine files as `file:<path>` first, so `/usr/bin/ls` still replays with that reason.
- **Rejected: nothing.** One addition: `closest` (`difflib.get_close_matches`) is needed for `value.prop`'s hint, which shows up in a script-level `problem`; ported (incl. `heapq.nlargest` tie order) and tested against recorded pairs.

## What I built

**Rust** (`rust/rewb-wasm`): `src/elf.rs` — ELF via `object` (segments for reads, section headers as `elf.py` lists them, the original's refusals), `rewb_elf_open/sections/read/close` in `src/lib.rs` behind the existing C ABI, version 0.2.0, rebuilt `web/src/worker/wasm/rewb_wasm.wasm`.
**Worker**: `elf.ts` (`ElfFile`/`ElfBinary`, `bin.open`), `ops_ui.ts` (`bin.sections`, `bin.bytes`, `kind_of`, `entropy`, `round3`), `engine.ts` (`EngineHost`, `apply`, `json`, `uses`, `value.prop`, six comparisons, `rows.map/where/first`), `pyjson.ts` (`PyFloat`, `plainNumbers`), `closest.ts`, `host.ts` (host wiring, `dispose` closes files), `runner.ts` (hash then unwrap), `app.ts` (`choose(force)`).
**Answers + tests**: `scripts/06-cosplay-F/{04-record-sections.py,05-probe-bytes-errors.py,README.md}`, `golden/engine-sections.json` (12 benches, six demo files' sections/segments/reads, `round(x,3)` and `closest` tables), `web/src/test/engine-sections.test.ts` (41 tests).

## Checks

- `npx tsc -b` → clean.
- `npx vitest run` → **7 files, 214 tests passed** (32 s); `engine-sections.test.ts` 41/41, comparing every tile field **and the recorded hash itself**, plus `app.replays` empty for all 12.
- `rust/build.sh --test` → **3 tests passed** (section/segment/read tables against the original's).
- Failures met and fixed (in the diary): `object` API mismatches (`Aarch64` unit variant, `name_bytes()` `Result`, `PowerPc`); `host.big()` turning `PyFloat` into `{value: …}`; `Engine.json()` printing an `ElfFile` as a dict instead of `A ElfFile has no printed form`; `JSON.stringify(-0)` destroying a `-0.0` in my own test; `heapq.nlargest`'s tie order in `closest`.

## Left out

Mach-O (still `NotPorted`); LIEF's machine names beyond a small table; `bin.fns/fn/arch/info/symbols/has` and all of `fn.*` (needs symbols + demangler); `rows.sort/limit/unique/keyBy/join/count/pick/includes`; `value` arithmetic and `if/size/keys/at`; `live()` lambdas; plan memoisation, `fingerprint`, `why`, `report`, `sources()`; guide §17/§20 updates.

## Last commit

`1398b0c` — "REWB-001 cosplay-F: sections, bytes and rows computed in the worker" (on top of `a1d1e3b`, the design).
