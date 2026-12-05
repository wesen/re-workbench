Turn 1 (design) is done. Summary:

## What I did

- Oriented: `AGENTS.md`, the ticket (`index.md`, `tasks.md`), the deciding parts of the intern guide (§4, §5.1–5.4, §17.3–17.5), and both sides of the code (`binqlib/engine.py`, `ninqlib/ops_ui.py`, `binqlib/elf.py`, `macho.py`, `binqlib/js/prelude.js`, `ninqlib/js/ninq.js`; `web/src/worker/{engine,host,vfs,runner,app,rewb,pyjson}.ts`, the vitest helpers and existing tests).
- Copied the shared state folder to `build/ninq-state` and **recorded the original's answers** for 13 workspaces of the kind in the brief (`sections` preset verbatim on `demo:dwx`/`demo:libtlv` at 64/4096 bytes; a where/first/select/run/bytes script for all seven demos; failing tiles).
- Wrote the design note (797 words) and the diary step 1.

## Files added

- `ttmp/2026/12/05/REWB-001--*/design-doc/04-cosplay-A-design.md`
- `ttmp/2026/12/05/REWB-001--*/diary/04-diary-cosplay-A.md`
- `ttmp/2026/12/05/REWB-001--*/scripts/06-cosplay-A-sections/01-record-sections-oracle.py`
- `golden/sections.json` (the 13 recorded answers)

## Checks run

- `rust/build.sh --test` → `test tests::as_the_original_answers ... ok`, wasm rebuilt (165252 bytes, unchanged).
- `cargo add object --offline` → `error: no matching package named 'ruzstd' found … required by package 'object v0.39.1'`; `cargo add sha2 --offline` → same shape (`block-buffer "^0.12"`/`digest "^0.11"`): no crate can be added offline, so ELF parsing and sha256 are hand-written in the crate.
- Recorder run: `13 cases; 0 failed` (`/tmp/ca/sections.json`, committed as `golden/sections.json`).
- No changes under `web/` or `rust/` this turn.

## Things the recordings already settled (in the note)

Entropy is a Python float — `0.0` (`.bss`) and `-0.0` (one repeated byte) both occur and the tile hash sees them, so a JS number hashes differently; `bin.bytes` on `.rodata` of a demo legitimately answers `Address 0x2000 is outside dwxread`; the failing-tile messages are `Expected at least 1 row, found 0`, `There is no 'nope' here`, `Address 0xffffff is outside dwxread`.

**Last commit:** `520a1ad` — `REWB-001 cosplay-A: design note for sections/bytes/rows, and the original's answers for 13 such workspaces`
