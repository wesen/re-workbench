---
Title: cosplay-E design
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - worker
    - port
DocType: design-doc
Intent: short-term
Owners: []
ExternalSources: []
Summary: >-
  Design for porting workspace.*/workspaces.* inside eval() (do_ws/do_wss), App.mutate and POST /ws/<name>/state.
---

# cosplay-E design: `workspace.*` in eval(), and POST /state

The Python original's `do_ws` (`tools/ninqlib/bench.py:309`) and `App.mutate` (`tools/ninqlib/server.py:609`) let a
script read and change its own workspace and others, and `POST /ws/<name>/state` (`server.py:880`) changes a
workspace through `mutate`. In the port `BenchHost.do_ws`/`do_wss` raise "arrives in a later phase" and the route
answers `NOT_YET.state`. This note says how I port them. Probes of the original in this turn (structured as the
record script below) show every op answering in 0.1–0.5 s on `first-bench`/`params`, so recording all cases from a
fresh state copy is cheap.

## What I build, in which files

- `web/src/worker/app.ts`: `ws(name, r, host)` and `wss(r, host)` — the bodies of Python's `do_ws`/`do_wss`,
  including the `changed` bookkeeping, the `ui_state`/`params`/`ui_selection` update after a change, and the
  answer filter (`changed, rerun, reason, seq, history, op`); `mutate(name, body, actor, nested)`; `tileSummaries`,
  `tileValue`, `preview` (server.py:776); `blame(name, paths?)`; `postState(name, body)`.
- `web/src/worker/host.ts`: `do_ws`/`do_wss` already pass through — unchanged.
- `web/src/worker/router.ts`: `POST ws/<name>/state` → `app.postState(name, body)`, and `NOT_YET.state` removed.
- `web/src/test/state.test.ts` (new): conformance against recorded answers.
- `scripts/06-cosplay-E-record.py` (my probe, extended) + `scripts/06-cosplay-E-answers.json`.

Operations: `workspace.` name, script, state, layout, history, blame, docs, tiles, tile, run, dispatch, restore,
refresh, undo, redo, write, edit, addTile, removeTile, title, select, setParam, setLayout, dock, close, openTile;
`workspaces.` list, presets, create, open. `apply()` stays out (its own ticket).

## The one significant decision: `runNow` becomes synchronous

`do_ws` is a host door call: `BenchHost.door` calls the handler and `JSON.stringify`s the result in the same
tick (`host.ts:110`, prelude `ask`). So `App.ws` cannot be async — and today `runNow`, `dispatch`, `afterChange`
and `runInfo` are async only because `fallback()` awaits `this.golden(name)` (a fetch in the worker). I therefore
make the state-machine synchronous and keep the I/O in the async shells:

- `runNow(name, force)` is sync; `fallback` reads the golden from the cache (`this.goldens`).
- `run`, `eval`, `dispatch`, `undo`, `restore`, `mutate`, `postState`, `writeScript`, `docs`, `query` stay async:
  `await this.ready`, `await this.golden(name)` (one cached fetch per bench per session, instead of only when a
  bench is replayed), then the sync core.
- `runInfo`, `lastOf` (`runner.last ?? runNow(name)`), `tileSummaries`, `tileValue` become sync.

Simplest alternative: give `do_ws` its own `runNested` (Python's `B.Runner(self, name).run(...)`, `bench.py:247`)
and duplicate `dispatch`'s body for a nested variant. It falls short because `workspace.dispatch` needs Python's
*nested* `dispatch` only in three lines, and duplicating 30 lines of dispatch/afterChange is a maintenance trap.
Cost of my choice: `App.run` now loads a bench's recording once per session even when it does not replay it.

## Nested semantics

`nested=True` (`server.py:326` and the `if nested` arms of `after_change`/`set_state`) means: no `runner.bump()`,
the script is *not* run again (`r.last = None`; the page runs it when it asks), a builder refresh is queued rather
than done, no `resume`. I add a `nested` flag to `dispatch`/`undo`/`restore`/`setState`/`afterChange` and an
`App.dispatchNested(name, actions, by, why)` sync entry that `ws()` uses. Nested `runInfo` runs the script on a
*fresh* `Runner` (`bench.py:247` does exactly this) and stores only `runinfo`, leaving the bench's runner alone.

`workspace.run()` is the one op Python runs non-nested (`app.run(name, force=True)`), on the runner whose host is
executing the eval. A `Runner`'s QuickJS context cannot run a second script, so I run it on a fresh `Runner`
seeded with the old `gen`, adopt it (`this.runners.set`), and `App.eval` disposes the eval's old host afterwards.
Alternative: keep the old runner and copy the result in — more state to hand over, same visible outcome; rejected.

## Testing against the original

`scripts/06-cosplay-E-record.py <repo> <state-copy> <out.json>` (already written, probe version in this turn) runs,
for each case, on a **fresh copy** of the shared state folder (the shared copy is read-only; the script chmods its
copy), with `demos.build`/`toy.build` as `tools/golden/record.py` does: build the App, `app.run(ws)`, then the
eval snippet or `app.mutate(...)`, and record the raw answer plus what it left behind — `workspaces.read`,
`state_now`, `history.list(30)` + `counts`, workspace names. Errors are recorded as `{ok: false, error}`. The
case list covers every op above, its error paths (`tile-missing`, `restore-bad`, `write-bad`, `edit-missing`,
`wss-open-missing`, `undo-nothing`, `post-title`, `post-bad`) and short sequences on one app (dispatch → undo →
redo, dispatch → `workspace.state()`).

`web/src/test/state.test.ts` builds `testApp()` per case, applies the same steps to the same workspace
(`first-bench`, `params`, `files`, `state` — the presets both sides seed), and compares the answer and the
left-behind. Paths (`<state>`/`STATE`) are rewritten as `live.test.ts` does, and `ms`/`time` are dropped (clock).
POST /state cases compare the route answer's `state, changed, rerun, reason, rev, history, seq` (the embedded
`bench` run is compared by `live.test.ts` already) and the left-behind.

## Revision after review

I checked each must-change against the original with `scripts/07-cosplay-E-verify.py`, which records a case per
claim (`07-cosplay-E-verify-answers.json`).

**1. `lastOf` on a fresh Runner — accepted.** On a bench that never ran, `workspace.tiles()` in the original lists
the five tiles of `files`; `workspace.docs()` lists `Tiles, nav, Parameters`. So `tile_summaries`, `tile_value` and
`bench_docs` use a nested run on a host of its own (`runNested`), which is also the only safe thing here: the eval
holds the only QuickJS context this runner has. Nested runs fall back to the recording too, so `first-bench` answers
its 15-row `fns` table rather than `NotPorted` errors.

**2. What `workspace.run()` leaves in the eval's answer — accepted, and taken further.** The original reset the eval
host (`bench.py:426`): `log('before'); workspace.select(...); workspace.run(); log('after')` answers `logs: ['after'],
changed: []`, evidence `{basis: 'static', assumes: []}`. I take over more than the three fields the review names —
every field `Runner.reset` clears (`logs, changed, evidence, reports, declared, notes, bench, slices, keys, docs,
params, uiState, uiSelection, …`), because `ui.state()` after a run must see the run's slices. A replayed bench has no
host, so the recording's log and its last tile evidence stand in.

**3. `refresh` nested — accepted.** `workspace.refresh('tree')` on a bench that never ran answers
`{refreshing: [], gen: 0}` in the original (no run, no bump); `App.refresh` ran and bumped. `refreshNow(name, ids,
nested)` now skips the run and keeps `gen` when nested.

One more thing the recordings showed: `POST /state`'s answer is a run, and for a bench the browser replays, the
declared parameters of that run must take their values from the state (`params.minSize` 900, not the recording's
400). `ReplayRunner.run` now does that, and the `controls` tile's value with it.

Nothing else in the plan changed.

## Left out

`apply()`/`apply_now`, producers/`emit`, proposals and the agent, OPFS persistence of workspaces and history
(in-memory only, as today), `do_fragment_extra`. Later: P1b's producer job queue, P5 proposals.

## Report

The hidden suite (30 eval snippets, 6 `App.mutate` bodies) passed 36/36 at `44a2bad`; `npx tsc -b` clean, 243 tests
in all.

**1. What made them pass.** The transcription of `do_ws`/`do_wss`/`mutate` op by op, including the answer filter
(`changed, rerun, reason, seq, history, op` — `app.ts:547`), the `changed` bookkeeping, and the `Runner.reset`
hand-over in `runFromEval` (`app.ts:605`); all of it synchronous, so a host door call can answer. My recorder
compares the answer *and* script/state/history, which is what the hidden suite compares. Covered by my
`state.test.ts` cases: name, script, state keys, layout, setParam/undo/redo/restore/history, dispatch, tiles, tile,
tile-missing, docs, edit/edit-missing, addTile, removeTile, write, write-bad, select, close, blame, workspaces
list/presets/create/open/open-missing, run, and six `/state` POSTs. **Not covered:** any case on `firmware`, `state`
or `scan` (I used `first-bench`, `params`, `files`); `tiles()` *after* addTile/removeTile (I checked `state().layout`
and a title instead); `edit` returning the edited line (I compared the answer and the left-behind script); `App.mutate`
called directly rather than through the route; `workspaces.create({preset})`; `blame()` on a bench with history.

**2. Still wrong, missing or fragile.** `apply()`/`apply_now` is unported (`host.ts:291` throws `NotPorted`), so
`ws` falls through to `mutateNow` and answers “No workspace operation 'apply'” (`app.ts:547-579`). Producers/`emit`
still throw (`app.ts:538`). For a replayed bench the tiles stay the recording's (`ReplayRunner.run`, `app.ts:46-77`),
`refresh` rebuilds nothing, and the run's evidence is the last tile's, not `evidence[-1]` (`app.ts:612-620`).
`runFromEval` swaps `this.runners` mid-eval (`app.ts:605`) and leaves `this.replays` stale, so `/info` can still call
a bench replayed after it ran live. Every async entry warms the recording (`app.ts:230, 328, 636…`): one fetch per
bench per session even when nothing replays. A `mutate` body with no `op` answers `No workspace operation
'undefined'` where Python raises `KeyError` (`app.ts:634`). `preview` trims UTF-16 units, not characters
(`app.ts:817`).

**3. Which review item mattered.** `lastOf`: without it `tiles()`/`tile()`/`docs()` on a bench that had not run
re-run the runner whose QuickJS context is executing the snippet → abort in `JS_FreeRuntime`
(`QuickJSUseAfterFree`). The `run` reset hand-over mattered for case 14 (`files`, `workspace.run()`): evidence would
have been `null`, not `{basis: 'static', assumes: []}`. The nested `refresh` item changed code but no hidden case
exercised it.

**4. What cost the most time.** Making the App's run/state machine synchronous without changing the answers of the
173 existing tests, and having to read the original through recordings: the read-only state folder, the `-I` module
path, and the replay tier (a replayed bench answering a route's run) show up only in recorded answers.
