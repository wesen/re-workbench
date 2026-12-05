## The task: describe a format nobody has described

A memory dump was pulled off a data logger that nobody documented: `ui/fixtures/formats/logger-dump.bin` in the workbench's file system (in your checkout: `golden/bundle/state/ui/fixtures/formats/logger-dump.bin`). No grammar or description of this format exists anywhere; do not look for one. Work out the format with the workbench, and write a workspace that describes it.

**Running the workbench without a browser.** A workspace script runs in the worker the way the tests run it (`web/src/test/live-helpers.ts`): `const app = testApp(); await app.ready; await app.create(name, null, source); const out = await app.run(name)`. `out.problem` is set when the script fails, and `out.tiles[id]` holds each tile's `value`, `error` and `evidence`. Run `cd web && pnpm install --frozen-lockfile --offline` once. Put your runner in `web/src/test/` while you work, keep its copy in the ticket's `scripts/`, and remove it from `web/src/test/` before you commit.

**Use the workbench's tools for the analysis** (`explore()`, `explore.checksum`, `explore.align`, `frames`, grammars and `decode`): they are what this test is about. You may glance at bytes with `xxd`, but every answer must come from a tile of your workspace.

Deliverables in your folder:
- `logger-dump.js`, the workspace: a grammar for the format in `ninq/fmt` with a doc on every part, and tiles that show the header, the channels, the records (in physical units, with their time), and the problems in the file. It runs in the workbench without tile errors.
- `report.md`, whose answers each cite the tile that shows them:
  1. The layout: every field of the header and of a record (offset, size, type, meaning), and what lies between and after them.
  2. The station, the start time (UTC), the interval, the number of records.
  3. The channels: name, unit, scale.
  4. The checksums, for the header and for the records: which algorithm, over which bytes, stored where.
  5. Which records are marked faulty, and how.
  6. Which records fail their checksum, and what is probably wrong with them.
  7. The highest and the lowest air temperature, and when (UTC).

## Your files

- Diary: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/diary/15-diary-user-<ID>.md` (create it with docmgr as AGENTS.md says, then rename it to this name).
- Your folder: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/various/user-<ID>/`.
