Turn 2 is done.

## What I built

**`do_ws` / `do_wss` / `App.mutate` / `POST ws/<name>/state`, with the review's corrections.**

- `App.ws` (41 lines of do_ws): `name`, `script`, `state`, `layout`, `history`, `blame`, `docs`, `tiles`, `tile`, `run`, `dispatch`, `restore`, `refresh`, `undo`, `redo`, `write`, `edit`, `addTile`, `removeTile` — including do_ws's bookkeeping (`host.changed.push(['script', name])`, copying the answer's state into `uiState`/`params`/`uiSelection`, and the `changed/rerun/reason/seq/history/op` filter). `App.wss`: `list`, `presets`, `create`, `open`.
- `App.mutate` (async) over `mutateCore` (sync, `nested`): the six `/state` actions, script edits through `tools().check`, `addTile`/`removeTile`, the original's messages for `title`/unknown ops, plus the dock/selection follow-ups.
- The route `POST ws/<name>/state` → `App.statePost` (mutate, then the bench, `{…run, seq}`); `NOT_YET.state` is gone.
- **Review item 1, accepted:** a run from a snippet goes to a runner of its own (`freshRun`); `do_ws('run')` bumps the bench's generation, runs, then `BenchHost.adopt`s that host's bookkeeping into the eval's host (`BenchHost.reset()`/`adopt()`). The recorded case gives `logs: ['after']`, `changed: []`, `evidence: {basis:'static', assumes:[]}`, as the original. `tiles`/`tile`/`docs` use `last ?? freshRun` (no live run on the bench's runner).
- **Review item 2/3, accepted:** `mutate` async; `seq` is compared (deterministic on a fresh App).
- **The cut, accepted:** one synchronous core per job with the original's `nested` flag — `change`, `afterChange`, `setStateCore`, `refreshCore`, `mutateCore`, `runNow` — plus thin async wrappers that await `prepare(name)` (ready, workspace, cached recording). `runNow` became synchronous, so `afterChange` needed no twin at all.
- **Framework change, accepted:** `App.eval` (`prepare`) fetches the recording first, so a nested run can replay a recorded bench without waiting — `first-bench`'s 15-row `fns` table on a never-run bench matches.

## Files

`web/src/worker/{app,host,router,runner,wire}.ts`, `web/src/test/ws.test.ts`; ticket: `design-doc/10-cosplay-G-design.md` (new "Revision after review", 273 words), `diary/10-diary-cosplay-G.md` (Steps 2–5), `scripts/06-cosplay-G-probe.py`, `scripts/07-cosplay-G-record-ws-oracle.py` + `scripts/07-cosplay-G-ws-oracle.json` (56 cases, 270 KB, one fresh state folder and fresh App per case).

## Checks

- `npx tsc -b` → clean.
- `npx vitest run src/test/ws.test.ts` → 63 passed (56 replayed cases: answer or raised message + script/state/history/list; route tests; host tests).
- `npx vitest run` → **7 files, 236 tests, green three runs in a row** (the pre-existing 173 still pass).
- Recorder re-run on the same pristine folder → byte-identical JSON ("recordings are reproducible"); `build/ninq-state/workspaces` verified pristine.
- One full-suite run early on reported `Tests 1 failed | 172 passed`; three later runs were green and I could not reproduce it — recorded in the diary rather than hidden.

## Left out

`apply()` (still a later phase, tested), producers' `emit`, proposals/agent, OPFS (workspaces/history stay in memory), `tile_query`/`prefetch`/multi-tab `seq` (not in ui.js's vocabulary). Tile `hash`es are not compared where a value names the state folder (the conformance suite re-hashes those); `ms` and history `time` are the only other excluded fields.

**Last commit:** `e655f38` (`8154f3f` is the code commit).
