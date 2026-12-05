Turn 1 (design) is done and committed.

## What I did

Read the specification — `imports/epson-driver-2026-12-05/tools/ninqlib/js/ui.js` (`workspace.*`, `workspaces.*`), `bench.py` `BenchHost.do_ws`/`do_wss`, `server.py` `App.mutate`, the `POST /state` route, `tile_summaries`, `preview`, and `after_change`'s/`refresh_tiles`'s `nested` branches — and the worker side (`host.ts` door + `do_ws`/`do_wss` stubs, `app.ts`, `router.ts` `NOT_YET.state`, `runner.ts` `eval`, `tools.ts`, `history.ts`). Then I probed the one structural risk and wrote the design note.

**The probe** (`scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts`, run as `web/src/test/probe.test.ts`): a synchronous `App.ws` hook *is* reached through `BenchHost.door` during `eval()`, a fresh `new Runner(app, name).run(...)` runs synchronously inside it, and `workspace.name()`, `run()`, `state()`, `script()` all answer in one snippet without disturbing the eval's host (`one eval, all ops => {"value":["state",null,7,6180],...}`). That settles the design: synchronous cores (`dispatchNow`, `undoNow`, `restoreNow`, `refreshNow`, `runNested`, `infoNow`) with thin `async` wrappers, and nested runs on a fresh `Runner`, as `server.py`'s `nested=True` does. `Runner.run`/`Runner.eval` are already synchronous; `tools.ts` already has `check`/`addTile`/`removeTile`/`writeState`.

## Files changed/added

- `ttmp/…/design-doc/07-cosplay-D-design.md` — the design note (798 words): files and operations, the synchronous-door decision and its simplest alternative, the `workspace.run()` difference, the recording plan (`scripts/06-cosplay-D-ws/02-record-ws.py` → `03-answers.json`, carrying each case's starting script, comparing answer + script + `stateNow` + `history`), decisions table, and what is left out (`apply()`, producers, agent/proposals, OPFS, `PUT script` staying `writeScript`).
- `ttmp/…/diary/07-diary-cosplay-D.md` — Step 1 of my diary, full format, with the probe output quoted verbatim.
- `ttmp/…/scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts` + `README.md` — the probe and what it showed.

No changes under `web/` or `rust/`.

## Checks

- `pnpm install --frozen-lockfile --offline` in `web/`: done in 384 ms.
- Probe run (`npx vitest run src/test/probe.test.ts --silent=false`): 1 passed, output quoted above; probe removed from `web/src/test/` afterwards.
- `npx tsc -b`: clean. `npx vitest run`: **6 files, 173 tests, all passed**.
- `docmgr doctor --ticket REWB-001`: no ERRORs (only pre-existing README-prefix warnings).
- Also removed a stray literal `ttmp/…/REWB-001--*` directory my own shell glob had created (deleted before committing).

**Commit:** `6ede78c` — "REWB-001 cosplay-D: design for workspace.* in eval() and POST /state, with the synchronous-door probe"
