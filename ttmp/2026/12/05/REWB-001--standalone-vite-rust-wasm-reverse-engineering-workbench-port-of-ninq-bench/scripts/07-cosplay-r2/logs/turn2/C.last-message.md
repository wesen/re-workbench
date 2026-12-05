Turn 2 done.

## What I built

**`do_ws` / `do_wss` / `App.mutate` / `POST ws/<name>/state`**, ported op for op from `bench.py:BenchHost` and `server.py:App.mutate`. The door is synchronous (QuickJS calls in and gets a JSON string back), so every App method a snippet needs got a sync core with the existing async method as its wrapper: `runLive`/`runNested`/`runForEval`, `runInfoNow`, `applyActions` + `dispatchNested`, `stateSteps` + `undoNested`/`restoreNested`/`setStateNested`, `refreshTiles`, `startChange`/`endChange`, `mutateNested`/`editScript`, `lastRunSync`, `tileSummaries`, `tileValue`, `docsSync`, `preview`.

Review items, each checked against the original before acting:
- **1 (accepted, verified):** I recorded the original's `log('before'); workspace.select('x',1); const r = workspace.run(); log('after'); return r` on `files` → `logs: ['after'], changed: [], evidence: {basis:'static'}` — it *does* re-run the eval's runner. The browser can't (`BenchHost.context()` would dispose the running context), so the run happens on a fresh `Runner` and `runForEval` copies back exactly the fields of `bench.py:Runner.reset` plus `set_state`, with a comment saying why.
- **2 (accepted, and beyond):** `lastRunSync = last ?? nestedRun`; also `App.eval` takes the recording first and `nestedRun` prefers it when the live run needs unported ops — so `workspace.tiles()` on `first-bench` answers a real 15-row `fns` table, not `NotPorted`.
- **3 (accepted):** async `App.mutate`, sync `mutateNested`.
- **cut (accepted):** `App.query` untouched. **framework change (accepted):** op tables in `App.ws`/`App.wss`.

## Files

- `web/src/worker/app.ts`, `web/src/worker/router.ts`
- `web/src/test/ws.test.ts` (new)
- `ttmp/…/design-doc/06-cosplay-C-design.md` — "Revision after review" (239 words)
- `ttmp/…/diary/06-diary-cosplay-C.md` — Steps 1–6
- `ttmp/…/scripts/06-cosplay-C-ws/` — `cases.json` (79 cases), `01-record-ws-oracle.py`, `answers-ws.json`, `workspaces/{wsprobe,broken}.js`, `README.md`, turn-1 probe

## Checks

- `npx tsc -b` → exit 0.
- `npx vitest run` → **7 files, 175 tests passed** (173 before this turn).
- `npx vitest run src/test/ws.test.ts` → all 79 recorded cases match the original: answer, script, state and history, including `seq` and `rev`. Covers reads (`name/script/state/layout/tiles/tile/history/blame/docs`), dispatch with `rerun` script/tiles/none, the error paths, undo/redo/restore/refresh/run, write/edit/addTile/removeTile (with and without dock) and their messages, `workspaces.*` (incl. `create` from a preset, `open: false`), and `/state`'s projection on a live bench and on a replayed one.
- Test-visible findings on my side: `preview()` must use `json.dumps` separators; a snippet that *throws* emits no `eval` event; a `/state` answer's key set includes `seq`.

## Left out

`apply()`, producers/`emit`, proposals, OPFS persistence; `wire()` trimming inside eval answers (pre-existing); the port's `replay` key on runs of a replayed bench — the test masks it and the reason is written beside `mask()`; `edit()` with an empty needle; `preview` floats that JS prints as `1` where Python prints `1.0`.

Last commit: **`1e71ec7`**
