Turn 2 done: revised, implemented, tested, validated, committed.

## Review handling

I checked each "must change" claim against the original (`02-probe-json-guard.py`) — all three stood, so all three were accepted:
- **Floats**: `bench.py:748` hashes with `json.dumps(default=str)`, and libtlv's `.eh_frame`/`.got` really answer `-0.0`, `.bss` `0.0`. `pyjson.ts` gained `PyFloat` (a `Number` subclass) that `dumps` writes with `pyFloat` (`0.0`, `3.0`, `-0.0`); `Runner.evaluate` hashes the marked value and only then unboxes it, so a tile's `value`/`context` — and `Runner.eval`'s answer — hold plain numbers.
- **No `bigint` in rows**: sections carry `start` as a number internally; rows hold `size` and `"0x…"`. Addresses cross the ABI as one `u64` (probed first in `/tmp/rewb-probe`: a JS `BigInt` arrived as `140737488302137`), so no `u32` halves and no decimal strings.
- **`json()` guard**: `Engine.json` refuses a `Binary` with `A ElfFile has no printed form` (recorded as `answers/cb-errors.json`’s `whole` tile).
- **Cut**: zero SHA-256 — no `sha256Hex`, no dedup by digest (`rewb_open` deduplicates by identical bytes only); `Engine.files` is keyed by path; `Evidence.files[path#arch] = ''`.
- **Framework**: crate bumped to `0.2.0` with `REWB_VERSION`; and I decided *yes* — a forced run now tries live first (`App.choose(…, force)`), so the `sections` preset computes `demo:dwx` once Controls pick it, and `App.fallback` puts the recording back if an op is still missing.

## What I built

- `rust/rewb-wasm/src/elf.rs` (new): ELF64 reader (section table from `.shstrtab`, `PT_LOAD` segments, `read` with the zero-padding rule). `lib.rs`: `rewb_open` / `rewb_sections` / `rewb_read`, a file table, version `0.2.0`.
- `web/src/worker/`: `objects.ts` (`Binary`), `ops_engine.ts` (`bin.open`, `rows.map/where/first`, `value.prop/eq/gt`, `plain`, `prop`, `need_rows`, `binary_op`), `ops_ui.ts` (`entropy`, `kind_of`, `bin.sections`, `bin.bytes`); `engine.ts` (host interface, `files`, `apply`, `json`, lambda args), `host.ts` (op registration, engine host, `big()` unboxing), `runner.ts` (hash-before-unbox), `pyjson.ts` (`PyFloat`, `unfloat`, `pyHex`, `hexBytes`), `rewb.ts` (three ABI calls), `app.ts` (live on a forced run), plus the rebuilt `wasm/rewb_wasm.wasm`.
- `scripts/06-cosplay-B-sections/`: `01-probe-plans.py`, `02-probe-json-guard.py`, `03-record-answers.py`, `workspaces/*.js` (8), `answers/*.json` + `answers/elf.json`.
- `web/src/test/cosplay-b.test.ts` (11 tests).

## Checks (all run at the committed tree)

- `npx tsc -b` → clean.
- `npx vitest run` → **7 files, 184 tests passed**; `cosplay-b.test.ts` alone: 11 passed. Each of the 8 workspaces is asserted to compute live (`app.replays` empty) and to match the original on `kind, title, value, error, evidence, status, hash` — 57 tiles, refusals included.
- `rust/build.sh --test` → 2 tests pass: the ELF reader matches `answers/elf.json` (arch, raw section table, 184 reads incl. refusals) for all seven demos.
- Failures recorded in the diary: `Error: There is already a workspace 'cb-dwx'` (create in two `it`s), `files: []` vs `["dwxread"]` (`bin.bytes` skipped `g.uses` — fixed in `needBinary`), and the recorder's `FileNotFoundError: … '<state>/demos/…/dwxread'` (placeholder not substituted).

## Left out

The other `bin.*`/`rows.*`/`value.*` ops, `fn.*`, `doc.*`; Mach-O and fat binaries (they answer `NotPorted('bin.open')` and still replay); `live()` lambdas; `Engine.key`/memo and `fingerprint`; `difflib`'s "Did you mean" hint (hints are not compared). Two documented limits: `roundPy` is `Math.round(x*1000)/1000` (agrees on all ~180 recorded entropies, could differ within an ulp of a tie), and section addresses are JSON numbers (exact below 2^53).

## Commits

- `ab0e8aa` — ELF reader in `rust/rewb-wasm`, design revision, recorded answers
- `f74e18b` — **last commit**: sections, bytes and rows computed in the worker (ops, `PyFloat` for the tile hash, live on a forced run), plus the tests
