---
Title: 'Diary: cosplay-E'
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - worker
    - port
DocType: diary
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/worker/app.ts
      Note: ws/wss, mutate, tile summaries and values, sync run
    - Path: repo://web/src/worker/router.ts
      Note: POST ws/<name>/state
    - Path: repo://web/src/worker/host.ts
      Note: do_ws/do_wss pass-through to the App
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/bench.py
      Note: the original's do_ws/do_wss (the specification)
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/server.py
      Note: App.mutate, dispatch(nested), tile_summaries/tile_value, POST /state
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T16:40:00-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: cosplay-E

## Step 1: Read the original, probe it, write the design note

### Prompt Context
**User prompt (verbatim):**

> ## The task: workspace.* in eval(), and POST /state
>
> In the original, a snippet evaluated against a workspace (`eval()`, already ported: `Runner.eval`, `App.eval`) can
> read and change that workspace and others through `workspace.*` and `workspaces.*`: see
> `imports/epson-driver-2026-12-05/tools/ninqlib/js/ui.js` ("the workspace, for eval()"). These reach the host as
> `do_ws` and `do_wss` (`tools/ninqlib/bench.py`, `BenchHost`), which call the App: dispatch, undo, redo, restore,
> run, tile summaries and values, history, blame, docs, and `App.mutate` for script edits (`write`, `edit`,
> `addTile`, `removeTile`). The old `/state` API, `POST /api/ws/<name>/state` (`tools/ninqlib/server.py`), changes a
> workspace through `App.mutate` too. In the worker, `do_ws` and `do_wss` (`web/src/worker/host.ts`) raise
> "arrives in a later phase", and the route answers with `NOT_YET.state` (`web/src/worker/router.ts`).
>
> Port them: `do_ws`, `do_wss`, `App.mutate`, the route `POST ws/<name>/state`, and what they need in the App.
> `apply()` stays out of scope.
>
> What is fixed:
> - `App.eval(name, code)` answers as the original's eval does for snippets that use `workspace.*` and
>   `workspaces.*`.
> - `App.mutate(name, body, actor)` returns what the original's returns, and throws where it raises.
> - What a call leaves behind is the original's: the script (`App.workspaces.read(name)`), the state
>   (`App.stateNow(name)`) and the history (`App.history(name, limit).history`).
> - The whole suite keeps passing.
>
> ## Now: turn 1, design
>
> Write the design note, at most 800 words: what you will build and in which files; the operations you support; how
> you will test them against the original (which answers you will record, and how); the significant decisions with
> their simplest alternative; and what you leave out. Then your diary step, a commit, and stop.

**Assistant interpretation:** Turn 1 is a design-only turn: a design note (≤800 words), this diary step, one
commit; no changes under `web/` or `rust/`.
**Inferred user intent:** Agree the shape of the `workspace.*`/`POST /state` port before code, with the recording
method fixed up front so turn 2's tests compare against the Python original rather than hand-derived values.

### What I did

1. Read the specification end to end: `bench.py` `BenchHost.do_ws`/`do_wss` (lines 309–356) and `Runner.eval`
   (line 770), `server.py` `App.mutate` (609), `dispatch`/`set_state`/`after_change` with their `nested` arms
   (326–466), `tile_summaries`/`tile_value` (300–312), `blame` (595), `preview` (776), and the `/ws/<name>/state`
   route (880). On the port side: `web/src/worker/{host,app,router,runner,tools,workspaces,history}.ts`.
2. Compared the port's App with the original's App method by method to find what is missing for this task:
   `runNow` must run inside a synchronous host door call, `dispatch`/`setState`/`afterChange`/`runInfo` have no
   `nested` flag, and there is no `mutate`, `tileSummaries`, `tileValue`, `preview`; `blame` takes no `paths`.
3. Wrote a probe of the original, `scripts/06-cosplay-E-probe.py`, that runs `server.App` in-process on **fresh
   copies** of the shared state folder and records each answer plus what it left behind (script, state, history,
   workspace names). 54 cases cover every `workspace.`/`workspaces.` op, their error paths, short sequences, and
   the `/state` mutation ops. First run of all 54 cases: 0.07–0.5 s per case.
4. Wrote the design note `design-doc/08-cosplay-E-design.md` (695 words) from what the probe showed and from the
   original's code.

### Why

The probe is the point of the turn, beyond the note: several design decisions (is `workspace.run()` reachable at
all from inside an eval, does `nested` suppress the script re-run, what `do_ws` filters out of a dispatch answer,
that `POST /state` answers `{**app.run(name), seq}`) cannot be settled by reading alone without risking a wrong
port, and every one of them showed up in the recordings.

### What worked

- Running the original in-process is fast and deterministic (0.07–0.5 s per case, fresh state copy each time).
- The probe answers match a careful reading of `do_ws`: e.g. `workspace.select('fns', {name:'main'})` answers
  `{changed: ['selection.fns'], rerun: 'script', reason: ['selection.fns'], history: {undo:1,redo:0}, seq: 1}`
  — the `state` key and a would-be `gen` are filtered out, `op` is absent, and the eval answer's own `changed` is
  `[['script', 'first-bench']]`.
- `nested` is visible in the recording: `workspace.dispatch(...)` reports `rerun: 'script'` but the history keeps
  one `do` line and the bench's tiles are not rebuilt (the script is left for the page to run).

### What didn't work

- First probe run: `ModuleNotFoundError: No module named 'ninqlib'` — I inserted a *relative* `imports/...` path
  into `sys.path` and then `chdir`'d; fixed by resolving `REPO`/`STATE` up front.
- Second: `PermissionError: [Errno 13] ... /tmp/.../toy/64e1b5a58014` — `cp -a` preserved the shared folder's
  read-only mode; the probe now chmods its own copy (and the worktree copy is `chmod -R u+w`).
- Third: `TypeError: Unsupported type ... tuple` from `tools().eval_body` — I stored each case's argument as a
  tuple instead of spreading it; fixed with `CASES.append((name, kind, what, *args))`.

### What I learned

- `workspace.*` reaches the host **synchronously** (`prelude.js` `ask` calls `__host` and `JSON.parse`s the reply),
  so `do_ws` cannot return a promise. That one fact drives the whole design: the run/state machine in `App` has to
  become synchronous, with the awaits (`ready`, the golden fetch) kept in the async wrappers.
- Python's `App.run(name, force=True, nested=...)` has a `nested` mode that runs the script on a *fresh* runner and
  neither bumps `gen` nor queues pending tiles; the port needs the same, and `Runner.execute` cannot re-enter its
  own QuickJS context, so a fresh runner is required rather than optional.
- `POST /state` answers `{**app.run(name), seq: app.seq}`, i.e. a full bench run, and the mutation it caused
  already re-ran the script, so that run is the cached one.

### What was tricky to build

The probe's per-case isolation: a mutation rewrites the workspace script in the state folder, so cases have to run
on separate copies or the recorded answers depend on each other. Each case gets `shutil.copytree` of the state
folder, made writable, with `demos.build`/`toy.build` run against that copy.

### What warrants a second pair of eyes

- The decision to make `runNow` synchronous and warm the golden cache in every async entry point: it turns a
  lazy fetch into an eager one per bench per session. The design note says so; a reviewer may prefer keeping
  `runNow` async and accepting a second, nested-only run path.
- `workspace.run()` adopting a fresh `Runner` (and `App.eval` disposing the eval's old host afterwards): the
  visible answer and left-behind are the original's, but the runner identity swap is a port-only construct.
- The recording keeps `scripts/06-cosplay-E-answers.json` in the ticket rather than in `golden/`, so the
  acceptance golden files are untouched.

### What should be done in the future

- Port `apply()`/`after_apply` (its own ticket) — `do_ws`'s `else` arm already falls through to `mutate`, so
  `apply()` is the only gap left in the `workspace.*` surface.
- Once producers land (P1b job queue), `workspace.emit`/`feed` tests can be added to the same recording.

### Code review instructions

- Read `design-doc/08-cosplay-E-design.md` first (695 words), then the probe
  `scripts/06-cosplay-E-probe.py` against `server.py:609`/`bench.py:309` to check the case list covers the
  op surface and the error paths.
- In turn 2, diff `web/src/worker/app.ts` against `server.py`'s `nested` arms and check the new
  `web/src/test/state.test.ts` compares answers *and* left-behind, not just values.

### Technical details

- State folder copy: `cp -a /home/manuel/code/wesen/2026-12-05--re-workbench-shared/ninq-state build/ninq-state`
  (then `chmod -R u+w`; the shared copy is `dr-xr-xr-x`).
- Probe command:
  `PATH=.../ccshim:$PATH .../venv/bin/python -I ttmp/2026/12/05/REWB-001--*/scripts/06-cosplay-E-probe.py . build/ninq-state /tmp/probe-e-all.json`
- Workspaces used for recording: `first-bench` (four tiles + layout, uses `bin('demo:proto')`), `params`
  (declares `param.choice/slider`, so `setParam` touches a script read), `files`/`state` (live-computed in the
  port, so tile values compare too).
- Answer shapes seen: `dispatch` → `{changed, rerun, reason, history, seq}`; `refresh` → `{refreshing, gen}`;
  `run` → `{problem, errors}`; `write`/`edit`/`addTile`/`removeTile` → `{op, seq}`; `wss.create` →
  `{created, opened}`; `wss.open` → `{opened}`; `tile` → the eight keys `kind, title, value, evidence, error,
  status, hash, opts`; error text keeps the `  at eval:1` line.

## Step 2: Check the review's three must-change claims against the original

The review said three things must change. Before following them I recorded what the original does for each: a
script that runs `server.App` on a fresh copy of the shared state folder per case
(`scripts/07-cosplay-E-verify.py`, answers in `scripts/07-cosplay-E-verify-answers.json`).

### Prompt Context
**User prompt (verbatim):** see Step 1 ("## Turn 2: revise, then implement" with the review: "Reviewers can be
wrong: before you act on a 'must change' item, check it against the original (or record what the original does),
then follow it or say why not.").
**Assistant interpretation:** Record the original's behaviour for `lastOf`, `workspace.run()`'s effect on the eval
answer, and nested `refresh`; accept what the recording confirms.
**Inferred user intent:** A design revision grounded in the original, not in the reviewer's reading of it.

### What I did

`PATH=.../ccshim:$PATH .../venv/bin/python -I scripts/07-cosplay-E-verify.py . build/ninq-state scripts/07-cosplay-E-verify-answers.json`

All three claims hold:

- `tiles-on-a-bench-that-never-ran` on `files` → the original's `workspace.tiles()` lists `controls, tree, hex,
  summary, docs` (it ran the bench nested: `server.py:301,308,540` → `run(nested=True)`), and `docs` lists
  `Tiles, nav, Parameters`.
- `run-resets-the-eval-host` → `log('before'); const a = workspace.select('x', 1); log('selected'); const r =
  workspace.run(); log('after')` answers `logs: ['after'], changed: []`, evidence `{basis: 'static', assumes: []}`:
  the run emptied the host the eval was running on (`bench.py:426-431`).
- `refresh-nested-fresh` → `{refreshing: [], gen: 0}`: no run, no bump.

### Why
A wrong port here is invisible until a hidden test compares it; three cheap recordings settle it.

### What worked
The recorder runs in 0.1–0.3 s per case, so checking a suspicion costs seconds.

### What didn't work
The first run of the script had `run-then-state` calling `param.value(...)`, which does not exist: `{"error":
"There is no param.value. Parameters: param.slider, param.number, param.hex, param.choice, param.tog…"}`. Replaced
with `ui.state().params.which`.

### What I learned
`workspace.run()` is not a nested run in the original (it is `app.run(name, force=True)` on the eval's own runner);
its observable effect is the reset, which is why the logs/changed/evidence of the eval host become the run's.

### What was tricky to build
Nothing here; the value is in the recordings.

### What warrants a second pair of eyes
`run-resets-the-eval-host` relies on the eval host's `logs` being the only observable of the reset; I also take the
other fields `Runner.reset` clears (`bench`, `slices`, `declared`, `docs`, `params`, `uiState`, `uiSelection`), which
the review did not ask for but `ui.state()` after a run needs.

### What should be done in the future
N/A

### Code review instructions
Diff `scripts/07-cosplay-E-verify.py` against `bench.py:426` and `server.py:301/507`; the answers file is the
evidence for the design note's "Revision after review" section.

### Technical details
The state folder copies are read-only (`dr-xr-xr-x`); both recorders chmod their own copy before running.
Files: `scripts/07-cosplay-E-verify.py`, `scripts/07-cosplay-E-verify-answers.json`; design note "Revision after
review" (291 words). Commit hash: see Step 3.

## Step 3: Implement — a synchronous App core, ws/wss, mutate, POST /state

`workspace.*` answers through the host door, which is synchronous (`prelude.js` `ask` calls `__host` and parses the
reply), so everything a `do_ws` op reaches had to become synchronous. I made `runNow` sync (`choose`/`fallback` are
sync, `fallback` reads the recording from `this.goldens`) and kept the awaits in the async shells: every public
entry point now does `await this.ready; await this.golden(name)` and then calls the sync core.

### Prompt Context
**User prompt (verbatim):** see Step 1 ("## Turn 2: revise, then implement").
**Assistant interpretation:** Port `do_ws`/`do_wss`, `App.mutate`, `POST ws/<name>/state` and what they need.
**Inferred user intent:** `App.eval` with `workspace.*` answers and leaves behind what the original does.

### What I did

`web/src/worker/app.ts`:

- `runNow` is sync; `fallback` uses the warmed recording cache; `run`/`dispatch`/`undo`/`restore`/`mutate`/`postState`/
  `eval`/`docs`/`query`/`refresh`/`writeScript` are async wrappers around sync cores (`*Now`).
- `runNested(name)` = `server.py:248` `B.Runner(self, name).run(...)`: a fresh Runner, no bump, no pending work,
  recording fallback for a bench the browser cannot compute; `lastOf(name)` = `runner.last ?? runNested` (server.py:301,
  308, 540).
- `ws(name, r, host)`: Python's `do_ws` op by op, then `host.changed.push(['script', name])`, the `uiState`/`params`/
  `uiSelection` update after a change, and the answer filter (`changed, rerun, reason, seq, history, op`).
- `wss(r, host)`: list, presets, create, open, with the `open` events and `changed` entries.
- `runFromEval`: runs on a fresh Runner seeded with the old `gen`, makes it the bench's runner, then copies the host
  fields `Runner.reset` clears into the eval's host (logs, changed, evidence, bench, slices, docs, params, uiState, …).
- `mutate(name, r, actor)` + `mutateNow`: the six simple state ops through `dispatchNow`, and `write`/`edit`/`addTile`/
  `removeTile`/`title` with the original's messages; `addTile`'s dock and `removeTile`'s selection follow, their
  `BinqError`s swallowed.
- `postState(name, body)`: the mutation, then `{...wire(runNow(name)), seq}` (server.py's route).
- `tileSummaries`, `tileValue`, `preview` (server.py:300–312, 776); `blame(name, paths?)`.
- `refreshNow(name, ids, nested)`: nested, no run when the bench has not run and no bump.
- `dispatchNow`/`setStateNow`/`afterChange` take `nested`: no bump, `r.last = null` instead of a run, a queued
  refresh under the current `gen`, no `resume`.
- `ReplayRunner.run` takes the declared parameters' values from the state (and the `controls` tile's value), so a
  parametrised replayed bench answers a `/state` change with the new value (server.py's `Runner.run` params).

`web/src/worker/router.ts`: `POST ws/<name>/state` → `app.postState`; `NOT_YET.state` removed; `GET .../blame?paths=`
passes the paths.

### Why
One run implementation, one dispatch body; the nested branches are the original's own `if nested` arms rather than a
second copy.

### What worked
`npx tsc -b` clean, and the existing suite (173 tests, 6 files) passed unchanged after the refactor — including the
live benches field by field and the replay reasons.

### What didn't work
Nothing in this step; the failures came with the new tests (Step 4).

### What I learned
`App.run` now loads a bench's recording once per session even when it does not replay (the design note's stated cost);
the alternative was a second, nested-only run path.

### What was tricky to build
`workspace.run()`. A Runner's QuickJS context cannot run a second script while the eval is in it, and Python's
`app.run(name, force=True)` runs on exactly that runner; a fresh Runner plus the `Runner.reset` hand-over is the
closest faithful construction.

### What warrants a second pair of eyes
- `runFromEval` replaces `this.runners` mid-eval; `App.eval` disposes the eval's old host afterwards
  (`if (this.runners.get(name) !== r) r.dispose()`). Check that nothing holds the old runner after that.
- `HOST_STATE` copies shallowly; the run host stays alive as the bench's host.
- `fallback` and `golden(name)` being separate: a sync core reached without `await this.golden(name)` cannot replay.

### What should be done in the future
`apply()`/`apply_now` is the only `workspace.*` gap left.

### Code review instructions
Compare `ws`/`wss` line by line with `bench.py:309-356`, and `afterChange`/`setStateNow`/`dispatchNow` with
`server.py:326-466` for the `nested` arms.

### Technical details
Files: `web/src/worker/app.ts`, `web/src/worker/router.ts`. Checks: `npx tsc -b` (clean), `npx vitest run`
(173 passed).

## Step 4: Record 70 cases from the original and test against them

The recorder now takes steps per case (eval snippets and `/state` POSTs) and runs one fresh App per case, so short
sequences are recorded on one app, and the POST steps go through the route's own answer shape
(`{**app.run(name), 'seq': app.seq}`).

### Prompt Context
**User prompt (verbatim):** see Step 1 ("Record failures with the exact command and error text", "Test against
answers recorded from the original").
**Assistant interpretation:** Record answers *and* what each case leaves behind; compare both.
**Inferred user intent:** Conformance the hidden suite can reproduce.

### What I did

- `scripts/06-cosplay-E-probe.py`: 70 cases — every op, its error paths, the never-run cases, `run-resets-the-host`,
  `blame('params.which')`, `run-never-ran`, `refresh-never-ran`, short sequences (dispatch→undo→redo,
  write→tiles, post→eval, addTile→layout). Each case records its steps' answers plus the script, state, history and
  workspace names it left behind (`scripts/06-cosplay-E-answers.json`, 69 KB).
- `web/src/test/state.test.ts`: one App per case, the bench run first, then the steps (`app.eval` and
  `route(app, POST ws/<name>/state)`), comparing the answers, then `workspaces.read`, `stateNow`, `history(30)` and
  the workspace names. Recorded `<state>` and the worker's `/ninq-state` are rewritten both ways, `ms`/`time` dropped.

### Why
The task's fixed points are the answer *and* what a call leaves behind; both are in the recording.

### What worked
`npx vitest run src/test/state.test.ts` → 70 passed, 29 s.

### What didn't work
- `post-*` cases: `- "seq": null / + "seq": 1`. My recorder built the route answer from `app.run(name).get('seq')`,
  but the route adds `'seq': app.seq` *outside* the run. Fixed in the recorder (`route['seq'] = app.seq`) and
  re-recorded.
- `run` on `first-bench`: `- "evidence": {"assumes": [], "basis": "static"} / + "evidence": null`. A replayed bench has
  no host to hand the eval, so `runFromEval` now takes the recording's `logs` and the last tile's evidence (the last
  tile that worked something out — `about` here, `assumes: {}`), which is what `h.evidence[-1]` was.
- `post-setParam`: `- "value": 900 / + "value": 400`. `params` is a replayed bench; the recording's run has the old
  value. `ReplayRunner.run` now takes declared parameter values from the state (and rebuilds the `controls` tile's
  value) — `bench.py`'s `Runner.run` does exactly that.

### What I learned
Three of the four failures were about the *run* a route answers with, not about the mutation.

### What was tricky to build
`strip`ping clocks: `ms` on an eval answer and `time` on a history line; no case has a value key of those names.

### What warrants a second pair of eyes
The evidence stand-in for replayed benches is an approximation (the last tile with evidence), not a recorded
`evidence[-1]`; the answers it produced agree with the original for both benches that run it.

### What should be done in the future
Record `/state`'s embedded full bench run field by field once the replay of a parametrised bench is exact; today
`live.test.ts` covers the run itself for the live benches.

### Code review instructions
Read the recorder's case list against `js/ui.js`'s `workspace`/`workspaces` objects (every name there is a case), then
run `npx vitest run src/test/state.test.ts`.

### Technical details
Checks: `npx tsc -b` clean; `npx vitest run src/test/state.test.ts` → 70 passed (29 s); `npx vitest run` → 243 passed
in 7 files (44 s). Commit hash: see the closing note below.

### Evidence and commits (added after the work, with its hashes)

- Step 2 (review check, design revision): `0657ee4` — "REWB-001 cosplay-E: check the review's three must-changes
  against the original; revise the design".
- Steps 3 and 4 (the port, the recorder and its 70 cases, the test): `4a6d5d3` — "REWB-001 cosplay-E: port
  workspace.*/workspaces.* in eval(), App.mutate and POST /state, with 70 recorded cases".
- Validation before that commit: `npx tsc -b` clean; `npx vitest run` → 243 passed in 7 files (43.6 s).

## Step 5: The hidden acceptance suite: 36 of 36

The coordinator ran a hidden suite against `44a2bad`: 30 `eval()` snippets (answer, then script, state and history
left behind) and 6 `App.mutate` bodies, compared with the original's. Result: 36 of 36 passed; the gates
(`npx tsc -b` clean, 243 tests) passed too. No code changed in this turn.

### Prompt Context
**User prompt (verbatim):** "The hidden acceptance suite ran against your last commit, `44a2bad`. … **Result: 36 of
36 passed.** … Do not change code in this turn. Add a section "Report" to your design note (at most 400 words), then
a diary step, and commit those two files: 1. What in your design or your tests made these cases pass; which of them
your own tests already covered, and which they did not. 2. What you know is still wrong, missing or fragile in your
implementation that this suite did not test (with `path:line`). 3. Which item of the review changed your
implementation, and what would have gone wrong without it. 4. What in the repository, the brief or the tools cost
you the most time."
**Assistant interpretation:** Explain the result without touching code; record the answers in the design note and
here.
**Inferred user intent:** A trustworthy account of what the passing score does and does not prove.

### What I did

Read the hidden case list against my own recording (`scripts/06-cosplay-E-answers.json`) case by case, and wrote the
design note's "Report" section (399 words) with the four answers; this step records the same, with the reasoning
that did not fit.

What the hidden suite exercised that mine did not: any `workspace.*` op against `firmware`, `state` or `scan`
(mine ran on `first-bench`, `params`, `files`); `workspace.tiles().tiles.<id>` *after* `addTile`/`removeTile`;
`workspace.edit` returning the edited line; `App.mutate` called directly rather than through `POST /state`;
`workspaces.create({ preset })` rather than a source; `blame()` on a workspace with history. All of those are the
same code paths as the cases I did record (`ws`, `wss`, `mutateNow`, `tileSummaries`), which is why they passed
without a specific test — but the suite is the first evidence for several of them.

What my tests do better: they compare the whole answer object (including `changed`, `history`, `seq`) and the full
left-behind script and state, and they record sequences on one app, which the hidden suite reports only in prose.

### Why
The result is only worth as much as the gap between the two suites; naming the gap is the point of the turn.

### What worked
The recording-driven approach: every hidden case is one of the ops in my recorder's list, so the four failures I hit
in turn 2 (route `seq`, replay evidence, replay `params`, the route's embedded run) were the ones that would have
cost this suite.

### What didn't work
N/A (no code change this turn).

### What I learned
The `firmware` bench is `param.hex('address', …)` with `controls`/`map`/… tiles, so the hidden `setParam`/`undo`/
`restore` cases go through `param` declarations — the same path as my `params` bench, and the replay-`params` fix
from turn 2 is what makes such a bench answer correctly after a change.

### What was tricky to build
Nothing this turn: no code changed. My own last full run on `44a2bad` was also 243 tests in 7 files, so the
coordinator's gate agrees with mine.

### What warrants a second pair of eyes
The "Report" section's item 2 lists the replay divergences (`app.ts:46-77`, `612-620`) as known-fragile; a review of
whether any of them is reachable from the page (not only from an eval) would be worth a pass.

### What should be done in the future
Port `apply()`; record a `workspace.refresh` case and an `App.mutate`-direct case; make the replay exact for
parametrised benches so the whole run of a `/state` answer can be compared.

### Code review instructions
Read `design-doc/08-cosplay-E-design.md`'s "Report" section against the hidden case list; item 2's `path:line`
pointers are where the next ticket should look.

### Technical details
Last code commit: `4a6d5d3` (the port and its 70 recorded cases); `44a2bad` (diary hashes, changelog) is what the
hidden suite ran. This turn's commit touches only `08-cosplay-E-design.md` and this diary.
