---
Title: 'Diary: judge-r1'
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
LastUpdated: 2026-12-05T16:26:59.8200236-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: judge-r1

## Step 1: Read the blind pack and set up

I am the blind judge of a cosplay round: two answer sets to ten intern questions and two implementations of
`eval()` in the worker, to be scored against the coordinator's answer key, the briefs and this checkout (`022a2a6`,
branch `judge-r1`). I read AGENTS.md, the two briefs, the key, both answer sets and both diffs, and created this
diary.

### Prompt Context
**User prompt (verbatim):** "Score the outputs of a blind cosplay round (two answer sets, two implementations) against the key, the briefs and the repository, and write a verdict."
**Assistant interpretation:** Verify every claim and `path:line` citation in answers-1/answers-2 against this
checkout and the key; compare impl-1/impl-2 with `bench.py: Runner.eval` and the server's eval route; judge their
tests and comments; write `judge-r1/verdict.md` in the cosplay folder.
**Inferred user intent:** An unbiased, evidence-backed comparison of agent configurations, without knowing who wrote what.
**Commit (code):** N/A (diary only)

### What I did
- `docmgr doc add --ticket REWB-001 --doc-type diary --title "Diary: judge-r1"` created `diary/02-diary-judge-r1.md`
  (02 is the next free number in this checkout); I renamed it to `03-diary-judge-r1.md` as the brief requires.
- Read the pack: `brief-questions.md`, `answer-key.md`, `answers-1.md` (235 lines), `answers-2.md` (220 lines),
  `brief-eval.md`, `impl-1.diff` (234 lines), `impl-2.diff` (201 lines).

### Why
The verdict has to rest on the checkout, so I first need the full list of claims and citations to check.

### What worked
Everything read cleanly.

### What didn't work
N/A

### What I learned
The two implementations' `Runner.eval` bodies are almost the same text (they differ in `took` handling and in where
`App.eval` sits in `app.ts`); the tests differ a lot.

### What was tricky to build
N/A

### What warrants a second pair of eyes
The numbering: docmgr picked 02 here, the brief asked for 03 (the main branch may already have an 02).

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
Pack: `/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay/judge-r1/pack/`.

## Step 2: Verify the answer sets and run the implementations' tests in scratch copies

I checked every `path:line` of both answer sets with `sed -n 'Np'` in this checkout, verified the factual claims
against the code, the guide, the diary and the original, and ran the suite. To judge the two `eval()` diffs I
compared them line by line with `bench.py: Runner.eval` (766–782) and `server.py` (923–928), then applied each
diff in its own scratch copy (not in this checkout) to run its tests and three probes.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Evidence gathering for the verdict.
**Inferred user intent:** Scores that can be checked line by line.
**Commit (code):** N/A

### What I did
- `cd web && pnpm install --frozen-lockfile --offline && npx vitest run` in the checkout: `Test Files  4 passed (4)`,
  `Tests  115 passed (115)`; per file (verbose reporter): wire 41, bench 44, live 23, app 7.
- Scratch copies: `rsync -a --exclude .git --exclude node_modules <checkout>/ $SCRATCH/implN/`, `node_modules`
  symlinked to the checkout's, `patch -p1 < impl-N.diff` (both applied cleanly). `npx vitest run
  src/test/eval.test.ts`: impl-1 18 passed, impl-2 13 passed.
- Probes in the impl-1 copy (`src/probe/*.test.ts`, scratch only):
  - broken bench + `throw new Error("boom")` gives `{"error":"boom\n  at broken-bench.js:2", ...}`, because
    `__ninq_rewrite` drops the import line: the rewritten code is
    `"__ninq_eval_result(await (async () => {\nthrow new Error(\"boom\")\n})())\n"`. The same snippet on a healthy
    one-import bench gives `boom\n  at eval:1`. `rewrite.js` is the original's, verbatim, so the original gives this too.
  - `strings` (replayed): `{"value":2,...,"note":"The workspace script failed, so this ran without it: 'rows.sort' is
    not in the browser version yet ...\n  at strings.js:12"}`; the original runs that script, so it has no note.
  - POST eval with body `{}`: answers `{"value":null,...}`; the original's `b['code']` raises KeyError (500).
  - `eval('firmware', "bin('/usr/bin/gzip').stringRefs().sort(s => -s.uses).run().length")` leaves
    `engine.missing = ["rows.sort"]` on the runner's host, and `app.run('firmware', true)` then switches firmware to
    replay: `replays has firmware: true ["rows.sort"]`. Both diffs share this (same `Runner.eval` body).

### Why
The brief says the hidden suite already checks correctness, so I looked for what a reviewer would catch: deviations
from the original, tests that only pin the port's output, and side effects on the bench.

### What worked
All citations resolved; the diffs applied cleanly in the copies.

### What didn't work
- My first probe run printed nothing: vitest hides console output when tests pass. Re-running with
  `--silent=false` showed it.
- `npx tsc -b 2>&1 | tail -5; echo "tsc exit $?"` printed `tsc exit 0`, but that is `tail`'s exit code. tsc printed
  nothing, so I take it as clean; I did not re-run it with PIPESTATUS.

### What I learned
- The guide does contain both reasons why a recorded hash can differ (P1 status, guide lines 1438–1441). Both
  friction lists claim it does not.
- The guide's Section 14 diagram (line 657) says `tools.ts` runs acorn, rewrite.js and shapes.js as plain JS. The
  code loads all four libraries into QuickJS (`sources.ts:18`, `tools.ts:14`).
- `engine.missing` is never cleared, and the host lives across runs, so whatever an eval snippet hits stays in
  `engine.missing` until the next run.

### What was tricky to build
Deciding which test expectations the original justifies. Values computed by the shared JS libraries on the same
bundled fixtures count as justified. Expectations that hold only because the port lacks engine ops do not.

### What warrants a second pair of eyes
- Q2 scoring: I gave answers-1 0.5 because it leaves out the condition that the script body must equal the
  recording's (`app.ts:228`), and answers-2 1 even though it leaves out the Replay banner.
- Whether the engine.missing pollution should count against the diffs: it comes from the port's existing design,
  but eval is the first route that lets a person run arbitrary ops on a live bench's host.

### What should be done in the future
Clear `engine.missing` per run, or let eval run on a host of its own.

### Code review instructions
Reproduce with the probe snippets above in a scratch copy with impl-1.diff applied.

### Technical details
Scratch: `/tmp/claude-1000/s/010408090922/scratchpad/impl1`, `.../impl2`.

## Step 3: Score and write the verdict

I scored both answer sets against the key and the checkout and both diffs against the original, then wrote
`judge-r1/verdict.md` in the cosplay folder (outside this checkout). Totals: answers-1 8.5/10, answers-2 9.5/10.
Invalid citations: answers-1 5 of 67, answers-2 0 of 51. Factual errors: answers-1 4 (2 in the answers, 2 in the
friction list), answers-2 1 (in the friction list). Tests: impl-1 17 justified by the original and 1 port-only;
impl-2 12 justified and 1 brief-only.

### Evidence and commits
- Correction to Step 2's "What didn't work": I re-ran `npx tsc -b` in both scratch copies, this time keeping its
  own exit code. Both printed `impl1 tsc exit 0` and `impl2 tsc exit 0`, with no output.
- I removed my probe tests from the impl-1 scratch copy afterwards. The checkout's only change is this diary
  (`web/node_modules` from `pnpm install` is ignored).
- The comparison section of the verdict is 390 words (`wc -w`).

### Noteworthy decisions or failures
- The key has no error that I could find.
- Both diffs share two deviations that matter, an eval on a replayed bench and the never-cleared `engine.missing`;
  both were shown by probes. The diffs differ in their tests and comments, not in their code.
- Both friction lists claim the guide lacks the hash-difference reasons, but `guide:1438–1441` has them.

### Remaining requirements and next action
Commit this diary on `judge-r1`, then report to the coordinator.
