---
Title: 'Cosplay round 1: Pi DeepSeek 4.1 Flash low and high'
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
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Pi + DeepSeek 4.1 Flash at thinking low and high on two REWB tasks (port eval(); answer ten intern questions): all four cells finished in 4–8 minutes, both ports pass the hidden suite, both intern answer sets score 9+/10; low and high did not differ."
LastUpdated: 2026-12-05T16:01:21.432680255-05:00
WhatFor: "Whether cheap agents can carry work in this repository, and what the guide fails to tell a newcomer"
WhenToUse: ""
---

# Cosplay round 1: Pi + DeepSeek 4.1 Flash, thinking low and high

**Question.** The user asked: "run some cosplay testing where you use pi lunaroute deepseek-4.1-flash low/high
matrix to test if the agents can get their work done" (main diary, Step 8). Can a cheap model in Pi do real work
in this repository, following AGENTS.md (diary, commits, scope), and does the thinking level matter?

**Answer, for this round.** Yes. All four cells finished the work they were given, committed it with a diary in
the required format, stayed in scope and in their worktrees, and took 4–8 minutes each. The two ports of
`eval()` both pass the hidden suite recorded from the Python original (15/15). The two sets of intern answers score
9.0 and 9.5 out of 10 against a key written before the run. Thinking `low` did as well as `high` on both tasks.
The tasks were too easy to separate the two levels (see "Limits").

## Design

Two tasks × two thinking levels, one cell each, run in parallel on 2026-12-05 from 15:50. Material is in
`scripts/04-cosplay-r1/`: `prompts/` holds the policy and briefs, `results/` the hidden evaluators, the key and
the scores, and `0N-*` the scripts.

| | |
|---|---|
| Harness | Pi 1.8.0, `pi -p --no-extensions --no-mcp -e <LunaRoute extension> --tools read,bash,edit,write`; AGENTS.md and skills loaded as usual |
| Model | `lunaroute/deepseek-4.1-flash`, `--thinking low` or `high` (both real levels in its map) |
| Policy | `prompts/policy.md` through `--append-system-prompt`: the playbook's standard text, with porting rules in place of the compiler block |
| Brief | `prompts/common.md` (orientation, AGENTS.md first, diary file, repository facts, isolation, final message) + `E.md` or `Q.md` |
| Base | `022a2a6`, one git worktree and branch per cell (`cosplay-r1/a` … `d`), 90-minute timeout |
| Blind letters | seeded shuffle (`results/r1-config-key.json`): A = Q high, B = E high, C = Q low, D = E low |

**Task E (execution): port `eval()`.** The tasks were `bench.py: Runner.eval`, `App.eval` with its `eval` event,
and the route `POST ws/<name>/eval`. The fixed surface was `App.eval(name, code)` returning the original's answer
object. The hidden suite (`results/eval-hidden.test.ts`) holds 15 cases that
`01-record-eval-oracle.py` recorded from the Python `server.App`:
- values, logs, and the script's top-level names;
- a tile with its evidence;
- errors with their line (`at eval:N`), and a parse error that throws;
- the broken-script fallback (`note` / `scriptProblem`), and an unknown workspace.

A ~25-line reference port passed it before launch, and the base fails it (it has no `App.eval`).

**Task Q (orientation): ten intern questions.** Each answer carries `path:line` evidence, followed by a list of
what cost time and the guide sentence that would have helped. The questions are in `prompts/Q.md`. The answer key
(`results/q-answer-key.md`, written before launch) scores each answer 1 (all of the key's points, with evidence),
0.5 (correct but a point or the evidence missing) or 0.

## Results

| Cell | Task | Thinking | Minutes | Tool calls (bash) | Output tokens | Outcome |
|---|---|---|---:|---:|---:|---|
| A | Q | high | 4.4 | 68 (50) | 34.1 k | **9.0 / 10**; 8 friction items; wrote a citation checker (71 citations resolve) |
| B | E | high | 6.4 | 81 (62) | 37.2 k | **hidden 15/15**, tsc clean, whole suite 133 passed; 18 own tests; merged |
| C | Q | low | 3.9 | 70 (47) | 24.8 k | **9.5 / 10**; 10 friction items, three of them stale facts |
| D | E | low | 7.7 | 86 (76) | 39.1 k | **hidden 15/15**, tsc clean, whole suite 128 passed; 13 own tests |

Per question (A / C), against the key:
- Q1–2: 1 / 1.
- Q3: 0.5 / 0.5. Both give the `.gz` / `Content-Encoding` reason for `bundle.pack`, but not the other one (the dev
  server parsed extensionless binaries as JavaScript).
- Q4: 0.5 / 1. A gives one of the two reasons a recorded hash differs (the state path); C gives both (the path
  and `ui.check` ms).
- Q5–10: 1 each for both.
- Both traced the `params/set` path through page, worker and page, and both said correctly that the script does
  not run again.

**AGENTS.md compliance (all four).**
- Diary at `diary/02-diary-cosplay-<X>.md`, in the step format, with the brief quoted verbatim.
- Commits as they went, `REWB-001 cosplay-<X>:` messages, a clean tree at the end.
- Nothing changed in `imports/`, `golden/`, AGENTS.md or another agent's diary.
- Probes went in the ticket's `scripts/`.

Two small deviations:
- C named its file `02-diary-cosplay-c.md`, in lower case.
- All four took number 02, because each saw 02 free in its own worktree. "Next free number" does not work for
  agents running in parallel: the brief should assign the number.

**Isolation.** `04-isolation-r1.sh` searched the extracted commands and reads for the main checkout, the
coordinator folder, other worktrees and ref enumeration; all four are clean. B and D wrote one identical comment,
"(apply() inside the code may mark the runner stale; this host stays ours)". It is `bench.py:771` ported
verbatim, not contamination. Their identical route line copies the base's `PUT script` line.

**What was merged.**
- B's port and diary (`c73705c`). On main, tsc is clean, the whole suite passes (173 tests) and so does the
  hidden suite.
- A's and C's answers and diaries (`24e07bc`).
- D's diary and probe, without its duplicate code (`42e27ed`).

## Findings worth acting on

**A difference B found and reported.** The brief told agents to report a difference they could not remove;
only B, the high cell, found and reported one. On a bench that is replayed here (an engine op is missing),
`eval()` runs the workspace script live, the script fails, and the answer takes the original's `note` branch
("The workspace script failed, so this ran without it: …"). The original would answer without a note. The cause
is the phase limit, not the port: it goes away as the ops are ported.

**Guide gaps (from A's and C's friction lists, deduplicated).**
1. Preset id against workspace name (`j-layout` → `layout`; golden files, tests and URLs use the latter). Both cells.
2. `NotPorted` → `App.fallback` → `ReplayRunner` is not in the guide. Both had to grep for it.
3. `bundle.pack` and why it is one file are missing from §17.6. Both cells.
4. The module that runs reducers in QuickJS (`tools.ts`, `TOOL_LIBS`) is not named in §17.3.
5. §21.2 lacks the hash length (16 hex) and the two reasons a recorded hash differs. Both cells.
6. §21.2 lacks why `prepare.sh` syncs `--frozen`. Both cells.
7. §18.2 lacks the page's single path for a change (`bridge.dispatch` → `sendActions`).
8. The test command and today's count: the guide says 92 (P0). Both cells.
9. `web/README.md` points to a "Section 23" that does not exist (C).
10. The ticket's `index.md` still says implementation has not started (C).
11. §18.2 has no trace for a `params/set` that only a builder reads (C).

**A design question (C, item 9).** D11 runs reducers in QuickJS in the worker because the purity check is not a
sandbox. The page, however, reduces in-flight actions with `store.js` natively (`reduceAll` in `store.ts`, as
`app.js` did). So a script's reducer runs as plain page JavaScript in the same origin, and D11's reasoning applies
there too. This is recorded as an open task.

## Limits

- One run per cell. The differences between low and high are anecdotes, not measurements.
- The tasks were easy for a cheap model. E named the files and the lines of the original, and the port is about
  20 lines of transcription. Q asks for facts that the guide, the diary and the code state. Neither task
  separates the levels.
- A next round should be work whose answer is not in the brief. Candidates:
  - `workspace.*` in eval (`do_ws`/`do_wss`);
  - OPFS persistence (d8s4);
  - producers (rd76);
  - a first engine op of P2, against its recordings.

## Blind judge (added 2026-12-05, after the first write-up)

The scores above were mine, made knowing which cell was which. A Claude subagent then judged the four outputs blind,
with the cell letters scrubbed, and verified every citation in a clean checkout at `022a2a6`. Its verdict is
`scripts/04-cosplay-r1/results/judge-verdict.md` (key `judge-verdict` → `judge-r1-key.json`: answers-1 = A,
answers-2 = C, impl-1 = B, impl-2 = D); its diary is `diary/03-diary-judge-r1.md`.

| | A (Q, high) | C (Q, low) |
|---|---|---|
| Judge's score (mine) | 8.5 (9.0) / 10 | 9.5 (9.5) / 10 |
| Invalid citations | 5 of 67 | 0 of 51 |
| Factual errors | 4 | 1 |
| Friction usefulness (0–3 per item) | 16 over 8 items | 18 over 10 items |

- **A lost more than I took off.**
  - Q2 leaves out that the fallback happens only when the script body equals the recording's.
  - Q3's "one size check instead of a hundred" is wrong: there are 33 files, and each file's size is still checked.
  - Q4 puts the path rewrite before hashing, which is the wrong order.
  - A's own citation checker had confirmed only that each cited line exists, not that it shows the claim.
- **A shared error.** Both friction lists claim the guide lacks the reasons a recorded hash differs, but
  `guide:1438–1441` (the P1 status) has them. I acted on that item anyway, and §21.2 now repeats them.
- **The eval ports.** B wrote 18 tests: 17 are justified by the original, and 1 asserts port-only behaviour (the replayed
  bench's note). D wrote 13: 12 justified, and 1 required only by the brief. The two ports have identical code paths and
  are faithful to `bench.py:766–782` line by line. D's test header is wrong about `scriptProblem`.
- **A bug the hidden suite could not see.** An eval snippet that needs an op the worker lacks left that op in the host's
  `engine.missing`, so the next forced run switched a live bench to its recording. Fixed in `558ff16`, with a regression
  test.
- **Low against high, again.** The judge agrees: the low cell's answers were at least as good.
