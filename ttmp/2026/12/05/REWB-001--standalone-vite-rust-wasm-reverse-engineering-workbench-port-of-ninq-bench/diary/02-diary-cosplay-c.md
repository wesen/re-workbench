---
Title: Diary: cosplay-C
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
    - Path: repo://web/src/worker/app.ts
      Note: App + ReplayRunner (the replay fallback that answers question 2)
    - Path: repo://web/src/worker/runner.ts
      Note: tile hash and refresh (questions 4 and 10)
    - Path: repo://web/src/worker/bundle.ts
      Note: bundle.pack, how runs' files reach the worker (question 3)
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T16:10:00.000000000-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: cosplay-C

## Step 1: Orientation, diary, and a working test setup

I am the subagent with role slug `cosplay-C`. The task is to answer ten questions about this
repository "as a new intern" (questions reproduced verbatim in Step 2) and to report what confused
me with a proposed guide sentence per confusion. No code, guide or other document changes.

### Prompt Context
**User prompt (verbatim):** "You are a new intern on REWB. Using the repository only (AGENTS.md, the ticket, the intern guide, the diary, the code), answer the ten questions below. For each: the answer in one to three sentences, and the evidence as `path:line` (a line that shows it). Then list what confused you or cost you time, each with the place in the guide (section) where a sentence would have helped, and the sentence you would add."
**Assistant interpretation:** Read the repository the way a newcomer would, answer the ten questions with file/line evidence, collect the friction points, write both into `various/cosplay-C-answers.md`, keep this diary, commit both, change nothing else.
**Inferred user intent:** Find out where the onboarding material leaves a new engineer guessing, with concrete places to fix — from someone who has to answer questions using only the repo.
**Commit (code):** see Step 4.

### What I did
- Read `AGENTS.md` (top and the diary format), then the ticket: `index.md`, `tasks.md`, the intern
  guide (`design-doc/01-…md`, all 1736 lines), and the head of `diary/01-investigation-diary.md`.
- Created this diary with `docmgr doc add --ticket REWB-001 --doc-type diary --title "Diary: cosplay-C"`
  (docmgr wrote `diary/02-diary-cosplay-c.md`, which is the required `NN-diary-<role>.md` pattern; no rename needed).
- `cd web && pnpm install --frozen-lockfile --offline` — succeeded (324 ms, all packages present).

### Why
The ten questions span the page, the worker, QuickJS, the file system and the golden recordings, so
the guide had to be read in full before any answer could be trusted; and the test-suite question
(question 8) needs an installed `web/`.

### What worked
- `pnpm install --frozen-lockfile --offline` and `npx tsc -b` (exit 0) both worked first try.
- The code is densely commented with the original's file/function names (`app.ts: server.py App`,
  `runner.ts: bench.py Runner`), so most answers could be read off a comment plus the line it
  describes.

### What didn't work
- Nothing failed in this step. (Two documentation mismatches cost time and are recorded in Step 3:
  the stale sentence in `index.md:37` that implementation "has not started", and `web/README.md:3`
  citing a "Section 23" the guide does not have.)

### What I learned
- The ticket's own status lines are behind the code: P0 and the first part of P1 are done
  (`tasks.md`, commits `52cef3a`, `09cd60a`), while `index.md:37` still says nothing started.
- `golden/` holds 40 recordings (`golden/ws/*.json`) and 40 presets exist
  (`imports/…/tools/ninqlib/presets/*.js`), matching D13.

### What was tricky to build
N/A — nothing was built.

### What warrants a second pair of eyes
Whether the answers file belongs in `various/` (I created the directory; `index.md` lists
`various/ - Working notes and research` as a ticket structure, so it does).

### What should be done in the future
Refresh `index.md`'s status line when P0/P1 land, and drop or fix `web/README.md`'s "Section 23".

### Code review instructions
Read `various/cosplay-C-answers.md` against the cited lines; every answer quotes one line that a
reviewer can open.

### Technical details
- Worktree: `/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees/cosplay-r1-c`, branch of its own.
- Tool versions: pnpm 10.13.1, node v24.18.0, vitest 5.1.2, typescript 7.0.2.

## Step 2: Answering the ten questions from the code

Each answer was verified by opening the line it cites. The nine live presets, the replay fallback,
`bundle.pack`, the tile hash, the QuickJS tools context, `selectLocal` and the `params/set` trace all
had a code line; two answers (the live preset list, and the reason `j-layout` is replayed) are stated
twice — as a constant and as a test assertion — which is what made them reliable.

### Prompt Context
**User prompt (verbatim):** "1. Which of the 40 presets does the worker compute live today, and why is `j-layout` not one of them?
2. When a bench needs an engine op that the browser does not have, what happens? Name the class that signals it and the method that switches the bench over.
3. How do the files that runs read (demo binaries, the toy driver, fixtures) reach the worker in the browser, and why not one URL per file?
4. Where is a tile's hash computed, which fields does it cover, and why can a recorded hash differ from the worker's for the same tile?
5. What runs a script's reducers in the worker, and why not plain JavaScript in the worker?
6. Which command records the golden files from a fresh clone, and which file of the import must it not modify?
7. What is the page's `selectLocal`, and why does the app not use RTK Query's usual optimistic-update pattern?
8. Run the test suite. How many tests pass? Give the command and the count.
9. Which decision makes the app frontend only (its number in the guide), and what is the only use of the Python original?
10. You change the `address` parameter of the `firmware` bench in the page. Trace what happens from the page's dispatch to the new tile on screen: name the functions in order (page, then worker, then page), and say whether the workspace script runs again, and why."
**Assistant interpretation:** Answer with the smallest set of file:line evidence that settles each question, then run the suite for question 8.
**Inferred user intent:** Ground truth about the port as it stands now, usable as a checklist against the guide.
**Commit (code):** see Step 4.

### What I did
- Grepped for the live-preset list, `replay`, `bundle.pack`, `hash`, `params/set`; read
  `web/src/worker/{app,runner,engine,host,tools,vfs,bundle,workspaces}.ts`,
  `web/src/app/{store,benchApi,bench,actions,client}.ts`, `web/src/legacy/bridge.ts`,
  `web/src/ui/TileBody.tsx`, `web/vite.config.ts`, `tools/golden/prepare.sh`,
  `presets/i-firmware.js`, `presets/j-layout.js`.
- Ran the suite: `cd web && npx vitest run` → **115 passed (115), 4 files, 9.70 s**; per file
  `wire.test.ts` 41, `bench.test.ts` 44, `live.test.ts` 23, `app.test.ts` 7.
- Wrote the answers and the friction list into `various/cosplay-C-answers.md`.

### Why
- I preferred a line that *shows* the fact (a test assertion, a constant, a fetch) over a line that
  merely argues it, because the guide's prose has already drifted in two places.
- For question 10 I used the existing test (`live.test.ts` "a live bench after a change") that does
  exactly this dispatch and asserts `rerun: 'tiles'` and `rebuilt: ['bytes']`, rather than deriving
  the answer from the guide.

### What worked
- `expect(app.replays.get('layout')).toEqual(['file:/bin/ls'])` (`web/src/test/live.test.ts:82`)
  answers "why is j-layout not live" more directly than any prose.
- The `firmware` dispatch test (`live.test.ts:93-105`) is the trace for question 10, and it passes —
  so the answer is evidence, not inference.

### What didn't work
- My first grep for "replay" in `web/src/worker/runner.ts` returned nothing; the fallback lives in
  `app.ts` (`ReplayRunner`, `fallback`), and the runner only *collects* the missing ops. Cost one
  extra round of search.

### What I learned
- The guide's P0 exit says "92 tests"; today `pnpm test` reports 115, because P1 added
  `live.test.ts` (23). The number in the guide is a floor, not a description.
- The replay decision is per *bench*, not per tile: one missing op replays the whole bench
  (`app.ts:230` `new ReplayRunner(...)`), and only if the script body still equals the recorded one
  (`app.ts:228`).

### What was tricky to build
Producing a trace with the right granularity for question 10: the page side has three steps
(legacy widget → `sendActions` → RTK Query mutation) that the guide compresses into "the page
already applied the actions".

### What warrants a second pair of eyes
- My claim that the recorded tile hash differs from the worker's for two documented reasons (state
  path placeholder, `ui.check()` `ms`). Both are in `live.test.ts:17-25`; nothing in the code
  excludes a third reason (for example `volatile` evidence).
- Whether `files` is the right preset to call "live" — it decodes `demo:proto` with the JavaScript
  ELF grammar, so it runs even though the Rust loader is not ported (guide P1 exit already says so).

### What should be done in the future
N/A — this is a read-only task.

### Code review instructions
`various/cosplay-C-answers.md`; open each cited line with `sed -n '<line>p' <path>`. The friction
list names the guide section and gives one sentence to add per item.

### Technical details
- Question 8 command and output, verbatim:
  `cd web && npx vitest run` → `Test Files  4 passed (4)` / `Tests  115 passed (115)`.
- `npx tsc -b` → exit 0, no output.

## Step 3: The answers file, and every citation checked against its line

I wrote `various/cosplay-C-answers.md` (ten answers, then the friction list) and then checked every
`path:line` citation mechanically: a script pulled each `path:line` out of the file and printed that
line, so nine off-by-a-few references (the `LIVE` constant, the hash comment, `selectLocal`'s
comment, `TileBody`'s `drawKey`, the `firmware` builder, `AGENTS.md`, and two guide lines in D10)
were corrected before committing. The prose was already written; none of the corrections changed an
answer, only the line numbers.

### Evidence and commits
- `cd web && npx vitest run` → `Test Files  4 passed (4)`, `Tests  115 passed (115)`, 9.70 s.
- `npx tsc -b` → exit 0. (Run for the record; this task changes no code.)
- Per-file test counts: `wire.test.ts` 41, `bench.test.ts` 44, `live.test.ts` 23, `app.test.ts` 7.
- Commit: see Step 4.

### Noteworthy decisions or failures
- Kept the answers as prose + one evidence line each (three where the fact is stated twice, e.g. the
  live list and the `j-layout` replay), because a reviewer has to be able to open the line.
- Friction items are ordered by how much time they cost, not by guide section, and each names the
  section plus the exact sentence to add.

### Remaining requirements and next action
Nothing: the answers and this diary are the deliverable; no code, guide or other document was
changed (`git status` shows only these two files).

## Step 4: Commit

The answers and this diary are in commit `a0abe1e` — "REWB-001 cosplay-C: ten questions answered
from the repo, with friction notes for the guide". Nothing else in the worktree changed.

### Evidence and commits
- `a0abe1e` — `REWB-001 cosplay-C: ten questions answered from the repo, with friction notes for the guide`
- `git status --short` after both commits: clean.

### Noteworthy decisions or failures
- No failures. Not pushed, no `git stash` used.

### Remaining requirements and next action
The friction list in `various/cosplay-C-answers.md` is for whoever owns the guide: each item names a
section and the sentence to add. Ten items, none of them blocking.
