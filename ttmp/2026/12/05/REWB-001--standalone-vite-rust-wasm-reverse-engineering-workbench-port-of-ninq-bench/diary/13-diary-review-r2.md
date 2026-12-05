---
Title: 'Diary: review-r2'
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
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T16:46:27.532237323-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: review-r2

## Step 1: Orientation — the protocol, the briefs and the eight designs

I am the engineering reviewer of eight design notes for cosplay round 2: four answer task S (sections, bytes and rows
computed in the worker), four answer task W (`workspace.*` in eval() and `POST /state`). Each author gets my review
of their own design and implements it, so each "must change" item must be backed by evidence in the clean checkout
(e678a11) or a probe's output. I read the protocol, the rubric (for context only; I do not score), both briefs and all
eight designs, and created this diary.

### Prompt Context
**User prompt (verbatim):** "You are the engineering reviewer of eight design notes written by coding agents for the re-workbench (REWB) repository. Each author will receive your review of their own design and then implement it, so your reviews decide what gets built. Your role slug is `review-r2`.

## Where things are
- Your git worktree, a clean checkout of the commit the designs were written against (e678a11), on branch `review-r2`: `/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees/review-r2`. Read its `AGENTS.md` first; its rules apply to you, including the mandatory diary.
- The review folder: `/home/manuel/code/wesen/2026-12-05--re-workbench-judge-r2/`.
  - `review-protocol.md` is how you review. Follow it exactly.
  - `pack/brief-S.md` and `pack/brief-W.md` are the briefs the authors received, for task S and task W.
  - `pack/S-design-1.md` … `S-design-4.md` answer task S; `pack/W-design-1.md` … `W-design-4.md` answer task W.
- The Python original is the specification: `imports/epson-driver-2026-12-05/` in your worktree; the worker port is `web/src/worker/`; the Rust crate is `rust/rewb-wasm`. You may run the original to settle a claim:
  - Copy the state folder once: `cp -a /home/manuel/code/wesen/2026-12-05--re-workbench-shared/ninq-state <worktree>/build/ninq-state`, then `chmod -R u+w` the copy.
  - Run Python as `PATH=/home/manuel/code/wesen/2026-12-05--re-workbench-shared/ccshim:$PATH /home/manuel/code/wesen/2026-12-05--re-workbench-shared/venv/bin/python -I <script>`, never installing anything.
  - `ttmp/2026/12/05/REWB-001--*/scripts/04-cosplay-r1/01-record-eval-oracle.py` shows how to run `server.App` in-process.
  - You may also write small probes against the worker (`cd web && pnpm install --frozen-lockfile --offline`, then `npx vitest run <file>`).
  - Put any script or probe you write in the ticket's `scripts/` directory as `NN-review-r2-<name>` (next free number), and commit it.

## What to do
1. Read the protocol, both briefs and all eight designs.
2. Write one review per design, `/home/manuel/code/wesen/2026-12-05--re-workbench-judge-r2/reviews/<pack name>.md`, for example `reviews/S-design-1.md`.
   - \"Must change\" items matter most. Each one needs evidence you checked: `path:line` in the original or the worker, or a probe's output.
   - Where you are not sure, say \"unverified\" rather than state it.
   - A review must stand alone. The author never sees the other designs: never mention or compare with them, and never name another design's ideas as such.
3. Keep your diary as AGENTS.md says, as you go: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/diary/13-diary-review-r2.md`. Create it with `docmgr doc add --ticket REWB-001 --doc-type diary --title \"Diary: review-r2\"`, then rename it to that name. Commit it, and any probes, on branch `review-r2` with messages starting `REWB-001 review-r2:`. Do not push, and never `git stash`.

## Boundaries
- Outside your worktree, read only the review folder and the shared folder named above.
- Do not read other git branches, other worktrees, the main checkout of the repository (`/home/manuel/code/wesen/2026-12-05--re-workbench`), or `/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay`.
- Do not try to work out who wrote which design.
- Do not change anything under `web/src/worker`, `rust/` or `imports/`. Probes go in the ticket's `scripts/`; a probe run in `web/src/test/` must be removed again before you commit.

## Your final message
- One line per review: its most important \"must change\" item.
- Any claim you made that you could not verify.
- Your commit hash."

**Assistant interpretation:** Review each of the eight design notes under the review protocol (at most 350 words, four
parts: Must change / Cut / Framework changes / Keep, each item quoting the design), verifying every claim in the clean
checkout or by probe, and keep this diary.

**Inferred user intent:** Reviews that steer each author's implementation toward the original's behaviour, with
evidence an author can check, and no cross-design leakage.

**Commit (code):** N/A

### What I did
- Read `review-protocol.md`, `judge-rubric.md`, `pack/brief-S.md`, `pack/brief-W.md` and the eight designs.
- `docmgr doc add --ticket REWB-001 --doc-type diary --title "Diary: review-r2"` created
  `diary/03-diary-review-r2.md`; renamed it to `13-diary-review-r2.md` as instructed.

### Why
The protocol fixes the format; verifying needs a map of the original (`binqlib/engine.py`, `ninqlib/ops_ui.py`,
`binqlib/elf.py`, `ninqlib/bench.py`, `ninqlib/server.py`) and the worker (`engine.ts`, `host.ts`, `app.ts`,
`runner.ts`, `pyjson.ts`, `rewb.ts`).

### What worked
N/A (reading only).

### What didn't work
docmgr named the file `03-diary-review-r2.md` (next free number in its own count), not `13-…`; renamed by hand.

### What I learned
The protocol is short: 350 words per review, quotes from the design for every item, evidence `path:line` for
must-change items, "unverified" otherwise, no comparison between designs.

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
Designs: S-design-1..4 (task S), W-design-1..4 (task W) in `/home/manuel/code/wesen/2026-12-05--re-workbench-judge-r2/pack/`.

## Step 2: Task S — reading the original and probing its answers for sections, bytes and rows

I read the parts of the original a sections script reaches (`binqlib/engine.py` run/value/apply/json/uses, the rows and
value ops, `prop`; `ninqlib/ops_ui.py` bin.sections/bin.bytes/entropy/kind_of; `binqlib/elf.py` and `macho.py`
Binary.read; `ninqlib/bench.py` Runner.evaluate and the tile hash) and the worker's counterparts (`engine.ts`,
`host.ts`, `runner.ts`, `pyjson.ts`, `rewb.ts`, `vfs.ts`, `app.ts` choose/fallback). Then I ran the original on ten
small workspaces (one per demo in the preset's shape, plus error cases) and probed vitest's equality rules, to check
the designs' claims about floats, hashes, error texts and address forms.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Verify the S designs' claims about the original and the worker before writing must-change items.
**Inferred user intent:** Reviews whose must-change items rest on evidence.
**Commit (code):** N/A (probes committed in Step 5)

### What I did
- `scripts/06-review-r2-probes/01-sections-oracle.py` (runs `server.App` in-process, wraps `engine.OPS` to list the
  ops each plan reaches) → `01-sections-oracle.json`. Command:
  `PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 01-sections-oracle.py $PWD $PWD/build/ninq-state2 <out>`.
- `02-equality.test.ts` (run as `web/src/test/zz-review-r2-probe.test.ts`, then removed): vitest equality on -0 and on a
  `Number` subclass; `wire()` and `pyjson.dumps` on such values.
- Offline build probe of the `object` crate in the scratchpad (a throwaway crate, not committed).

### Why
Several designs rest on claims I could settle only by running the original: which ops the plans need, whether a
float marker is needed, which reads fail.

### What worked
- Plan ops for the preset shape are exactly `bin.open, bin.sections, bin.bytes, rows.where, rows.first, rows.map,
  value.prop, value.eq, value.gt`.
- Entropies the original writes as floats with an integral value: `.bss` 0.0 (every demo), `-0.0` (libtlv `.eh_frame`,
  `.got`; also a `.bss` bytes read), `3.0` (`.eh_frame_hdr` of proto, proto-stripped, shapes). Re-hashing the recorded
  tiles with those written as JS writes them changes 15 of 33 hashes; all 15 tiles name `<state>` in `paths`, so
  `live.test.ts`'s re-hash rule (lines 62-64) would hide the difference.
- `golden/ws/sections.json` entropy tile: `747af4aa4c2bf885` as recorded, `5f555e1a705ba116` with integral floats as ints
  (one design's claim, confirmed).
- `b.bytes('0x1', 16)` succeeds (`454c4602…`, the ELF header: the first LOAD segment starts at 0); `b.bytes('0x2000',
  0x1000)` and libtlv's preset-shaped hex tile fail `Address 0x2000 is outside …` (range must sit in one segment).
- `b.bytes(4096, 16)` and `b.bytes('1000', 16)` both read 0x1000; `b.bytes('zz', 4)` →
  `ValueError: invalid literal for int() with base 16: 'zz'`; a tile of `bin(path)` → `A ElfFile has no printed form`;
  `bin('demo:nope')` → `No demo file is called 'nope'`.
- A `.run()` of a missing column puts the hint in `problem`: `There is no 'nam' here Did you mean name?`; tile errors
  carry the message only (`str(BinqError)`).
- vitest: `toEqual(-0, 0)` NOT equal; `toEqual(PyFloat(3), 3)` NOT equal; `wire({a: {b: PyFloat(3)}})` →
  `{"a":{"b":{}}}`; `dumps([3, -0, 0, 3.5])` → `[3, 0, 0, 3.5]`.
- `object` 0.36.7 builds offline for wasm32 with `default-features = false, features = ["read_core", "elf"]`; with
  default features: `error: no matching package named 'ruzstd' found`.

### What didn't work
- First probe run wrote nothing: the output path was relative and the script `chdir`s into the original. Reran with
  an absolute path; `git status` showed nothing under `imports/`.
- The ccshim compilers give the toy driver a different build key (`64e1b5a58014`) than the shared state's
  (`aa735d6cbed0`); irrelevant for the demos (rebuilt demos are byte-identical to `golden/bundle/state/demos`).

### What I learned
The tile hash, not the value, is where most S designs are at risk: JS cannot tell `3.0` from `3`, and the existing
test helper re-hashes exactly these tiles.

### What was tricky to build
Choosing a recommendation for the float marker that survives both the hash and value comparison: mark for `dumps`,
then put plain numbers (keeping -0) in the tile value.

### What warrants a second pair of eyes
Whether the hidden suite compares values after a JSON round trip (which turns -0 into 0) is unknown; I recommend
keeping Python's -0.0 as -0, the original's actual value.

### What should be done in the future
N/A

### Code review instructions
Rerun `01-sections-oracle.py` as above and compare its JSON; run `02-equality.test.ts` copied into `web/src/test/`.

### Technical details
Recorded hashes (demo:dwx): ribbon `65b86c4e540aade0`, entropy bars `219752dc05902e33`, hex `142bc40b3af4675b`.

## Step 3: Task W — the original's workspace.*, mutate and /state, and a worker probe of nested runs

I read `BenchHost.do_ws/do_wss`, `App.run/info/dispatch/undo/restore/set_state/after_change/refresh_tiles/
tile_summaries/tile_value/bench_docs/blame/mutate`, `preview`, the route, `History`, and the worker's `app.ts`,
`history.ts`, `router.ts`, `runner.ts`, `qjs.ts`, `workspaces.ts`. Then I recorded the original's answers for 28 cases
(each on a fresh copy of the shared state) and probed, in the worker, what a nested run does inside an eval.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Verify the W designs' claims and find where they would diverge from the original.
**Inferred user intent:** Evidence-backed must-change items for the W authors.
**Commit (code):** N/A (probes committed in Step 5)

### What I did
- `03-ws-oracle.py` → `03-ws-oracle.json` (base copy made writable once, toy built once, `cp -a` per case). Command:
  `PATH=<shared>/ccshim:$PATH <shared>/venv/bin/python -I 03-ws-oracle.py $PWD <shared>/ninq-state $PWD/build/ws-scratch <out>`.
- `04-nested-run.test.ts` (run as `web/src/test/zz-review-r2-probe.test.ts`, removed afterwards).

### Why
The W designs differ mostly in how `run`, `tiles`, `tile` and `docs` run a bench from inside an eval, and in the
sync/async contract of `App.mutate`.

### What worked
- Original, `files`: `log('before'); workspace.select('x', 1); const r = workspace.run(); log('after'); return r` →
  `logs: ['after'], changed: [], evidence: {basis: 'static', assumes: []}`: `app.run` resets the eval's own host.
- Nested dispatch answer: `{changed, rerun, reason, history, seq}`; history line `by: 'agent'`; `workspace.state()` and
  `ui.state()` both see the new state; `refresh` on a fresh App → `{refreshing: [], gen: 0}`; `addTile` with dock →
  `{op: 'addTile', seq: 1}` then a `layout/dock` history line; `mutate` select (non-nested) → keys
  `changed, gen, history, op, reason, rerun, rev, seq, state`; `title` → `Change the title in the script: ui.bench(title, …)`;
  unknown → `No workspace operation 'nope'`; eval errors carry the hint and `at eval:1`.
- `first-bench` `workspace.tiles()` in the original computes the tiles (fns table, 15 items).
- Worker probe: re-running the bench on the eval's own runner inside the door → QuickJS
  `Aborted(Assertion failed: list_empty(&rt->gc_obj_list) … JS_FreeRuntime)` then
  `QuickJSUseAfterFree: Lifetime not alive`; on a fresh `Runner` it works (`logs: ['before','after'], changed: []`);
  an async `ws` handler answers `value: {}`.
- The shared state's 40 workspaces equal the presets byte for byte; no `.history`, no `.project.json`.

### What didn't work
- First run: `PermissionError` copying the read-only shared folder (fixed with `cp -a` + `chmod -R u+w` on a base copy).
- Two cases (`write-force`, `wss-create`) failed in the first run with `The code does not parse` because my probe
  quoted the source badly; fixed (JSON string literal) and reran those two only.

### What I learned
`workspace.run()` is the subtle op: the original shares the eval's host with the run, so the eval's logs, changed list
and evidence after it are the run's; a port cannot re-run on that runner (its QuickJS context is executing).

### What was tricky to build
Running cases on isolated state copies without re-building the toy driver for each.

### What warrants a second pair of eyes
Whether the hidden suite drives `App.mutate` with `await … .rejects` or with a synchronous `toThrow` is unverified; I
recommend async, as every public App method is.

### What should be done in the future
N/A

### Code review instructions
Rerun `03-ws-oracle.py` as above; copy `04-nested-run.test.ts` into `web/src/test/` and run it with `--silent=false`.

### Technical details
History `time` and `workspaces.list()`'s `modified` are wall clock; `seq` and `gen` are deterministic on a fresh App.

## Step 4: The eight reviews

I wrote one review per design in `/home/manuel/code/wesen/2026-12-05--re-workbench-judge-r2/reviews/` (`S-design-1.md` …
`W-design-4.md`), each under 350 words (`wc -w`: 341-350), in the protocol's four parts, every item quoting the design,
every must-change item backed by a `path:line` or a probe from Steps 2-3. No review names or compares another design.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Turn the verified findings into reviews the authors can act on.
**Inferred user intent:** Each author builds the right thing in turn 2.
**Commit (code):** see Step 5.

### What I did
- Task S: the float-format hash problem (all four, in two forms: no marker at all, or a marker left inside tile values);
  the `json()` guard (`A ElfFile has no printed form`) where missing; `0x1` is inside the first LOAD segment (one
  design expected a failure); a bigint in rows; `size` clamped not refused; `live.test.ts`'s re-hash hiding the
  problem; `object` needing `default-features = false` offline; the ReplayRunner kept by `App.choose()` after a param
  change (framework note for all four).
- Task W: re-running the eval's own runner disposes the executing QuickJS context (two designs would do it, a third is
  ambiguous); `workspace.run()` must leave the original's logs/changed/evidence in the eval answer (all four); the
  public `App.mutate` contract (async) where the door's sync call would leak into it; nested `refresh` where missing;
  `seq` dropped from comparison in one design; replayed benches in nested runs.
- Re-read every quote against the pack files and fixed the ones that were paraphrases.

### Why
The protocol puts must-change first; I kept to items that would make the implementation answer differently from the
original, and moved preferences to Cut or Framework.

### What worked
All must-change items have evidence from Steps 2-3.

### What didn't work
Two `Write` calls failed with "File has been modified since read" after I had edited the same files with a Python
replace; rewrote them with a heredoc.

### What I learned
The W designs' hardest point is not the sync door (all four solve it) but `workspace.run()` and the readers that may
run the bench: the original shares one host between the eval and the run.

### What was tricky to build
Fitting evidence and quotes into 350 words; I dropped minor citation slips (line numbers off by a few) to keep room.

### What warrants a second pair of eyes
- Async `App.mutate` is my reading of the App's conventions and `eval.test.ts`; how a hidden suite calls it is unverified.
- Keeping -0 in tile values assumes values are compared without a JSON round trip; unverified.
- Whether any design's `runLive` (W) runs on the eval's runner is not stated in that design; I asked rather than asserted.

### What should be done in the future
N/A

### Code review instructions
Read each review next to its pack file; rerun the probes in `scripts/06-review-r2-probes/` (commands in Steps 2-3).

### Technical details
Probe files: `01-sections-oracle.py/.json`, `02-equality.test.ts`, `03-ws-oracle.py/.json`, `04-nested-run.test.ts`,
`05-object-offline.sh`.

## Step 5: Commit

Committed the diary (Steps 1-4) and the probes in `scripts/06-review-r2-probes/` on branch `review-r2`; nothing under
`web/src/worker`, `rust/` or `imports/` changed, and no probe was left in `web/src/test/`. Not pushed.

### Evidence and commits
- `3fab522` — "REWB-001 review-r2: diary and probes for the round-2 design reviews".
- `git status --short` before the commit listed only the diary and the probe folder.

### Noteworthy decisions or failures
The reviews are not in the repository: they live in the review folder, as the task asks.

### Remaining requirements and next action
Report to the caller: one line per review with its main must-change item, the unverified claims, and the commit hash.
