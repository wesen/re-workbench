Turn 1 (design) is done.

## What I did

**Read the specification path** for section-reading benches: guide §17.4 (`NotPorted`/replay), `web/src/worker/{engine,host,runner,app,vfs,rewb}.ts`, and in the original `prelude.js` (plan building, `record`, `bound`), `ninq.js` (`__op`), `rewrite.js` (operators become `value.eq`/`value.gt`), `engine.py` (`Engine.run/node/value/apply`, `bin.open`, `value.prop`, `rows.*`), `ops_ui.py` (`bin.sections`, `bin.bytes`, `entropy`, `kind_of`), `elf.py`/`macho.py`.

**Probed and recorded the original** (in `build/ninq-state`, a writable copy of the shared state):
- `scripts/06-cosplay-H-sections/01-probe-sections.py` — sections bench on `demo:dwx`: 4 tiles, evidence `{basis: static, files: ['dwxread']}`, `.rodata @ 0x2000`.
- `02-record-sections.py` → `golden/sections.json` (100 KiB, 8 workspaces recorded through `server.App`: one per demo binary + one with four failing tiles).
- `03-record-elf.py` → `golden/elf.json` (13 KiB, LIEF's sections/segments/reads for the 7 programs).

**Wrote** `design-doc/11-cosplay-H-design.md` (794 words) and `diary/11-diary-cosplay-H.md`. The design: ELF header/section/segment tables in a new `rust/rewb-wasm/src/elf.rs` behind `rewb_elf_info`; `Binary.read`/`section_at`/`openProgram` in a new `web/src/worker/binary.ts`; `entropy`/`kind_of`/`bin.sections`/`bin.bytes` in `ops_ui.ts`; `bin.open`, `value.prop/eq/gt`, `rows.map/where/first`, `Engine.apply/uses/files/host` in `engine.ts`; `closest` in `difflib.ts`; tests `web/src/test/sections.test.ts` (vs `golden/sections.json`, live.test.ts's method) and a Rust test (vs `golden/elf.json`).

## Failures hit (recorded in the diary)
- workspace name `sec-demo-libtlv@2.4.0` rejected by `bench.py` (letters/digits/./_/-) → renamed.
- `.bss` read past the last `PT_LOAD` end (`Address 0x4010 is outside shapes`) → read `min(16, end-at)`.
- recorder wrote no file (`FileNotFoundError: golden/elf.json`) because it `chdir`s into `imports/` → absolute out path.

## Checks run
- `PATH=…ccshim:$PATH …/venv/bin/python -I <recorders>` — all 8 workspaces / 7 programs recorded.
- `rust/build.sh --test` — crate tests pass, wasm builds (no `rust/` change committed).
- Nothing under `web/` or `rust/` touched (`git status` shows only the new docs, scripts and goldens).

## Commit
`8656f02` — REWB-001 cosplay-H: design for sections and bytes computed in the worker, with the original's answers recorded
