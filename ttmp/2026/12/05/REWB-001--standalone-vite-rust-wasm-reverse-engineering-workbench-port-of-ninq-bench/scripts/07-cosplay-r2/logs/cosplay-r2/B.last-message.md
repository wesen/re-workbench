Turn 1 (design) is done.

## What I did

Oriented in `AGENTS.md`, the ticket guide (§17.4 engine, §17.5 Rust API), then the Python original (`binqlib/engine.py`, `ninqlib/ops_ui.py`, `binqlib/elf.py`, `macho.py: Binary.read`, `js/prelude.js`, `js/ui.js`) and the worker (`engine.ts`, `host.ts`, `runner.ts`, `app.ts`, `vfs.ts`, `rewb.ts`, plus `live.test.ts`/`codec.test.ts`).

Then I probed the original instead of guessing: `scripts/06-cosplay-B-sections/01-probe-plans.py` runs `server.App` in-process on a copy of the shared state folder with one `c-sections`-shaped workspace per demo binary and prints each tile plus the engine ops it went through. The result fixed the scope at exactly nine ops — `bin.open`, `bin.sections`, `bin.bytes`, `rows.where`, `rows.map`, `rows.first`, `value.prop`, `value.eq`, `value.gt` — and turned up a real answer to preserve: `b.bytes(rodata.address, 512)` *fails* (`Address 0x2000 is outside dwxread`) because reads go through LOAD segments, not sections.

The design note (798 words) names the files (new `rust/rewb-wasm/src/elf.rs`, three C-ABI exports in `lib.rs`, `web/src/worker/{objects,ops_engine,ops_ui}.ts`, small changes to `engine.ts`/`host.ts`/`pyjson.ts`/`rewb.ts`), the supported input domain (ELF64 x86_64/arm64, the seven demos), the recording plan (`workspaces/*.js` shared by the recorder and the test, `answers/*.json` for tiles and for the raw ELF tables), the decisions with their simplest alternatives (reading in Rust vs slicing in TS; `serde_json` vs hand-written JSON; addresses as lo/hi + decimal strings vs a `u64` param; sha256 in `pyjson.ts`; ops registered from `host.ts` to avoid an ESM TDZ cycle), and what is left out.

## Files added
- `ttmp/…/design-doc/05-cosplay-B-design.md` (renamed from docmgr's `02-cosplay-b-design.md`)
- `ttmp/…/diary/05-diary-cosplay-B.md` (renamed from `03-diary-cosplay-b.md`)
- `ttmp/…/scripts/06-cosplay-B-sections/01-probe-plans.py`

## Checks
- Probe output: the nine ops above for all seven demos, with tiles like `error=Address 0x2000 is outside dwxread` and `26 rows, first: {"name": ".interp", "address": "0x318", … "entropy": 3.941}`.
- Demo binaries byte-identical to the golden bundle (`sha256sum`, six `same`) — so recorded answers transfer.
- `cargo build --release --offline --target wasm32-unknown-unknown` in `/tmp/rewb-probe` with `serde_json` moved to `[dependencies]`: succeeded (3.02s).
- Failures recorded in the diary: a `ModuleNotFoundError` from a relative `REPO` path, and `PermissionError` because `cp -a` of the shared state folder is read-only (`chmod -R u+w` after the copy).
- `docmgr doctor --ticket REWB-001`: no finding about my files. No `web/` or `rust/` file was touched.

Commit: `f101683` — `REWB-001 cosplay-B: design for sections and bytes computed live (ELF parsing in Rust, ops in TypeScript)`.
