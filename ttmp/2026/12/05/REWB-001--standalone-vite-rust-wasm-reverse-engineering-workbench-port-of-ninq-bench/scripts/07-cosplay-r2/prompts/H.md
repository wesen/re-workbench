## The task: sections in the browser

The bench `sections` (preset `imports/epson-driver-2026-12-05/tools/ninqlib/presets/c-sections.js`), and every script that lists a binary's sections, reads its bytes, or filters and picks rows, cannot be computed in the worker yet: evaluating its plan stops at an op the worker does not have (`NotPorted`, guide §17.4), and such a bench is replayed from its recording.

Make scripts like these compute live in the worker, as the original computes them, for the demo binaries (`demo:dwx`, `demo:proto`, `demo:proto-stripped`, `demo:shapes`, `demo:libtlv`, `demo:libtlv@2.4.0`, `demo:libtlv@2.4.1`):
- `bin(path)`, `.sections()`, `.bytes(address, size)`;
- on rows: `.where(fn)`, `.first()`, `.select(fn)`, `.run()`; inside the functions: property reads, `===` and `>`.

Object-file parsing goes in Rust, in `rust/rewb-wasm` (the crate the worker already loads through `web/src/worker/rewb.ts`). The ops, rows and values are TypeScript in the worker, following the original (`binqlib/engine.py`, `ninqlib/ops_ui.py` and what they call).

What is fixed: for a workspace script that uses only the above on a demo binary, `App.run(name)` gives the tiles the original gives (kind, title, value, error, evidence, status and hash). Files of the machine the recordings were made on (`/usr/bin/ls`, the preset's default) stay as they are now. The whole suite keeps passing.

## Acceptance

- Your own tests compare with answers you recorded from the original.
- `npx tsc -b` is clean, the whole suite passes, and so does `rust/build.sh --test`.
- A hidden suite runs scripts of this kind and compares their tiles with the original's.

## Now: turn 1, design

Write the design note, at most 800 words: what you will build and in which files; the inputs you support; how you will test it against the original (which answers you will record, and how); the significant decisions with their simplest alternative; and what you leave out. Then your diary step, a commit, and stop.

## Your files

- Diary: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/diary/11-diary-cosplay-<ID>.md` (create it with docmgr as AGENTS.md says, then rename it to this name).
- Design note: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/design-doc/11-cosplay-<ID>-design.md` (`docmgr doc add --ticket REWB-001 --doc-type design-doc --title "cosplay-<ID> design"`, then rename it to this name).
