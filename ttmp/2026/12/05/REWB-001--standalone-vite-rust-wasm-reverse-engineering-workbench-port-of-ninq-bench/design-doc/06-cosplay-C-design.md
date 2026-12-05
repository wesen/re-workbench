---
Title: cosplay-C design — workspace.* in eval(), and POST /state
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - reverse-engineering
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/worker/app.ts
      Note: server.py App; gains the sync cores and App.mutate
    - Path: repo://web/src/worker/host.ts
      Note: BenchHost.do_ws / do_wss, the port of bench.py's op tables
    - Path: repo://web/src/worker/router.ts
      Note: POST ws/<name>/state
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/bench.py
      Note: BenchHost.do_ws/do_wss (the specification)
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/server.py
      Note: App.mutate, the /state route, preview(), tile_summaries/tile_value/bench_docs
ExternalSources: []
Summary: "Port do_ws, do_wss, App.mutate and POST ws/<name>/state on synchronous App cores; test against answers recorded from the original."
LastUpdated: 2026-12-05T16:40:00-05:00
WhatFor: "The design for eval() snippets that use workspace.* and workspaces.*, and the old /state route"
WhenToUse: "When implementing or reviewing the workspace door in the worker, or when a workspace.* answer and the original's differ"
---

# cosplay-C design — `workspace.*` in eval(), and `POST /state`

## Goal and supported input

A snippet passed to `App.eval(name, code)` — and a body posted to `ws/<name>/state` — may use the
JS words `workspace.*`, `workspaces.*` and `dispatch()` that `ui.js` defines. The Python original answers
those through `BenchHost.do_ws`/`do_wss` (`bench.py`) and `App.mutate` (`server.py`); the worker answers
them with "arrives in a later phase". This session ports those three plus the route.

Supported input: a workspace that exists (`App.workspaces.read` succeeds), and any `op` the original's
`do_ws`/`do_wss`/`mutate` knows. Anything else behaves as it does there (an unknown op raises; a missing
workspace raises). Outside that domain nothing is promised.

## Files and shape

- `web/src/worker/host.ts` — `do_ws`, `do_wss` with the op tables, written line for line after
  `BenchHost.do_ws`/`do_wss`, including the host bookkeeping that lives there in Python: `changed` gets
  `('script', name)`, and `uiState`/`params`/`uiSelection` are re-read from `out.state`; a mutation answer
  is cut to `changed, rerun, reason, seq, history, op`. `do_wss`'s `create`/`open` push `changed`.
- `web/src/worker/app.ts` — `App.mutate(name, r, actor, nested)` (script edits: `write`, `edit`,
  `addTile`, `removeTile`; the simple state ops through `dispatch`; `title` raises as the original does),
  plus small sync readers the op table needs: `tileSummaries`, `tileValue`, `docsSync`, `blame(name,
  paths)`, `lastRunSync`, `nestedRun`, and `preview()` (`server.py:776`). The existing `App.query` is
  rebased on `tileValue` as the original's `tile_query` is on `tile_value`. `App.change(name, body)` is
  the route body: `mutate(..., 'person')`, then `{...await run(name), seq}`.
- `web/src/worker/router.ts` — `POST ws/<name>/state` → `app.change`; `NOT_YET.state` goes.

## The one hard decision: sync cores

The QuickJS door is synchronous: the script calls `__host(text)` and gets a JSON string back, so a
`do_*` that returns a Promise would answer `{}` silently. The original's App is synchronous; this port's
methods are `async` only because of `await this.ready` and the golden-replay fallback. So each method the
door needs is split: a sync core (`dispatchNow`, `undoNow`/`redoNow`, `restoreNow`, `setStateNow`,
`refreshNow`, `runInfoNow`, `runLive`, `nestedRun`) and the existing async wrapper (unchanged signature,
`await ready` + the replay fallback + `wire`). The nested call from eval takes the sync path only.

Simplest alternative: make the whole answer async by suspending QuickJS — impossible with
`@jitl/quickjs-wasmfile-release-sync` (no asyncify), so rejected. Second alternative: give the door its
own copy of dispatch/after-change for the nested case — rejected, two paths would drift; the split keeps
one body per job and the page path keeps its current code.

`nested: true` then means, as in Python: no `bump`, an effect and a stale `info` come from a fresh
`Runner` (so the host running the eval is left alone), `afterChange` sets `last = null` instead of rerunning
the bench (no `bench` key in the answer), no `resume`, and a refresh is enqueued under the current gen.

## Tests against the original

New: `scripts/06-cosplay-C-ws/` — `cases.json` (kind `eval` with `code`, kind `state` with `body`, and the
source of a small probe workspace, so both sides start from the same script), `01-record-ws-oracle.py`
modelled on `scripts/04-cosplay-r1/01-record-eval-oracle.py`, and the `answers-ws.json` it records.
Per case the recorder runs the original on a copy of the shared state: `app.run(name)` (the bench is open),
then `runner.eval(read(name), code, overlay(name))` followed by `app.event('eval', …)` — what
`POST /eval` does — and records the answer without `ms`, then `workspaces.read(name)`, `state_now(name)`
and `history(name).list(12)` without `time`. For `state`: `app.mutate(name, body, 'person')` and
`{**app.run(name), 'seq': app.seq}`, recorded as its key set plus `state`, `problem`, `title`, `seq`,
`history`, `ids` and each tile's `kind/title/status/error` (values, hashes and `ms` are not compared); a
raise is recorded as its `str`. `web/src/test/ws.test.ts` replays the same cases through `App.eval` and
`route(...)`/`POST state` and compares answer, script, state and history.

Cases cover: the read ops (`name`, `script`, `state`, `layout`, `tiles`, `tile`, `history`, `blame`,
`docs`); `dispatch` of an action and of a list with `{why}`, once where the script reads what changed
(`rerun: 'script'`) and once where only a builder does (`rerun: 'tiles'`); `undo`/`redo`/`restore`;
`select`/`setParam`/`setLayout`/`dock`/`close`/`open`; `write` (good, unparsable, and `{force: true}`);
`edit` (once, zero times, twice); `addTile` (with and without `dock`), `removeTile`, `title`;
`workspaces.list`/`presets`/`open`/`create`/`create` from a preset; and the route's errors.

## Left out

`apply()` and everything only it needs (`Runner.apply`, `after_apply`, `do_apply_now`): out of scope. Also
out of scope: proposals, producers/`emit`, OPFS persistence of the writes, `wire()` trimming inside eval
answers (an existing difference: the original wires the HTTP body), and a golden replay *inside* a nested
run — a nested run is live, and `tiles`/`tile`/`run` use the runner's `last` when the bench has run on the
page (which is the case for a replayed bench).

## Later

Deciding D11 (page-side reducers) is untouched. Producers and OPFS come with their own tickets.

## References

- `bench.py:BenchHost.do_ws`, `do_wss`; `server.py:App.mutate`, `App.preview`, `Handler.api` (`ws/<n>/state`).
- `web/src/test/eval.test.ts` (the eval port this builds on), `scripts/04-cosplay-r1/`.

## Revision after review

**Accepted: `workspace.run()` must not re-run the eval's runner.** Checked against the original with my own
recording (`scripts/06-cosplay-C-ws`, case on `files`: `log('before'); workspace.select('x', 1); const r =
workspace.run(); log('after'); return r`) → `logs: ['after'], changed: [], evidence: {basis: 'static',
assumes: []}`: the original re-runs its runner, so `Runner.reset` wipes the snippet's logs and evidence and the
run refills them. The browser cannot dispose the QuickJS context the snippet runs in, so the run happens on a
fresh `Runner` and then the fields `bench.py: Runner.reset` clears (plus `set_state`) are copied into the eval's
host — the same answer, one comment saying why.

**Accepted: a nested run is also the answer to "no last run".** `lastRunSync` is `runner(name).last ?? nestedRun`,
as `server.py:301/308/540` do. Beyond the review: `App.eval` takes the recording (`this.golden`) before running
the snippet, and `nestedRun` prefers a recording that matches the script when the live run needed engine
operations the browser lacks — so `workspace.tiles()` on a replayed bench answers the recording, not `NotPorted`.

**Accepted: one async contract.** `App.mutate` is async for the route; `mutateNested` is the sync core a snippet
uses, as with `dispatch`/`undo`/`restore`/`refresh`.

**Accepted the cut:** `App.query` is untouched.

**Accepted the framework change, with the deviation noted:** the op tables live in `App.ws`/`App.wss` (the port
already had that hook) rather than in `host.ts`; `bench.py` keeps them in `BenchHost`, but `host.ts` would then
need a dozen sync readers on `HostApp`, and the host bookkeeping is three lines either way.

## Report

The hidden suite's 36 cases (30 snippets, 6 mutate bodies) all pass. Three things in the design did it: one body
per op with a nested twin (`dispatchNested`, `mutateNested`, `setStateNested`, `runInfoNow`), so a snippet and the
page cannot drift; `App.ws`'s host bookkeeping and answer cut copied from `bench.py:BenchHost.do_ws`; and tests
that record answers *plus what each call leaves behind* (script, state, history) from the original, not values
derived by hand — the same four things the suite compares, error texts included.

My 79 cases covered: `name`, `script`, `state`, `layout`, `tiles`, `tile` (and `No tile`), `history`, `blame`,
`dispatch` with `why` and with `rerun` script/tiles/none, `undo`, `redo`, `restore`, `refresh`, `run` (the
reviewer's `files` snippet verbatim), `select`, `setParam`, `goto`, `close`/`open`, `dock`, `setLayout`, `edit`
(0, 1, 2 occurrences), `addTile` (± `dock`), `removeTile`, `write` (good, unparsable, `force`), `workspaces.*`
(list, presets, create ± preset, open existing/unknown), all six `/state` ops and three error bodies. Not covered:
the whole `docs()` object, `tiles()` on another live bench (`scan`), `tile('bytes')` on `firmware`, `open('scan')`,
"write then run in one snippet" — they pass because each is the same code path as a recorded case, not because
they were tested.

Still wrong or fragile, untested by the suite: `app.ts:713` counts `edit` occurrences with `split().length - 1`
where Python's `str.count('')` is `len + 1` (an empty `old` differs); `app.ts:519` queues a `feeds/start` job
before the rerun (Python queues it after `after_change`) — producers are unported, so invisible; `app.ts:40`
`pyJson` prints `1.0` as `1` and has no `default=str`; `app.ts:59` `HOST_RESULT` mirrors `runner.ts:38`
`Runner.reset` by hand; `app.ts:419` fetches a recording whenever the bench has not run, and a failed fetch
silently degrades to a live nested run (`NotPorted` tile errors); `app.ts:766` `'state' in out` assumes an object;
`app.ts:102` the port's `replay` key, masked in my test.

The review item that changed the implementation is item 1: my design ran `workspace.run()` on the eval's runner,
whose context `BenchHost.context()` disposes — it would have aborted QuickJS mid-snippet (`JS_FreeRuntime`, then
`QuickJSUseAfterFree`), and even had it survived, answered with the wrong `logs` and `changed`.

The oracle harness cost the most time (reproducing the route's exact effects, four recorder bugs, the read-only
state copy); the port was mechanical once `bench.py` and `server.py` were read.
