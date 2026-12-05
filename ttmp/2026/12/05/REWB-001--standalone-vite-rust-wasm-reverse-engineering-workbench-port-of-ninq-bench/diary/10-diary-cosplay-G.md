---
Title: 'Diary: cosplay-G'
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
DocType: diary
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/design-doc/10-cosplay-G-design.md
      Note: The design note this diary step accompanies
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/scripts/06-cosplay-G-probe.py
      Note: The probe that ran the original's eval() with workspace.* and POST /state
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T16:45:00.000000000-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: cosplay-G

## Step 1: Read the original and the port, probe the original's answers, write the design

I orient in the worktree, read the pieces `workspace.*` passes through in the Python original (`js/ui.js`,
`bench.py: BenchHost.do_ws/do_wss`, `server.py: App.mutate` and the route), and confirm what the port already has.
Then I run the original in-process with a probe (a copy of the shared state folder) to see the answer shapes, and
write the design note.

### Prompt Context
**User prompt (verbatim):** "## The task: workspace.* in eval(), and POST /state

In the original, a snippet evaluated against a workspace (`eval()`, already ported: `Runner.eval`, `App.eval`) can
read and change that workspace and others through `workspace.*` and `workspaces.*`: see
`imports/epson-driver-2026-12-05/tools/ninqlib/js/ui.js` (\"the workspace, for eval()\"). These reach the host as
`do_ws` and `do_wss` (`tools/ninqlib/bench.py`, `BenchHost`), which call the App: dispatch, undo, redo, restore, run,
tile summaries and values, history, blame, docs, and `App.mutate` for script edits (`write`, `edit`, `addTile`,
`removeTile`). The old `/state` API, `POST /api/ws/<name>/state` (`tools/ninqlib/server.py`), changes a workspace
through `App.mutate` too. In the worker, `do_ws` and `do_wss` (`web/src/worker/host.ts`) raise \"arrives in a later
phase\", and the route answers with `NOT_YET.state` (`web/src/worker/router.ts`).

Port them: `do_ws`, `do_wss`, `App.mutate`, the route `POST ws/<name>/state`, and what they need in the App.
`apply()` stays out of scope.

What is fixed:
- `App.eval(name, code)` answers as the original's eval does for snippets that use `workspace.*` and
  `workspaces.*`.
- `App.mutate(name, body, actor)` returns what the original's returns, and throws where it raises.
- What a call leaves behind is the original's: the script (`App.workspaces.read(name)`), the state
  (`App.stateNow(name)`) and the history (`App.history(name, limit).history`).
- The whole suite keeps passing.

### Acceptance

- Your own tests compare with answers you recorded from the original.
- `npx tsc -b` is clean and the whole suite passes.
- A hidden suite runs snippets and `/state` changes of this kind and compares the answers, and what they leave
  behind, with the original's.

## Now: turn 1, design

Write the design note, at most 800 words: what you will build and in which files; the operations you support; how
you will test them against the original (which answers you will record, and how); the significant decisions with
their simplest alternative; and what you leave out. Then your diary step, a commit, and stop."

**Assistant interpretation:** Design (this turn only) the port of `do_ws`/`do_wss`, `App.mutate` and
`POST ws/<name>/state` on top of the existing `App.eval`, and say how the port will be validated against answers
recorded from the Python original.
**Inferred user intent:** A snippet in the console/agent can change its bench (`workspace.dispatch`, `write`,
`undo`, …) and the old `/state` API keeps working in the browser build, with the original's answers and effects.
**Commit (code):** N/A (design turn; the notes are committed at the end of it)

### What I did
- Read `web/src/worker/host.ts` (the door, `do_ws`/`do_wss`, `do_eval_result`), `runner.ts` (`execute`, `run`,
  `eval`, `effect`), `app.ts` (the async route paths, `stateNow`, `saveState`, `afterChange`), `router.ts`,
  `workspaces.ts`, `history.ts`, `tools.ts` (`check`, `addTile`, `removeTile`), `wire.ts`, `pyjson.ts`.
- Read the original: `js/ui.js:576-620` (the `workspace`/`workspaces` vocabulary and what each word sends),
  `bench.py:285-364` (`do_ws`, `do_wss`), `bench.py:395-540` (`Runner`), `server.py:119-400` (`run`, `state_now`,
  `dispatch`, `undo`, `restore`, `set_state`, `save_state`, `after_change`, `refresh_tiles`), `server.py:595-657`
  (`bench_docs`, `blame`, `mutate`), `server.py:850-941` (the routes, including `POST ws/<name>/state`).
- Copied the state folder once: `cp -a .../ninq-state build/ninq-state` (784K) and `chmod -R u+w` on the copy.
- Wrote `scripts/06-cosplay-G-probe.py` and ran it against the copy; read the recorded answers.
- Wrote the design note (`design-doc/10-cosplay-G-design.md`, 778 words of body).

### Why
The probe is the only way to know the answer shapes: `do_ws` filters its answer through `'state' in out`, updates
the host's `ui_state`, and appends to `changed`, and several of those are easy to get wrong from reading alone.

### What worked
- The original runs in-process on a copy: `PATH=…/ccshim:$PATH …/venv/bin/python -I scripts/06-…-probe.py .
  build/ninq-state` printed every answer (exit 0).
- The probe showed the whole shape of a nested change, e.g. `workspace.dispatch({type:'tasks/move',id:1,to:'todo'})`
  answering `{changed:['tasks'], rerun:false, reason:[], history:{undo:1,redo:0}, seq:1}` with the eval answer's
  `changed: [['script','state']]`, and `ui.state().tasks[0].status` already the new one in the same snippet.
- `workspace.run()` answers `{problem: null, errors: {}}` **and** `evidence: {basis:'static', assumes:[]}` — the
  evidence is the last `Evidence` the host collected, from working the bench's tiles out (the run happens on the
  bench's own runner/host, not a fresh one).
- Other shapes: `workspace.tiles()` → `{title, problem, tiles:{id:{kind,title,error,status,preview}}, state}`;
  `workspace.tile('image')` → `{kind,title,value,evidence,error,status,hash,opts}`; `workspace.history(3)` → the
  raw list; `workspace.blame([...])` → `{}`; `workspace.refresh(['x'])` → `{refreshing, gen}` (`gen` survives the
  filter because the answer has no `state`); `workspace.addTile(...)` → `{op:'addTile', seq}` and it really edits
  the script (the `const` above the bench, the tile in the object, and a `layout/dock` dispatch as a history line);
  `workspaces.create('scratch', {preset:'i-files'})` → `{created, opened:true}` with `changed: [['create',
  'scratch']]`; a second create raises `There is already a workspace 'scratch'`.
- `POST /state` answers mutate's dispatch result under the run: `{…run, seq}`, with `mutate → {op, changed, rerun,
  reason, rev, history, gen, seq [, rebuilt, tiles]}`.
- The original's errors arrive in the eval answer as `error: "<message> Tiles: main\n  at eval:1"` (the hint
  appended), and `/state` raises `workspace.edit(): the text to replace is in the script 0 times, not once`,
  `The new script does not parse: Unexpected token (1:6)`, `Change the title in the script: ui.bench(title, …)`,
  `No workspace operation 'nope'`.

### What didn't work
- First probe run: `ModuleNotFoundError: No module named 'ninqlib'` — I passed the repo as `.` and then
  `os.chdir(ORIGINAL)`, so the relative `sys.path` entry no longer resolved. Fixed by `Path(sys.argv[1]).resolve()`
  (the eval oracle's `01-record-eval-oracle.py` does the same with `Path(__file__).resolve().parents[2]`).
- Second run: `PermissionError: [Errno 13] Permission denied: '…/build/ninq-state/toy/64e1b5a58014'` from
  `toy.build(STATE)` — the `cp -a` copy kept the shared folder's read-only mode. Fixed with `chmod -R u+w` on the
  copy (`build/` is ignored; `imports/` is untouched).
- Third run (my own mistake): the probe wrote a stub script over `workspaces/state.js` at the end, and the next run
  on the same copy answered `Untitled`/`No tile 'board'` — the run changes the copy, so the probe (and the
  recorder) must start from a fresh one. That is why the recorder copies per case.

### What I learned
- The door is synchronous (`host.ts: door` is a QuickJS callable), while the port's `run`, `dispatch`, `afterChange`,
  `runInfo` are async (they await `ready` and the golden fallback). The nested path therefore needs synchronous
  twins, the original's `nested=True` branches: no `bump()`, no `resume()`, `r.last = None` instead of running the
  bench, `enqueue(refresh)` instead of refreshing inline, and `info()` running the script on a **fresh** runner.
- `do_ws` appends `('script', name)` to `host.changed` for every state-changing op, then copies the answer's state
  into the host's `ui_state`/`params`/`ui_selection`, then keeps only `changed, rerun, reason, seq, history, op`.
- `do_ws('run')` is *not* nested (`app.run(name, force=True)`), so it reuses the bench's runner and host and clobbers
  the eval's own logs/evidence — which is why `evidence` comes back filled after it.
- Route `GET ws/<name>/state` already exists in the port (`app.state`), so `NOT_YET.state` is only the POST method.

### What was tricky to build
N/A (no code this turn). The design's hard part is the sync/async split; the note states the alternative and why
dispatch/afterChange/run cannot be "value or promise" in one body.

### What warrants a second pair of eyes
- The decision that a nested run uses a cached recording (`ReplayRunner`) when the bench is already replayed: it is
  not literally what the original does (`B.Runner(...)`), but it is what gives the original's answers here.
- `mutate` returning a value (nested) or a promise (route) — the original is sync; only `statePost` awaits.

### What should be done in the future
- `apply()` and producers' `emit` (the job queue), OPFS persistence of workspaces and history.

### Code review instructions
Read `design-doc/10-cosplay-G-design.md` next to `bench.py:310-364` and `server.py:609-657`; then the probe's output
(`scripts/06-cosplay-G-probe.py`, run it on a fresh copy of the state folder).

### Technical details
Probe command:

```
PATH=/home/manuel/code/wesen/2026-12-05--re-workbench-shared/ccshim:$PATH \
  /home/manuel/code/wesen/2026-12-05--re-workbench-shared/venv/bin/python -I \
  ttmp/…/scripts/06-cosplay-G-probe.py . build/ninq-state
```

The probe leaves `build/ninq-state` changed (state written back into the scripts); it is meant for a fresh copy.

## Step 2: The review, its two real claims, and the recorder

The reviewer's "must change" items both held up against the code and against the original, and the cut is right: the
state-change path can be synchronous once the recording is fetched up front, so the port needs one core per job with
the original's `nested` flag instead of my twins. I revised the design note and wrote the recorder.

### Prompt Context
**User prompt (verbatim):** "## Turn 2: revise, then implement … 1. **Revise.** Add a section "Revision after
review" to your design note (at most 300 words) … 2. **Implement** the revised design … 3. **Test** against answers
recorded from the original: commit the recorder and its recordings with the tests that read them. 4. **Validate**
before your last commit: `npx tsc -b` clean, the whole suite (`npx vitest run`) passing. 5. **Commit** …"
(the review itself is quoted in `design-doc/10-cosplay-G-design.md`, section "Revision after review")
**Assistant interpretation:** Check the review's must-change items against the original, accept or answer them in the
note, then build the port and its recorded-oracle tests.
**Inferred user intent:** The port must be faithful where the review says it is not, and the reviewer wants less
duplication: one synchronous core per job.
**Commit (code):** N/A at the time of writing (the note and the recorder are committed with Step 3's work)

### What I did
- Checked claim 1 in the port: `BenchHost.context()` starts with `this.js?.dispose()` (`host.ts:311-312`), and
  `Runner.execute` reuses `this.host` when it is not stale — so `Runner.run()` from inside a snippet disposes the
  runtime the snippet runs in. Claim 1 accepted.
- Checked claim 1's other half against the original with the probe (below): `workspace.run()` inside a snippet leaves
  the eval's host reset by that run.
- Checked claim 3 against the original: on a fresh App, `workspace.dispatch(...)` answers `seq: 1` and
  `workspace.addTile(...)` `{op: 'addTile', seq: 1}`, so `seq` is deterministic. Accepted.
- Rewrote the design note's plan around one synchronous core per job (`change`, `setState`, `refresh`, `mutate`,
  `afterChange`, `runNow`) plus async wrappers that await `ready` and the recording (`prepare`), and added the
  "Revision after review" section (273 words).
- Wrote `scripts/07-cosplay-G-record-ws-oracle.py` (45 cases) and recorded `scripts/07-cosplay-G-ws-oracle.json`
  (229592 bytes, 20 distinct scripts deduplicated by sha1).

### Why
The recordings are the specification: every case is one fresh copy of the state folder and one fresh `server.App`, so
the port's test can start from the same seeded presets and compare the answer *and* what it left behind.

### What worked
- `demos.build(state)`/`toy.swaps(state)` are content-hashed: on a copy of a prepared state folder they only hash the
  sources and find the built files, so 45 fresh state folders cost 44 s in all (compiling never happens).
- The recorder reproduces the reviewer's case exactly: on `files`,
  `log('before'); workspace.select('x', 1); const r = workspace.run(); log('after'); return r` →
  `{value: {problem: null, errors: {}}, logs: ['after'], changed: [], evidence: {basis: 'static', assumes: []}}`.
- It also pins the subtler things: `workspace.state()` on a bench that has not run has only
  `["layout","nav","params","selection"]` (no slices, because `runinfo` is empty); `workspace.refresh(['image'])` on
  such a bench answers `{refreshing: [], gen: 0}`; `workspace.tiles()` on `first-bench` (never run) gives the
  original's 15-row `fns` table; on `gauge` a dispatch whose effect changes a slice answers `rerun: false` because
  the bench's own runner has no `last` yet.
- Errors inside a snippet are *answers*, not raises: `{error: "… hint …\n  at eval:1", logs, changed}`; only the
  `/state` route raises (4 of the 45 cases).

### What didn't work
- `python -I 07-…-record-ws-oracle.py . build/ninq-state ttmp/…/scripts/07-cosplay-G-ws-oracle.json` →
  `FileNotFoundError: [Errno 2] No such file or directory: 'ttmp/2026/12/05/REWB-001--*/scripts/07-cosplay-G-ws-oracle.json'`
  (twice: the shell left the glob unexpanded because the output file did not exist yet, then `os.chdir(ORIGINAL)`
  made the relative path resolve elsewhere). Fixed by passing the ticket path directly and by
  `Path(sys.argv[3]).resolve()` before the `chdir`.
- First draft of the recorder built demos in a temporary folder it then deleted, so `swaps` pointed at files under a
  removed path; fixed by building in each case's own copy (content-hashed, so cheap).

### What I learned
- The route `POST /state` answers `{**app.run(name), 'seq': app.seq}`: `mutate`'s dispatch result is *not* part of
  the answer, but its `rev`/`gen`/`history` effects are — recorded for the port to match.
- A `/state` case preceded by `app.run('firmware')` answers `gen: 2` (the run bumped once, the dispatch once), so the
  test must run the same setup to compare `gen`.
- `workspace.tiles()`/`tile()` on a fresh App run the bench on a runner of its own, which is why a recorded bench
  still answers with its real tiles; that is the framework change the reviewer asked for.

### What was tricky to build
Nothing structural yet. The recorder's per-case copy had to reproduce the original's environment including the
`read` allowlist (my first probe kept the pristine folder in `config['read']` and every fixture read was refused:
`Reading /tmp/…/state/ui/fixtures/formats/logo.png is not allowed. Use --allow-read …`).

### What warrants a second pair of eyes
- `run_shape`/`mutate_shape` in the recorder select the non-wall-clock fields of a run by hand; the test must mirror
  the same selection (it is written as one function there, next to the comparison).
- Using a cached recording for a nested run is not literally what the original does; it is what gives its answers.

### What should be done in the future
- `apply()` and producers; OPFS persistence.

### Code review instructions
Run the recorder on a fresh copy of the shared state folder and diff the JSON with the committed one (it must be
identical apart from nothing: no timestamps are recorded). Then read `web/src/test/ws.test.ts`.

### Technical details
```
T=ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench
rm -rf build/ninq-state && cp -a <shared>/ninq-state build/ninq-state && chmod -R u+w build/ninq-state
PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I $T/scripts/07-cosplay-G-record-ws-oracle.py . \
  build/ninq-state $T/scripts/07-cosplay-G-ws-oracle.json
# → 45 cases; 4 raised; 229592 bytes
```

## Step 3: The port — workspace.*, workspaces.*, App.mutate, POST ws/<name>/state

I built the revised design: `runNow`/`runNow`-family functions are synchronous once `prepare()` has fetched the
recording, so one core per job with the original's `nested` flag serves both the request and the snippet.

### Prompt Context
**User prompt (verbatim):** see Step 2
**Assistant interpretation:** Implement `do_ws`, `do_wss`, `App.mutate` and the `/state` route on top of the existing
`App.eval`, with the review's corrections.
**Inferred user intent:** A snippet may change its bench in the browser build exactly as against the Python server.
**Commit (code):** N/A at the time of writing (committed at the end of the turn)

### What I did
- `web/src/worker/host.ts`: `BenchHost.reset()` (extracted from `Runner.reset`) and `BenchHost.adopt(other)`, which
  copies another host's bookkeeping; `runner.ts: reset()` now just calls `this.host!.reset()`.
- `web/src/worker/wire.ts`: `preview()` (server.py's), on `pyjson.dumps(…, { ensureAscii: false })`.
- `web/src/worker/app.ts`:
  - `prepare(name)` = `await ready`, `workspaces.read(name)`, `await golden(name)` (cached); every async route starts
    with it, and `App.eval` too, so a run never has to wait once the work has begun.
  - `pick`/`runScript`/`runNow`/`freshRun`: `runScript` runs and then falls back to the cached recording when the live
    run missed engine ops (the old `choose`/`fallback`, now synchronous), runs the shared slices' second run, queues
    pending tiles and records `runinfo`; `runNow` is `server.py: run` on the bench's runner; `freshRun` is a run on a
    runner of its own.
  - `change` (server.py: dispatch) with the `nested` flag: no `bump()`, no `resume()`, effects on a host of their own,
    `afterChange` nested.
  - `afterChange` with the `nested` flag: nested leaves the run to the page (`r.last = null`) and queues a refresh
    (`gen: r.gen`, not bumped); the non-nested path runs the bench and refreshes inline, as before.
  - `undoCore`/`restoreCore`/`setStateCore`, `refreshCore`, `mutateCore`; the async wrappers `undo`, `restore`,
    `refresh`, `mutate`, `dispatch` are `prepare()` + core + `wire()`.
  - `ws`/`wss` (do_ws/do_wss), `runHere` (workspace.run() on a fresh runner with the bench's generation, then
    `adopt`/`reset`), `lastOrRun`, `tileSummaries`, `tileValue`, `statePost`, `createCore`, `blame(name, paths?)`.
- `web/src/worker/router.ts`: `POST ws/<name>/state` → `app.statePost`; `NOT_YET.state` and its fallback branch gone.

### Why
The reviewer's cut removes the twins I had planned and keeps server.py's own shape: one body, one flag. The one place
the port cannot follow the original literally is `workspace.run()`, which runs on the eval's host there; here the run
goes to a runner of its own and the eval's host adopts what that run collected.

### What worked
- `npx tsc -b` after the first fix, and the whole existing suite stayed green (173 tests).
- The recorded `files` case (`log('before'); select; run(); log('after')`) reproduces `logs: ['after']`,
  `changed: []`, `evidence: {basis: 'static', assumes: []}` exactly.

### What didn't work
- `npx tsc -b` → `src/worker/app.ts(254,48): error TS2554: Expected 1-2 arguments, but got 4.` — `ReplayRunner.run`
  takes `(source, memory)` only. Fixed by calling `rr.run(source, this.overlay(name))`.
- First run of my own test: `Tests 28 failed | 24 passed`. Three causes, in the order the diffs showed them:
  (a) the eval answers carried `ms` (`+ "ms": 450`) — the recorder drops it, the test did not; (b) `workspace.blame()`
  carries a `time` inside its value, so a `time` drop at the top of the history was not enough — the test now reduces
  the port's answers the same way the recorder reduces its own; (c) tile `hash`es differ where a value names the state
  folder (`"e937720f71193417"` vs `"401c88e50fe93f46"`), which the conformance suite already knows — tile hashes are
  not part of the comparison.
- `There is no workspace 'gauge'`: the recorder did not record its `setup`, so the test never created the workspace.
  Fixed by recording `setup` (and re-recording, 44 s).
- `Error: The script does not parse: SyntaxError: Unexpected token (1:6)` thrown out of the test for
  `workspace.write('const = 1', { force: true })`: the original's own `state_now` fails after that write, and the
  recorder had stored `after.error`. The test now answers the same message instead of throwing.

### What I learned
- The `nested` flag is enough: `afterChange` needs no twin once `runNow` is synchronous, which needs the recording
  fetched before the work — one extra fetch per workspace, cached.
- `do_ws('run')` has to bump the bench runner's generation (the original's `app.run` does) even though the run happens
  on another runner, or a later `workspace.refresh()` answers a lower `gen`.
- The original's `history(0)` means 30 (`int(r.get('limit') or 30)`), and a script change is not undoable
  (`Nothing to undo` after `workspace.write`), both recorded.

### What was tricky to build
Joining the two hosts: `adopt` copies what the original's `reset` + `execute` leave on the eval's host (logs,
evidence, changed, reads, slices, params, ui_state) while the eval's own QuickJS context stays; for a replayed bench
there is no host to adopt, so `runHere` resets and takes the state from the run.

### What warrants a second pair of eyes
- `adopt` copies references to the other host's arrays and maps; the other runner is disposed right after, so nothing
  else can mutate them — but it is a hand-written list of fields, and a field added to `BenchHost` later would be
  forgotten there.
- `prepare()` now fetches a workspace's recording on every route that touches it (cached per App). In the app that is
  one dynamic import per workspace, on first use.

### What should be done in the future
- The same treatment for `apply()` (it needs the engine) and producers' `emit`.

### Code review instructions
`git diff web/src/worker/app.ts` next to `server.py:247-380` (run, dispatch, undo, restore, set_state, after_change)
and `bench.py:310-364` (do_ws, do_wss). Then `web/src/test/ws.test.ts` next to the recordings it reads.

### Technical details
`BenchHost.reset()` is `Runner.reset`'s list verbatim; `adopt` adds `uiState`, `params`, `uiSelection` because the
original's `execute` sets those from the state the run used.

## Step 4: The recorded cases, and the whole suite

`web/src/test/ws.test.ts` replays every recorded case on a fresh `testApp()` and compares the answer or the raised
message, then what the call left behind: the script, the state, the history and the list of workspaces.

### Prompt Context
**User prompt (verbatim):** see Step 2
**Assistant interpretation:** Test against the recordings, keep `tsc -b` clean and the whole suite green.
**Inferred user intent:** Confidence that the port answers and leaves behind what the original does.
**Commit (code):** N/A at the time of writing

### What I did
- 56 recorded cases (`scripts/07-cosplay-G-ws-oracle.json`, 270253 bytes, 20 distinct scripts deduplicated by sha1):
  the reading words, every state-changing word (dispatch, undo, redo, restore, refresh, addTile/removeTile, write,
  edit, select/setParam in one snippet), every refusal, `workspaces.list/presets/create/open`, `run()` in the middle of
  a snippet, a bench that was never run (`first-bench`), an effect that changes a slice, a builder tile after a change,
  and ten `POST /state` bodies (five of which change state, four of which raise).
- The test compares `App.mutate`'s answer and the run it is followed by (the route's two halves), the eval answer, and
  the leftovers; plus the route itself: `POST ws/state/state` answers what mutate+run answer, `GET` stays the state
  route, another method is `No API PUT …`, `apply` is still a later phase, and an eval's `workspace.run()` clears what
  the snippet had collected while the bench's own last run is left alone.
- `npx tsc -b` → clean; `npx vitest run src/test/ws.test.ts` → 63 passed; `npx vitest run` → 7 files, 225 passed.

### Why
The recordings are the only honest expectation: `ms`, `time` and (for tiles that name the state folder) `hash` are the
only fields left out, and `seq` is compared because a fresh App counts events the same way on both sides.

### What worked
- Every case passes, including the two that pin the reviewer's points: the `files` run-in-the-middle case (logs,
  changed, evidence) and `first-bench`'s 15-row `fns` table on a bench that never ran.
- `workspace.state()` on a bench that has not run has only `layout, nav, params, selection`; the port says the same.
- `history(0)` (means 30), `Nothing to undo` after a script change, `No slice 'nope' for nope/x` — all recorded and
  matched.

### What didn't work
One full-suite run reported `Test Files 1 failed | 5 passed`, `Tests 1 failed | 172 passed` (42 s) while I was
measuring durations; three later full runs were fully green (30 s, 21 s, 32 s) and I could not reproduce it. The
`ws.test.ts` file was green on its own every time. Recorded here rather than hidden: if it recurs, the failing file
and its message are worth a look before the acceptance run.

### What I learned
- `reduced()` must be applied to the port's answers as well as the recordings' (the recorder already reduced its own),
  because answers carry wall clock inside values (`workspace.blame()` items have `time`).
- Tile hashes are not comparable across the two implementations when a tile's value names the state folder; the
  conformance suite re-hashes those. My comparison leaves hashes out for that reason.

### What was tricky to build
Nothing new; the comparison's shape was the fiddly part (see the failures above).

### What warrants a second pair of eyes
- The four `/state` cases that raise are compared by message only (`rejects`/error), which is what the brief fixes
  (`App.mutate … throws where it raises`); the class and status of the error are not compared.

### What should be done in the future
- Extend the recorder when `apply()` and producers land.

### Code review instructions
`npx vitest run src/test/ws.test.ts` (about 30 s). To re-record:
```
T=ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench
rm -rf build/ninq-state && cp -a <shared>/ninq-state build/ninq-state && chmod -R u+w build/ninq-state
PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I $T/scripts/07-cosplay-G-record-ws-oracle.py . \
  build/ninq-state $T/scripts/07-cosplay-G-ws-oracle.json     # → 56 cases; 4 raised
```

### Technical details
The test file is `web/src/test/ws.test.ts`; the recordings are read from the ticket's `scripts/` folder with
`new URL('../../../ttmp/…/07-cosplay-G-ws-oracle.json', import.meta.url)`, and `<state>` in them is mapped back to the
worker's `/ninq-state`.

## Step 5: Commits

Two commits carry this turn: the revised design with the recorder and its recordings, then the port with the tests
that read them.

### Evidence and commits
- `5175501` — `REWB-001 cosplay-G: revise the design after review, and record the original's workspace.* and /state
  answers` (design note + "Revision after review", Steps 2–4 of this diary, the probe, `07-cosplay-G-record-ws-oracle.py`
  and `07-cosplay-G-ws-oracle.json`).
- `8154f3f` — `REWB-001 cosplay-G: workspace.*/workspaces.* in eval(), App.mutate and POST ws/<name>/state` (app.ts,
  host.ts, router.ts, runner.ts, wire.ts, `web/src/test/ws.test.ts`).
- Branch `cosplay-r2/g`, not pushed. `git status` clean; `build/ninq-state` is ignored.
- Validation before the last commit: `npx tsc -b` clean; `npx vitest run` → 7 files, 236 tests, green three times in a
  row; the recorder re-run on the same pristine folder produces a byte-identical JSON.

## Step 6: The hidden suite's result

The hidden acceptance suite ran against `e655f38`: 36 of 36 passed (30 eval snippets with their answer and what they
left behind, 6 `App.mutate` bodies), and the coordinator re-ran the gates (`npx tsc -b` clean, 236 tests). I wrote the
design note's "Report" section with what carried the cases, what my own tests missed, what is still fragile, and what
the review changed; no code changed this turn, as the brief asks.

### Evidence and commits
- The suite's cases map to my recordings almost one for one: `name`, `script`, `state`, `layout`, `docs`,
  `tiles`/`tile` (`No tile`), a dispatch with `why`, `undo`/`redo`/`restore`, `select` + `setParam`, `run()` (also
  mid-snippet), `edit`/`write` failures, and the `/state` bodies including the three that raise. The ones my recordings
  did not have — a plain value and `log()`, `redo()` with nothing to redo, `tiles()` on `scan` or right after
  `addTile`/`removeTile`, `setParam` then `state().params`, `write` then `run()` in one snippet, non-nested
  `mutate({op:'addTile'})` — passed on the same code paths (`lastOrRun`, `change`/`afterChange`, `mutateCore`), which is
  what the recorded cases were there to pin.
- Known gaps, with lines, are in the design note's Report: the hand-written `adopt` field list (`host.ts:93`),
  `runHere` not leaving the run as the bench's `last` (`app.ts:589`), nested effects without a recording fallback
  (`app.ts:365`), a fallback that needs a cached recording (`app.ts:244`), path-dependent tile hashes
  (`runner.ts:379`), the `runProducer` stub (`app.ts:531`), `preview` cutting UTF-16 units (`wire.ts:64`), a `/state`
  body without `source` writing `''` (`app.ts:657`), and nothing persisted (`workspaces.ts:57`).
- The review item that mattered was the first (a run on the bench's own runner would dispose the QuickJS context the
  snippet executes in: a crash, not a wrong answer). The most expensive part was making recordings comparable —
  per-case environment and separating `ms`, history `time` and tile `hash` from the answers.

### Noteworthy decisions or failures
None new this turn: no code, tests or recordings changed. The one flaky full-suite run recorded in Step 4 did not
recur in the coordinator's run or in my three later runs.

### Remaining requirements and next action
`apply()` (needs the engine) and producers' `emit` (`runProducer` is a stub) are the next pieces of this area; both are
listed in `tasks.md` under P1b.
