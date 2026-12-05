---
Title: cosplay-G design
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - wasm
    - rust
    - reverse-engineering
    - binary-formats
    - architecture
    - vite
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/worker/app.ts
      Note: App.ws/wss, App.mutate, tile summaries and values, the synchronous nested twins, POST state
    - Path: repo://web/src/worker/wire.ts
      Note: preview() for tile summaries (server.py: preview)
    - Path: repo://web/src/worker/router.ts
      Note: POST ws/<name>/state replaces NOT_YET.state
    - Path: repo://web/src/test/ws.test.ts
      Note: the recorded cases replayed against the port
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/scripts/07-cosplay-G-record-ws-oracle.py
      Note: records the original's answers, one fresh state copy per case
ExternalSources: []
Summary: "Port workspace.* / workspaces.* (do_ws, do_wss), App.mutate and POST ws/<name>/state, tested against recordings of the original."
LastUpdated: 2026-12-05T16:40:00.000000000-05:00
WhatFor: ""
WhenToUse: ""
---

# cosplay-G design: workspace.* in eval() and POST /state

## What I build

The input domain is the vocabulary the original exposes: the `workspace.*` and `workspaces.*` words of
`imports/epson-driver-2026-12-05/tools/ninqlib/js/ui.js` (lines 576–620) inside a snippet, and the old API's
`POST /api/ws/<name>/state` body (`{op, …}`). Inside it I port, from `tools/ninqlib/`:

| original | port |
| --- | --- |
| `bench.py: BenchHost.do_ws` (310–341), `do_wss` (342–364) | `App.ws(name, r, host)`, `App.wss(r, host)` in `web/src/worker/app.ts`; the host already forwards to them (`host.ts: do_ws/do_wss`) |
| `server.py: App.tile_summaries`, `App.tile_value`, `preview` | `App.tileSummaries`, `App.tileValue`, and `preview()` in `web/src/worker/wire.ts` |
| `server.py: App.mutate` (609–657) | `App.mutate(name, body, actor='person', nested=false)` |
| `server.py: POST ws/<name>/state` (903–906) | `App.statePost` and the router branch; `NOT_YET.state` goes |

Operations: `name`, `script`, `state`, `layout`, `history`, `blame`, `docs`, `tiles`, `tile`, `run`, `dispatch`,
`restore`, `refresh`, `undo`, `redo`, `write`, `edit`, `addTile`, `removeTile`; `workspaces.list`, `presets`,
`create`, `open`. `apply()` keeps raising (`do_apply_now`).

## The shape: the door is synchronous

`do_ws` arrives through the QuickJS callable (`host.ts: door`) and must answer with a value, but the App's route
methods await `ready` and, in `fallback`, the recording. So each operation gets a synchronous *nested* twin, which
is the original's `nested=True` branch:

- `runNested(name, source, info)` — a fresh runner (the original: `B.Runner(self, name).run(...)`).
- `runSync(name, force)` — `app.run` without waiting; `do_ws('run')` (original: `app.run(name, force=True)`, on the
  bench's own runner) and `lastOrRun` (docs, tiles, tile) use it.
- `dispatchNested`, `afterChangeNested`, `setStateNested` (undo/redo/restore), `refreshNested`, `mutateNested`.
- `App.ws` also does `do_ws`'s bookkeeping: `host.changed.push(['script', name])`, the host's `uiState`/`params`/
  `uiSelection` taken from the answer's state, and the key filter `changed, rerun, reason, seq, history, op`.

One body per rule, shared by both paths: `applyActions` (reduce → layout → diff → save), `recordChange`,
`readersOf`, `emitChange`, `runOnce` (run → shared slices → pending job → runinfo). The nested twins are the same
decisions with the original's nested branches (`r.last = null` instead of running the bench, `enqueue(refresh)`
instead of refreshing inline, no `bump()`, no `resume()`).

*Alternative:* one function that returns a value or a promise. Rejected for dispatch/afterChange/run, whose async
step sits mid-body (gen and the `state` event come after the run); kept in `mutate`, whose only async step is one
dispatch at the top, so `statePost` awaits it.

## Decisions

1. **Recordings from a fresh state copy per case.** `scripts/07-cosplay-G-record-ws-oracle.py` builds one
   `server.App` per case on a fresh copy of the state folder (`cp -a`; 784K, milliseconds), so cases are
   independent and both sides start from the seeded presets. *Alternative:* one app, cases in sequence — cheaper,
   but order-dependent. Per case it records the eval answer (minus `ms`) or the raised message, then
   `workspaces.read(name)`, `state_now(name)`, `history(name).list(20)` and `workspaces.list()`; for /state the
   route's answer minus `seq`/`ms`. Cases: the live presets `state`, `firmware`, `files`, `scan`; a workspace
   created from a source string (slice, effect, builder tile, feed); the error paths.
2. **`ms`, `seq` and history `time` are not compared** (wall clock and per-app counters).
3. **A nested run never waits for a recording**, with one exception: if the workspace is already replayed and the
   cached recording is this script body, `runNested` builds a `ReplayRunner`, so a replayed bench answers what the
   original answered instead of the port's missing engine ops. *Alternative (literal):* always a live runner; it
   diverges for exactly the benches that are replayed. `tiles`, `tile` and `docs` use `runner.last` when there is
   one, as the original does.
4. **`preview()` in `wire.ts`** on `pyjson.dumps` (`ensure_ascii=false`, `default=str`) so the 400-character
   previews in tile summaries are the original's text.
5. **Script edits** go through the existing `tools().check` (`write`, and `edit` after replacing; no force on
   `edit`), `tools.ts: addTile/removeTile`, and the original's messages for `title` and an unknown op.
6. **`'state' in out` is guarded by `typeof out === 'object'`**: in Python that substring test on a string can only
   raise, and no operation reaches it with a string.
7. `History.list` already keeps `undone: false` and drops `why: null`, as Python's `is not None` filter does.

## Revision after review

**Accepted, 1: `runSync` must not run on the bench's own runner.** Confirmed: `BenchHost.context()` disposes `this.js`
(`host.ts:311`), so a run inside a snippet would free the runtime the snippet is executing in. The original's
`Runner.reset` + run on the eval's own host cannot be reproduced. `workspace.run()` now bumps the bench runner's
`gen` (as `app.run` does), runs on a runner of its own — the recording when the live run misses engine ops — and then
copies that host's bookkeeping into the eval's host (`BenchHost.adopt`). Recorded: on `files`,
`log('before'); workspace.select('x',1); workspace.run(); log('after')` answers `logs: ['after']`, `changed: []`,
`evidence: {basis: 'static', assumes: []}`. `tiles`, `tile` and `docs` use `last ?? a run of their own` (`server.py:
301, 308, 540`).

**Accepted, 2 and 3.** `mutate` is async, `mutateCore` synchronous. `seq` is compared after all: it is deterministic
on a fresh App (recorded: a nested dispatch answers `seq: 1`, `addTile` `{op: 'addTile', seq: 1}`); only `ms` and
history `time` are dropped.

**Accepted, the cut.** One synchronous core per job with the original's `nested` flag — `change` (dispatch),
`setState` (undo/redo/restore), `refresh`, `mutate`, `afterChange`, `runNow` — and thin async wrappers that await
only `ready` and the recording. Fetching the recording up front (`prepare`) makes `runNow` synchronous, so
`afterChange` needs no twin at all.

**Accepted, the framework change.** `App.eval` and the async wrappers call `prepare(name)` (ready + the recording,
cached) before the work, so `runScript` can fall back to a recorded bench from the cache without waiting. Recorded:
`workspace.tiles()` on `first-bench`, never run, gives the original's 15-row `fns` table.

The rest stands: a fresh state copy per case, `preview()` in `wire.ts`, `History.list`, the `'state' in out` guard and
the route tests.

## Tests

`web/src/test/ws.test.ts` replays every recorded case on a fresh `testApp()` and compares the answer with the three
leftovers; plus the route (`POST ws/<name>/state` answering as `mutate` + `run` do, `GET` of it still the state
route, any other method answering `No API …`), `do_ws`'s `changed` list, and that `apply()` still raises. `npx tsc -b` clean, whole suite green.

## Left out

- `apply()` and producers' `emit` (the job queue's produce path, a later phase), proposals and the agent.
- OPFS: workspaces and history stay in memory (P1b), so `workspaces.create` writes no file; answers agree, storage
  does not.
- `tile_query`, `prefetch` and multi-tab `seq` inside eval (not part of ui.js's vocabulary).
- `workspace.run()`, `tiles()` and `tile()` on a replayed bench that has not been run in this session: no cached
  recording exists yet, so the answer carries the port's missing engine ops.

## Report

**Why the 36 passed.** The words are the original's own branches with the same conditions — `change`,
`afterChange`, `setState`, `refresh`, `mutate`, each with `nested` — so a snippet and a request take one path, and
`do_ws`'s bookkeeping (`changed`, the host's `uiState`/`params`/`uiSelection`, the key filter) is
`bench.py:310-341` in the same order. Answers are the original's objects, key for key.

My 56 recorded cases already covered `name`, `script`, `state`, `layout`, `docs`, `tiles`/`tile` (with `No tile`), a
dispatch with `why`, `undo`/`redo`/`restore`, `select` + `setParam`, `run()` (also mid-snippet), `edit`/`write` (text
that is not there, one that does not parse), and the `/state` bodies `select`, `setParam`, the raising `edit`, `title`,
an unknown op. They did not cover, and the suite passed anyway: a plain value and `log()` (the eval tests cover those),
`redo()` with nothing to redo, `tiles()` on a second bench or right after `addTile`/`removeTile`, `setParam` then
`state().params`, `write` then `run()` in one snippet, `mutate({op:'addTile'})`.

**Still wrong, missing or fragile.**
- `host.ts:93` `adopt` is a hand-written field list, and `js`/`runner` are not taken: after `workspace.run()`, a snippet
  reaching the host's *runner* (`ui.tile`, `s.tiles`) sees the bench's old run; a field added later is forgotten.
- `app.ts:589` `runHere` does not leave the run as the bench's `last`, so a second `tiles()` runs the script again —
  same answers here, different for a script that reads the clock.
- `app.ts:365`: a nested effect runs live with no recording fallback; on a replayed bench such an action raises where
  the original worked. `app.ts:244`: the fallback needs a cached recording (true inside `App.eval` only).
- Tile `hash`es differ where a value names the state folder (`runner.ts:379`; my tests leave them out, the conformance
  suite re-hashes).
- `app.ts:531` `runProducer` is a stub: `feeds/start` from a snippet queues work nothing does.
- `wire.ts:64` `preview` cuts at UTF-16 units, the original at code points. `app.ts:657`: a `/state` body without
  `source` writes `''` where the original raises. Nothing is persisted (`workspaces.ts:57`).

**The review item that changed the implementation** was the first: without it `do_ws('run')` would run on the
bench's runner, whose host disposes the QuickJS context the snippet executes in — a crash, not a wrong answer.

**What cost the most time** was making recordings comparable: a fresh environment per case (demos/toy hashes, the
`read` allowlist, `<state>` in paths), then separating wall clock (`ms`, history `time`) and path-dependent fields
(tile `hash`) from the answers — 28 of my first failures.
