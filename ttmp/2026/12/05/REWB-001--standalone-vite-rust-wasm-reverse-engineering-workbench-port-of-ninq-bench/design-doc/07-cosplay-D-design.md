---
Title: cosplay-D design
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
      Note: App.ws, App.wss, App.mutate and the synchronous cores this note adds
    - Path: repo://web/src/worker/host.ts
      Note: do_ws/do_wss, the door the snippet's workspace.* arrives through
    - Path: repo://web/src/worker/router.ts
      Note: POST ws/<name>/state
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/bench.py
      Note: BenchHost.do_ws/do_wss, the specification
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/server.py
      Note: App.mutate, POST /state, tile_summaries, preview
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts
      Note: the probe that shows a synchronous ws handler works inside eval()
ExternalSources: []
Summary: "Port workspace.* in eval() (do_ws/do_wss, App.mutate) and POST ws/<name>/state, with recorded answers from the Python original"
LastUpdated: 2026-12-05T16:35:40.560981926-05:00
WhatFor: "Turn 1 of cosplay round 2, cell D: the design before the port"
WhenToUse: "Before implementing or reviewing the workspace.* / /state port"
---

# cosplay-D: `workspace.*` in `eval()`, and `POST ws/<name>/state`

## The problem

`eval()` already runs a snippet after a workspace's script (`Runner.eval`, `App.eval`, `POST ws/<name>/eval`). In
the original the snippet can also *change* that workspace, and others, through `workspace.*` and `workspaces.*`
(`js/ui.js`, "the workspace, for eval()"). Those words reach the host as `do_ws`/`do_wss` (`bench.py`
`BenchHost`), which call the App: `dispatch`, `undo`, `redo`, `restore`, `refresh`, `run`, tile summaries and
values, `history`, `blame`, `docs`, and `App.mutate` for script edits. The old `POST /state` API (`server.py`)
changes a workspace through the same `App.mutate`. In the worker `do_ws`/`do_wss` and that route raise "arrives in
a later phase". This note ports them.

## What I build, and where

- `web/src/worker/app.ts`:
  - `App.ws(name, r, host)` and `App.wss(r, host)`: a port of `BenchHost.do_ws` / `do_wss`, including its effects on
    the host (`ui_state`, `params`, `ui_selection`; `host.changed`) and its answer filter (`changed`, `rerun`,
    `reason`, `seq`, `history`, `op`).
  - `App.mutate(name, r, actor, nested)`: a port of `server.py` `App.mutate` — the six action ops (`select`,
    `setParam`, `setLayout`, `dock`, `close`, `openTile`) and the script ops `write` (with `tools().check` and
    `{force}`), `edit` (the text must be there once), `addTile`, `removeTile` (`tools.ts` has the last two), plus the
    history line, the `script` event and the guarded follow-up dock/selection actions.
  - the missing read helpers `tileSummaries(name)` (with a port of `server.py` `preview()`), `tileValue(name, id)`,
    `blame(name, paths)` (the signature already takes paths), and `docs`/`history`/`refresh`/`restore`/`undo` with a
    `nested` flag.
- `web/src/worker/router.ts`: `POST ws/<name>/state` → `mutate(name, body, 'person')` then
  `{...await run(name), seq}`, as the original's route does; the `NOT_YET.state` line goes.
- `web/src/test/ws.test.ts`: my tests, against the recorded answers.
- `scripts/06-cosplay-D-ws/`: the probe (below), the recorder and the recorded answers.

## The structural decision: the door is synchronous

`do_ws` is called through `BenchHost.door` while QuickJS runs a snippet, so it must answer with a value, not a
promise, and it must not re-enter the eval's own `Runner` (that would replace its `BenchHost` and JS context
mid-run). The original's nested mode is exactly this shape: `App.run(nested=True)` builds a fresh `B.Runner`, and a
nested `dispatch` neither bumps the generation nor swaps tiles.

So I split each App mutation into a synchronous core (`dispatchNow`, `undoNow`, `restoreNow`, `refreshNow`,
`runNested`, `infoNow`) and keep the `async` public methods as `await this.ready; return this.xxxNow(...)`. A nested
run is `new Runner(this, name).run(source, overlay, budget, 0)` — `Runner.run` is already synchronous. The probe
(`scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts`, run as `web/src/test/probe.test.ts`) confirms a synchronous
`App.ws` hook is reached through the door, a fresh `Runner.run` inside it works, and `name`, `run`, `state` and
`script` in **one** snippet answer correctly without disturbing the eval's host.

*Simplest alternative:* make `do_ws` return a promise and let `ui.js` await it — rejected: `ui.js` is read-only
upstream and `workspace.state()` is a plain expression there; the door's JSON protocol is synchronous too.

**One deliberate difference, written as a comment:** `workspace.run()` uses a fresh `Runner` (the nested form) where
the original runs the app's own runner and bumps it. The answer, `{problem, errors}`, is the same; the worker does not
replace the runner's cached last run. It cannot: that runner is executing the snippet.

## Recording the specification

`scripts/06-cosplay-D-ws/02-record-ws.py` (modeled on `scripts/04-cosplay-r1/01-record-eval-oracle.py`) runs
`server.App` in-process on a copy of the shared state folder and records, per case, into `03-answers.json`: the
workspace's script *before* the case, the answer (or the raised `BinqError` message) with `ms` dropped, and after the
case `workspaces.read(name)`, `state_now(name)` and `history(name).list(50)`. For `/state`, the route's answer and the
same three.

Cases: reads (`name`, `script`, `state`, `layout`, `history`, `blame`, `docs`, `tiles`, `tile`, `run`); mutations
(`dispatch` with `why`, `select`, `setParam`, `goto`, `close`/`open`, `undo`, `redo`, `restore`, `refresh`, `write`,
`edit`, `addTile`, `removeTile`); failures (`edit` text twice, `write` that does not parse, unknown op, `restore` of
no step); `workspaces.list/presets/create/open`; `POST /state` with action and script bodies. Benches: engine-light
ones (`state`, `params`, `layout`, `navigate`, `first-bench`) for mutations, plus `firmware` for `tiles`/`tile`/`docs`.
The test replays the cases in the recorded order on one fresh `App` and compares answer, script, state and history;
`ms`, `time` and `modified` are dropped on both sides.

## Decisions and their simplest alternatives

| Decision | Simplest alternative | Why not |
| --- | --- | --- |
| sync cores + thin async wrappers | a second, duplicated sync path | duplication drifts; the cores are what the route already uses |
| port `preview()` for `tile`/`tiles` | return the raw value | the answer is compared with the original's text |
| nested runs use a fresh `Runner` | reuse the eval's runner | replaces the running host; the snippet loses its context |
| `wire()` stays inside the App mutation methods | wire only in the router | `do_ws` drops `state`/`tiles`, and `/state` returns `run()`'s answer, wired in both; nothing visible differs |
| the recorder carries each case's starting script | assume both sides seed identically | the state folder has written `.state(...)`s; presets drift |

## Left out

`apply()` (still `NOT_YET.apply`); producers/`emit`; the agent and proposals (`proposal` stays `null`); `is_branch`
and proposal bookkeeping in `shared()`; OPFS persistence (history and shared slices stay in memory);
`PUT ws/<name>/script` stays `writeScript` — the original routes it through `mutate`, a difference I keep and will
report if it shows.

## Revision after review

**Accepted, all of the "must change" items.**

1. `workspace.run()` changes the eval's answer. The original's `do_ws` runs `App.run(name, force=True)`, which is not
   nested: it runs the bench's own runner, `Runner.execute` calls `reset()` on the eval's host, and the snippet's
   logs, changed list and evidence are that host's from then on. The port keeps the fresh Runner (a QuickJS context
   cannot be re-entered) and hands the bench's runner its tiles, info, last run and generation, and the eval's host
   its answer fields; for a bench answered from a recording, which has no host, the recording's tile evidence. The
   test case is the reviewer's: `logs: ["after"]`, `changed: []`, `evidence: {basis: "static", assumes: []}`.
2. One contract for `App.mutate`: `mutateNow` joins the synchronous cores and `mutate` stays async. Its tests use
   `rejects`.
3. Replayed benches: `runOn` (one run, with the recording standing in for missing engine ops) is what `runFresh`,
   `runMainNow` and `runForEval` share, and `App.eval` loads the recording first because a snippet's call cannot wait.
   `workspace.tiles()` on `first-bench` now answers its 15-row `fns` table.
4. `refreshNow` nested neither runs the script nor bumps (a fresh App answers `{refreshing: [], gen: 0}`);
   `App.blame` takes `paths`.

**Cut.** The presets-drift *reason*, yes — but not the fact: the state copy I was given has `state.js` at 6987 bytes
where the preset is 6180, so the recorder resets the workspaces it uses from their preset source rather than
assuming anything.

**One thing the plan changes.** A `/state` script edit on a bench that is answered from its recording cannot give the
recomputed tiles the original's run gives, so those cases moved to a live bench and the limitation is reported.

## Report

**What made the 36 pass.** One synchronous body per change, so `do_ws` answers with a value through the door
(`app.ts:363-660`); the nested/fresh/main split of runs, because the snippet's own Runner cannot be re-entered
(`app.ts:280-333`); and `runForEval` handing the eval host its answer fields, as `Runner.reset` would have emptied
them. Every case here is an instance of a recorded step: `name`/`script`/`state`/`layout`/`tiles`/`tile`/`docs`/
`history`/`blame`, `setParam`, `dispatch` with `why`, `undo`/`redo`/`restore`, `select`, `close`, `run`, `write`/
`edit`/`addTile`/`removeTile`, the errors, `workspaces.list/presets/create/open`, and the six `mutate` ops — all in
`scripts/06-cosplay-D-ws/03-answers.json`. **Not covered by mine:** `workspace.run()` on `files` (mine ran it on
`state` and `first-bench`), `workspace.tiles()` on `scan`, a snippet that mixes the answer's own `log()` with a
`workspace.run()`, `workspaces.create({preset})`, and `addTile`/`removeTile` *followed by* `tiles()` in one snippet.

**Still wrong, missing or fragile.** `runForEval` (`app.ts:315-333`) does not hand over the fresh runner's `context`,
so the bench's `canRefresh` (`runner.ts`) is false right after a `workspace.run()`: the next change queues a refresh
where the original builds tiles inline (`out.tiles` can differ, not the answer). `runMainNow` (`app.ts:303-312`) is
synchronous and cannot fetch a recording, so a script edit followed by a follow-up dispatch on a *replayed* bench
computes live. For a replayed run the adopted evidence is synthesised with empty `files`/`unchecked`
(`app.ts:326-331`), so a `report()`-style answer that names them would differ. `nestedHost` (`app.ts:102`) is one
field on the App, not per host. `preview` (`app.ts:813`) is only exercised on JSON-able values. The `blame` route
still drops `query.paths` (`router.ts:44`) even though `App.blame` now takes them.

**The review item that changed the implementation** was the first: without handing the eval's host the run's answer
fields, `files: return workspace.run()` would have answered `evidence: null` where the original says
`{'basis': 'static', 'assumes': []}`, and any `log()` before the run would have stayed in the answer. The third
(replayed benches) is why `scan: workspace.tiles()` answers at all rather than with engine errors.

**What cost the most time** was the orphaned job queue: the original's `work_loop` thread drains `jobs` between
steps, invisibly, so my recording was made with tiles recomputed while the port's were still `stale` — it surfaced
only as `status: "stale"` and `gen` mismatches. Second: the read-only, non-pristine state copy.
