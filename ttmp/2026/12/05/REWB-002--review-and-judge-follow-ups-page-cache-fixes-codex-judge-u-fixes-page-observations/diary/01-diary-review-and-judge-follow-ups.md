---
Title: 'Diary: review and judge follow-ups'
Ticket: REWB-002
Status: active
Topics:
    - review
    - frontend
    - worker
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T23:14:09.372860631-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: review and judge follow-ups

This diary belongs to the main agent while it works on REWB-002. The work of REWB-002 to REWB-007 started from one
request; the tickets were created for it, and each ticket keeps its own diary (REWB-004's is kept by a subagent).

## Step 1: Tickets, the split of the work, and the design of the REWB-002 fixes

The user asked for the five next steps I had listed (Codex's findings, persistence, the judge's smaller fixes, the
larger features, the Go runner), with tickets and design documents, commits and a detailed diary, and a vault
report after step 4. I created six tickets, delegated the largest piece (disassembly, lifting and flow: REWB-004)
to a subagent in its own git worktree, and wrote the REWB-002 design document after reading the code each fix
touches.

The reading changed the scope of Codex's second finding: the page does not just miss `rerun: 'script'`; its only
event listener ignores five of the worker's seven event types (`script`, `eval`, `open`, `workspaces`, and the
reload case of `state`), which the original's `poll()` handles.

### Prompt Context
**User prompt (verbatim):** "alright, do 1-5. commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill). After 4,  write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a textbook writing style (no analogies, see skill).      
 Commit and push the bsidian vault when done (go-go-parc vault)."
Then, while I started: "Create appropriate docmgr tickets and ddesign docs, if you don't have them already. then , while implememmting, commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill)"
The list "1-5" is from my previous answer (REWB-001 diary, after Step 22): 1. fix Codex's two findings on a fresh
branch with tests and a follow-up PR; 2. persistence (OPFS); 3. the judge's smaller fixes and the page observations
j7ld, kvr0; 4. producers, disassembly/lifting/flow, the in-browser agent; 5. the Go runner (D15).
**Assistant interpretation:** Do all five, with a ticket and a design doc per workstream, diaries, commits; write the
vault report after item 4; push the vault.
**Inferred user intent:** Turn the port's known gaps into finished, reviewed work, documented as the earlier phases were.
**Commit (code):** 579d499 — "REWB-002..007: tickets for the follow-up work (review fixes, persistence, analysis, producers, agent, local runner)"

### What I did
- Branch `rewb-002/follow-ups` from `601cbe9` (the branch after PR #1's merge; `origin/main` is the merge `c8f325e`).
- Topics added to the vocabulary: go, persistence, agent, port, worker, review. Tickets: REWB-002 (review and judge
  follow-ups), REWB-003 (OPFS persistence), REWB-004 (disassembly, lifting, flow), REWB-005 (producers), REWB-006
  (the agent in the browser), REWB-007 (the Go runner).
- REWB-004 delegated to a subagent (general-purpose, git worktree, its own diary and design doc in REWB-004; briefed
  with the goal, the files to read, the missing-ops table, the rule that Capstone's recorded text is the spec, and
  the files I work on so it stays out of them).
- Read for the design: `web/src/app/actions.ts`, `benchApi.ts`, `client.ts`, `store.ts`, `pageSlice.ts`,
  `web/src/ui/ScriptPanel.tsx`, `web/src/worker/router.ts`, `bench.worker.ts`, `vfs.ts`, `test/live-helpers.ts`;
  the original's `ui/app.js` (`show` 128-145, `dispatch` 170-190, `accept` 191-202, `poll` 1297-1330),
  `server.py` (419-440), `js/fmt_tools.js` (100-140), `ui/app.css` (50-51); the judge's verdict (fixes 1-5).
- Read the original agent (`ninqlib/agent.py`): the Messages API over HTTP, one `eval` tool, 16 steps at most, a
  mock provider. Small enough to port myself (REWB-006) rather than delegate.
- Wrote `design-doc/01-review-and-judge-follow-ups-what-each-fix-changes-and-why.md`.

### Why
- One subagent for the one piece that is large and separable (≈3,200 lines of Python analysis); the rest touches
  the page and the worker's App, where parallel agents would collide.

### What worked
- The worker's routes can be called in a test without a Worker: `route(app, request)` and `app.listeners`; with
  `vi.mock('../app/client')` the page's real store can run against an App in the same process.

### What didn't work
- N/A

### What I learned
- The worker emits `eval`, `open`, `script`, `state`, `tiles`, `workspaces` (`app.ts`); the page handles `state` and
  `tiles` only (`benchApi.ts:36-46`).
- The original returns early for an answer of a workspace no longer open (`app.js:187`), harmless there because it
  has no per-workspace cache; RTK Query's cache (60 s after the last subscriber) makes it a defect here.
- The original's Script drawer lags after a state-only action too (`#script-text` is only written in `show()`);
  c1rz is not a porting regression but the port's own hint promises more.

### What was tricky to build
- N/A (design only).

### What warrants a second pair of eyes
- Staging the judge's two library fixes (fmt_tools.js, agent.md) in `imports/`: allowed by AGENTS.md in a commit
  that says why, but it makes the snapshot differ from the original until upstream takes the patch.

### What should be done in the future
- Implement in the design's order (section 4).

### Code review instructions
- The design doc; the tickets' index files.

### Technical details
- `origin/main..HEAD` before this work: 7d495fb, 7cc89dd, 601cbe9 (REWB-001 diary Steps 20-22), not yet in main.
