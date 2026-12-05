Turn 1 (design) is done and committed.

## What I did

- Read the ticket and the worker as it stands (`web/src/worker/{app,runner,host,engine,vfs,rewb,pyjson}.ts`, tests), and the original's `binqlib/{engine,elf,macho}.py`, `ninqlib/{ops_ui,server,bench,demos}.py`, `binqlib/js/prelude.js`, `ninqlib/js/{ninq,ui}.js`, and `presets/c-sections.js`. `b.sections()`/`b.bytes()` come from `ui.js:637-640`, so the worker already has the script words — only the ops are missing.
- Ran three probes against the Python original (in-process, on a copy of the shared state at `build/ninq-state`):
  - LIEF's section list per demo: 26 sections (dwx/proto/proto-stripped/shapes), 22 (both libtlv); every section sits inside a LOAD segment, `.bss` is a `bss` row.
  - `object` 0.36.7 (offline registry, `cargo build --offline` succeeded) gives *exactly* LIEF's `(name, address, size)` for all six demo files.
  - A sections bench on `demo:dwx` through `server.App` records fine: `ribbon`/`entropy`/`hex`/`picked` tiles with hashes and evidence `files: ['dwxread']` — no state path leaks into tiles.
  - The tile hash depends on Python floats: the recorded `entropy` hash `747af4aa4c2bf885` only comes out with `0.0`; with `0` it is `5f555e1a705ba116`. JS can't tell them apart → the design adds a `PyFloat` marker to `pyjson.ts`.
  - `sha2` is **not** in the offline cargo registry → sha256 goes in JS beside `sha1Hex`.
- Wrote the design note (800 words).

## Files added

- `ttmp/…/design-doc/09-cosplay-F-design.md`
- `ttmp/…/diary/09-diary-cosplay-F.md` (Step 1, full format)
- `ttmp/…/scripts/06-cosplay-F/{README.md,01-probe-sections.py,02-probe-lief-sections.py,03-probe-run-sections.py}`

Nothing under `web/` or `rust/` was touched; `imports/` and `golden/` unchanged.

## Checks run

- Probes themselves (outputs quoted in the diary); `docmgr doctor --ticket REWB-001` → only the 4 pre-existing `missing_numeric_prefix` warnings for old script dirs.
- No build/test run this turn (no code changed); `npx tsc -b` / `npx vitest run` / `rust/build.sh --test` are for turn 2.

## Failures met (recorded in the diary)

Relative repo path into `sys.path` before `os.chdir`; a dict-literal comprehension syntax error; `PermissionError` on the copied read-only state (fixed with `chmod -R u+w`); a stale probe workspace re-using the old script; `ui.hex()` refusing a lazy node and `pick.as()` after `.run()` (`not a function`) — both notes for the implementation.

## Last commit

`a1d1e3b` — "REWB-001 cosplay-F: design for sections, bytes and rows on the demo ELFs" (hash is not quoted inside the diary because each amend changed it; Step 2 records it).
