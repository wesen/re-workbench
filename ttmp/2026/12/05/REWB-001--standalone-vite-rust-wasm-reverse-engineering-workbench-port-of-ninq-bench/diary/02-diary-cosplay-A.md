---
Title: 'Diary: cosplay-A'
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
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/various/cosplay-A-answers.md
      Note: The ten answers with evidence, and the documentation gaps found on the way
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/scripts/03-cosplay-A-check-citations
      Note: Prints the line every citation in the answers file points at
ExternalSources: []
Summary: A newcomer's attempt to answer ten questions about the REWB port using only this repository, with the evidence for each answer and the places where the intern guide leaves a newcomer guessing.
WhatFor: Evidence for revising the intern guide; a record of how long the orientation took and where.
WhenToUse: When a new agent or intern reports being lost, or when the guide is revised.
LastUpdated: 2026-12-05T16:05:00-05:00
---

# Diary: cosplay-A

I am the subagent with role slug `cosplay-A`. My job was to behave like a new intern: answer ten
questions about this repository using only what is in my worktree (AGENTS.md, the ticket, the
intern guide, the diary, the code), give the evidence for each answer, and then list what confused
me and the sentence in the guide that would have saved the time. I changed no code, no guide and no
other document; I added this diary, my answers under `various/`, and one small checking script.

## Step 1: Orientation and the ten answers

I read AGENTS.md, the ticket's `index.md`, `tasks.md` and `changelog.md`, the whole intern guide
(1735 lines), the main diary (653 lines), and then the code the questions point at:
`web/src/worker/{app,runner,engine,tools,sources,vfs,bundle,host,bench.worker,router}.ts`,
`web/src/app/{store,actions,pageSlice,benchApi,client,bench}.ts`, `web/src/legacy/{bridge.ts,coreWidgets.js}`,
`web/src/ui/TileBody.tsx`, `web/src/test/live.test.ts`, `web/vite.config.ts`,
`tools/golden/prepare.sh`, and the presets `i-firmware.js` and `j-layout.js` of the import.

### Prompt Context
**User prompt (verbatim):** "You are a new intern on REWB. Using the repository only (AGENTS.md, the
ticket, the intern guide, the diary, the code), answer the ten questions below. For each: the answer
in one to three sentences, and the evidence as `path:line` (a line that shows it). Then list what
confused you or cost you time, each with the place in the guide (section) where a sentence would have
helped, and the sentence you would add." (with the ten questions, and: "Write the answers into
`…/various/cosplay-A-answers.md`, keep your diary as AGENTS.md requires, and commit both. Do not
change code, the guide or other documents.")
**Assistant interpretation:** Use the repository as a newcomer would; answer with evidence, not
recollection; then report the documentation friction, each item tied to a guide section and a
concrete sentence.
**Inferred user intent:** An outside check that the guide actually lets a new agent find its way,
plus a concrete list of sentences to add — not a rewrite of the guide by the subagent.

### What I did
- Wrote `various/cosplay-A-answers.md`: ten answers (one to three sentences each) with the line that
  shows each claim, then eight "what confused me" items, each with the guide section and the sentence
  I would add.
- The answers, in one line each: nine presets run live and `j-layout` is replayed because it reads
  `/bin/ls`; a missing op throws `NotPorted` and `App.fallback` swaps in a `ReplayRunner`; the
  bundle arrives as one `bundle.pack` asset; the tile hash is in `Runner.evaluate` over
  `[kind, opts, value, error, context, evidence]` and recorded hashes differ after path rewriting;
  reducers run in the `Tools` QuickJS context (D11); `tools/golden/prepare.sh` records and must not
  rewrite the import's `uv.lock`; `selectLocal` is `rebase()`; 115 tests pass; D12 is the
  frontend-only decision and the Python original is only the golden recorder; a `params/set` on
  `firmware` rebuilds the `bytes` builder without running the script.
- Read `golden/ws/` names to match presets (`j-layout`) to workspace names (`layout`, and
  `/#layout`).

### Why
- The questions were chosen to touch every layer (page, worker, QuickJS, VFS, golden files,
  decisions), so answering them honestly is a test of the guide, not of me.
- A `path:line` an answer cannot show is an answer that came from memory; I wanted none of those.

### What worked
- The guide's Part I was enough for questions 5, 7 and 9 (D11, D10, D12 are explicit).
- `web/src/test/live.test.ts` answered question 1 exactly, including the reason for `layout`
  (`LIVE` in line 10; `app.replays.get('layout')` in line 82), and its "builds a builder tile again"
  test is the trace question 10 asks for.
- `grep -n` over `web/src/worker` found `NotPorted`, `ReplayRunner` and the bundle fetch quickly;
  the source comments in this repository are unusually explicit about which Python function a
  module ports.

### What didn't work
- Nothing about the repository blocked me. See Step 2 for the failures of my own checking script.

### What I learned
- The guide is strong on *why* (decisions, alternatives) and on Part I's end-to-end reading, and
  thinner on *where in the port* a thing lives: `NotPorted`, `ReplayRunner` and the `tools.ts`
  QuickJS context are absent from it, which is exactly what question 2 and 5 asked about.
- `j-layout` is the only preset whose replay is not about the engine at all (a machine file), and
  that distinction is only visible in `live.test.ts` and in the P1 status paragraph.

### What was tricky to build
- Keeping answers to three sentences: several answers wanted the whole call chain. I put the chain
  in the evidence line and in question 10, where it was asked for.

### What warrants a second pair of eyes
- Whether my eight proposed sentences belong where I put them, or in Section 2 ("the words you
  need") as a short glossary addition — two of them (workspace naming, replay) read like vocabulary.
- Answer 1 lists nine workspace names; the guide lists the ten presets and then subtracts
  `j-layout`. Both are right, but a reader may want the nine spelled out in the guide.

### What should be done in the future
- The main agent decides which of the eight sentences to add; I did not edit the guide.

### Code review instructions
- `various/cosplay-A-answers.md`, then run `python3 scripts/03-cosplay-A-check-citations` (it prints
  the line each citation points at and fails on any that does not resolve).

### Technical details
- Files read: `AGENTS.md`; `index.md`, `tasks.md`, `changelog.md`; the intern guide; `diary/01-investigation-diary.md`;
  the worker/app/test/config files listed above; `j-layout.js`, `i-firmware.js`;
  `imports/epson-driver-2026-12-05/tools/ninqlib/bench.py` (lines 621, 749 only, for the hash).

## Step 2: Checks — install, type-check, the whole suite, and a citation checker

I ran the documented commands before writing anything down, so the numbers in the answers are
measured rather than quoted from the diary.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Verify the two facts that are cheap to verify (question 8) and that
the tree I am reading is healthy.
**Inferred user intent:** Numbers that are true in this worktree today.

### What I did
- `cd web && pnpm install --frozen-lockfile --offline` → `Done in 379ms using pnpm v10.13.1`.
- `npx tsc -b` → nothing printed, exit 0.
- `npx vitest run` → `Test Files 4 passed (4)`, `Tests 115 passed (115)`, 8.10 s.
- `npx vitest run src/test/live.test.ts` → `Tests 23 passed (23)`, 9.36 s.
- Wrote `scripts/03-cosplay-A-check-citations` (Python, no dependencies): it extracts every
  `path:line`, `:line`, `guide:line` from the answers file and prints the line it points at,
  failing on any that does not resolve or points at a blank line.

### Why
- Question 8 asks for a command and a count; a count from the diary would be a guess about today.
- The answers are 70-odd citations; I do not trust myself to have typed all of the line numbers
  correctly, and neither should a reader.

### What worked
- 115 tests, 4 files; `npx tsc -b` clean; the checker ends with `71 cited lines` and exit 0, and
  every printed line is the one the answer refers to.

### What didn't work
- Checker v1: `ROOT = Path(__file__).resolve().parents[3]` pointed at `ttmp/2026/…`, so every
  citation reported `no such file web/src/test/live.test.ts`. The script lives at
  `ttmp/2026/12/05/<ticket>/scripts/<this>`, so the repository root is `parents[6]`.
- Checker v2: I resolved the bare `:line` continuation before sorting the matches, so a line with
  `app.ts:299 … :316` resolved `:316` against the path of the *previous* line
  (`web/src/worker/router.ts:316 is <past the end>`). Fixed by sorting all matches of a line by
  position and taking `last` as I walk them.
- `f=ttmp/2026/12/05/REWB-001--*/scripts/03-…; python3 - "$f"` passed the glob unexpanded
  (`FileNotFoundError: … 'ttmp/2026/12/05/REWB-001--*/scripts/03-cosplay-A-check-citations'`):
  a `*` in an assignment is not expanded by the shell. Used `f=$(ls …)` instead.
- One miscitation the checker caught in the document itself: I wrote the guide as an elided path
  (`…md:936`), which is not checkable. Changed the answers to `guide:NNN` and taught the checker
  that spelling.

### What I learned
- Python's `Path.parents` indexing is easy to get wrong in a `ttmp/y/m/d/<ticket>/scripts` layout;
  printing the resolved root once would have saved two runs.
- A checker for `path:line` citations is worth its 90 lines: it found three real mistakes in my own
  answers (a `:5` that should have been `:7`, `pageSlice.ts:36` → `:35`, `TileBody.tsx:20` → `:19`)
  and one that pointed past the end of `router.ts`.

### What was tricky to build
- Deciding what a citation is: the answers use `path:line`, `path:a,b`, `path:a-b`, `:line` (same
  path as just before it, also across a wrapped line) and `guide:line`. Carrying `last` across a
  line is what makes the long evidence paragraph of question 10 readable.

### What warrants a second pair of eyes
- The checker does not know what a *good* evidence line is; it only proves the line exists and is
  not blank. A citation that resolves to a line that does not support the sentence would pass.

### What should be done in the future
- If the guide gets a "how to check this document" section, the same checker could take a file name
  as an argument and be used on the guide too.

### Code review instructions
- Run it: `python3 ttmp/2026/12/05/REWB-001--…/scripts/03-cosplay-A-check-citations` (root is found
  from `__file__`, so it works from anywhere inside the worktree).

### Technical details
- Commands and output, verbatim where it matters:
  `Tests  115 passed (115)` / `Start at  15:50:56` / `Duration  8.10s (tests 93%, transform 6%, import 1%)`;
  `Test Files  1 passed (1)` / `Tests  23 passed (23)` for `src/test/live.test.ts`.
- The checker is Python 3.13 (system `python3`), standard library only.

## Step 3: Committing

I committed the answers, this diary and the checker together, since the answers' evidence and the
check that the evidence resolves belong to one another.

### Prompt Context
**User prompt (verbatim):** see Step 1 ("commit both", "Do not push", "Never use `git stash`").
**Assistant interpretation:** One commit on this worktree's branch, message starting `REWB-001
cosplay-A:`.
**Inferred user intent:** The finished work in the last commit, easy to find and review.
**Commit (code):** 3e6e06a — "REWB-001 cosplay-A: ten intern answers with the line that shows each, and what the guide made hard"

### What I did
- `git add` the ticket's `various/cosplay-A-answers.md`, `diary/02-diary-cosplay-A.md` and
  `scripts/03-cosplay-A-check-citations`; committed 3e6e06a (three new files, nothing else staged).
- Re-ran `python3 scripts/03-cosplay-A-check-citations` after the last edit to the answers file
  (the `pyjson.ts:1-3` → `:1-2` fix): still exit 0.

### Why
- A subagent commits its own diary together with its work (AGENTS.md).

### What worked
- Nothing else in the tree was modified: `git status` before the commit showed only the three new
  files plus `docmgr`'s own bookkeeping for the new diary document.

### What didn't work
- `docmgr doc add` names the file `02-diary-cosplay-a.md` (lowercase), not the role slug; I renamed
  it to `02-diary-cosplay-A.md` as AGENTS.md asks.

### What I learned
- `docmgr doc add` writes the file only; it did not touch `index.md`, so the rule "do not change
  other documents" held.

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- My eight documentation sentences are proposals; the guide's owner should decide the wording.

### What should be done in the future
- Record the ten answers' questions as a regression: if a later phase changes the answers (say,
  the engine arrives and starts computing `b-navigate` live), questions 1 and 2 change with it.

### Code review instructions
- `git show --stat` this commit; read `various/cosplay-A-answers.md` top to bottom (ten answers, then
  eight gaps), and run the checker as above.

### Technical details
- Branch: `cosplay-r1/a` (no push). No code, no guide, no other document changed.
