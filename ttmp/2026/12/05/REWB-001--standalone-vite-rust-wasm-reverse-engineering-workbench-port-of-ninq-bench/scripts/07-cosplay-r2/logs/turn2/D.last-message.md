Turn 2 done.

## The review
I checked each "must change" item against the original before acting; all three were right:

1. **`workspace.run()` resets the eval's host.** `do_ws` calls `App.run(name, force=True)` *not* nested (`bench.py:321`), so it runs the bench's own runner and `Runner.execute` → `reset()` empties the hook's logs, `changed` and `evidence` (`bench.py:426-431`). My turn-1 claim was wrong.
2. **Two `mutate` contracts** — correct; `App.mutate` must stay async.
3. **Replayed benches in nested runs** — correct; `workspace.tiles()` on `first-bench` must answer the recorded 15-row `fns` table.
4. Also accepted: `refresh_tiles` nested neither runs nor bumps; `App.blame(name, paths)`; and the cut of the *unsupported* presets-drift assertion — though I measured that the shared copy is **not** pristine (`state.js` 6987 bytes vs the preset's 6180), so the recorder resets the workspaces it uses from their preset source instead of assuming.

## What I built
- `web/src/worker/app.ts` — one synchronous body per change (`dispatchNow`, `undoNow`, `restoreNow`, `setStateNow`, `refreshNow`, `mutateNow`, `changeCost`, `announce`, `finishChange`) with the async methods as thin wrappers; runs through `runOn`/`runFresh`/`runNested`/`runMainNow`/`runForEval` (fresh Runner + hand-over of tiles/info/last/gen, and the eval host's logs/changed/evidence — or the recording's tile evidence for a replayed bench); `App.ws`/`App.wss` (ports of `do_ws`/`do_wss`), `tileSummaries`/`tileValue`/`preview`, `infoFor` (nested vs `info()`'s non-nested run), `SIMPLE` op table.
- `web/src/worker/host.ts` — `BenchHost.adopt` (the original's `reset()`+refill on the eval's host).
- `web/src/worker/router.ts` — `POST ws/<name>/state` → `mutate(name, body, 'person')` then `{...await run(name), seq}`; `NOT_YET.state` removed.
- `scripts/06-cosplay-D-ws/02-record-ws.py` + `03-answers.json` — the oracle: one `server.App` on a copy of the state folder, 80 steps in a fixed order, recording per step the starting script, the answer (or the raised `BinqError`), and afterwards the script, `state_now` and the history; 9 of them are the original's own errors.
- `web/src/test/ws.test.ts` — replays all 80 steps on one fresh `App` and compares answer, script, state, history and the final workspace list (with a first-difference path in each failure message).

Debugging trail (exact errors in the diary): `gen` hand-over missing → 22 failures; answer key order; async `mutate` parsing the old script (`The script does not parse: SyntaxError: Unexpected token (1:5)`); a nested info refresh where `info()` is non-nested (`tiles.extra` missing); replayed-run evidence; and `status: stale` because the original's job thread had drained the queue — the test now calls `app.drain()` between steps, as the worker does.

## Checks
- `npx tsc -b`: clean.
- `npx vitest run src/test/ws.test.ts`: 5/5 (all 80 steps match).
- `npx vitest run`: **7 files, 178 tests, all passing** (173 before this turn).
- `docmgr doctor --ticket REWB-001`: 0 errors.

## Left out (unchanged and stated)
`apply()` (`NOT_YET.apply`), producers/`emit`, agent/proposals (`proposal` stays `null`), OPFS, `PUT ws/<name>/script` still via `writeScript`. One real limit: a `/state` **script edit** on a bench answered from its recording cannot produce the recomputed tiles the original's run gives (its body no longer matches the recording) — those cases live on live benches and the limit is recorded in the design note and diary.

**Last commit:** `ac30192` — "REWB-001 cosplay-D: workspace.* in eval() and POST ws/<name>/state, ported and tested against the original"
