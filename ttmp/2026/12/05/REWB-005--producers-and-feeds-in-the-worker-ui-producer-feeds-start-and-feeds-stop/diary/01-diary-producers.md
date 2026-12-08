---
Title: 'Diary: producers'
Ticket: REWB-005
Status: active
Topics:
    - worker
    - port
    - frontend
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "The main agent's diary of REWB-005: producers in the worker, tested against a recording of the original's producer."
LastUpdated: 2026-12-05T23:53:28.329036891-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: producers

This diary belongs to the main agent while it works on REWB-005. The request that started REWB-002 to REWB-007 is
quoted in REWB-002's diary, Step 1.

## Step 1: What the original's producer does, recorded

A producer had never been recorded, so the port had nothing to be tested against but my reading of `server.py`. I
wrote a small recorder next to `record.py` that runs the original's App, starts `j-state`'s feed and waits for it to
end. The original emits 22 items, with the statuses `starting → running → done` and 25 history lines.

Reading the port showed most of the plumbing was there: the `produce` job, `stops`, `feeds/start` enqueueing,
`Runner.produce`, `do_ui_emit`. Only `App.emit` (which threw) and `runProducer` (empty) were missing.

### Prompt Context
**User prompt (verbatim):** see REWB-002's diary, Step 1 ("alright, do 1-5. …").
**Assistant interpretation:** Item 4, first part: producers.
**Inferred user intent:** The presets with a "start" button work in the browser, as in the original.
**Commit (code):** 61e2fcf (with Step 2).

### What I did
- Read `server.py:467-481` (`emit`, `run_producer`), `:333` and `:362` (stops, `feeds/start`), `bench.py:760-764`
  (`Runner.produce`), `ui.js:440-466` (`ui.feed`, `ui.producer`, `__ninq_produce`), the two presets with producers
  (`j-state.js:55-60`, `e-stream.js:10-25`).
- `tools/golden/record_producer.py`: a temporary workspace `rec-producer-j-state` in `build/ninq-state`, `app.run`,
  `dispatch feeds/start`, poll `running.events` every 20 ms, write `golden/producers/j-state.json`, remove the
  workspace and its history (`finally`).
- Design doc `design-doc/01-producers-in-the-worker-…md`: what the original does (with the recording), what the port
  can do the same way, what it cannot (receive a stop while the producer runs), the time limit, and why the
  statuses are dispatched nested.

### Why
- A recording of the original is the project's rule for tests (AGENTS.md: "the port is tested against them, not
  against expectations derived by hand").

### What worked
- `.venv-golden/bin/python -I -B tools/golden/record_producer.py` → `j-state: events done, 22 items, 25 history lines`;
  `git status` shows nothing changed in `imports/`, and no `rec-producer` file is left in the state folder.

### What didn't work
- The first recording stopped at once: `j-state: events starting, 0 items, 1 history lines`. `feeds/start` sets the
  status to `starting` before the job sets `running`, and my loop stopped at the first status that was not
  `running`. It now waits through both.

### What I learned
- The worker posts each event as it happens, so a feed grows on the page while a producer runs, although the worker
  answers no request meanwhile.

### What was tricky to build
- N/A (design).

### What warrants a second pair of eyes
- The design accepts that a stop sent while a producer runs takes effect only after it ends (§2): the worker cannot
  read a message while it is inside a synchronous QuickJS call.

### What should be done in the future
- A stop that reaches a running producer needs memory shared with the page (`SharedArrayBuffer`, so cross-origin
  isolation headers on every response).

### Code review instructions
- `tools/golden/record_producer.py`, `golden/producers/j-state.json`, the design doc.

### Technical details
- Recorded run: `['starting', 'running', 'done']`, 22 items, first `{"seq": 0, "level": "notice", "message":
  "Exit1284", "bytes": null}`.

## Step 2: emit, runProducer, the time limit; tests and the browser

Producers now run in the worker. `state`'s button "Read contrast-test.escpr" fills the log with the 22 lines the
original's producer emits, and the button reads "done · 22 items". A producer that never ends is stopped after its
time limit and the bench answers again. `stream`'s producer, which needs `debug`, ends with an error that says so.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Implement the design and test it against the recording.
**Inferred user intent:** As Step 1.
**Commit (code):** 61e2fcf — "REWB-005: producers run in the worker (ui.producer, feeds/start, feeds/stop), tested against the original's run"; aedd2b2 — "REWB-005: a producer that needs what the browser lacks says so (e-stream: debug; REWB-001 task 6ok9)"

### What I did
- `app.ts`: `emit` dispatches `<feed>/push` nested (`by: 'producer'`), after the stop check; `runProducer` dispatches
  `running/set` to `running`, runs `Runner.produce` with `opts.producerSeconds ?? PRODUCER_SECONDS` (20), then sets
  `stopped`, `done` or `error: <first line>`. An op the browser lacks loses NotPorted's replay hint
  (`REPLAY_HINT`, now exported by `engine.ts`) in favour of "A producer cannot be replayed from a recording."
- `host.ts`: `deadline`; `context()` installs `setInterruptHandler(() => deadline !== null && Date.now() > deadline)`.
- `runner.ts`: `produce(…, seconds)` sets the deadline for that run; an interrupt (as the script's problem
  `interrupted`, or as a `JSException` out of the jobs) becomes "the producer ran longer than N s…", and the runner
  is marked stale so the next run gets a new host.
- `web/src/test/producers.test.ts` (4 tests); `live-helpers.ts` (`producerSeconds`).
- `scripts/01-browser-check-producer.mjs`.

### Why
- Statuses nested: the job is synchronous; a top-level dispatch is async (`finishChange` may run the script).
  Dispatched nested, the history lines and events are the same as the original's; the generation is not bumped.

### What worked
- `producers.test.ts`: the port's items equal the recording's 22, the statuses seen in state events equal
  `starting, running, done`, and the history `[kind, by, action types]` equals the recording's 25 lines. Stop before
  the run: `stopped`, no items. Endless producer with a 0.3 s limit: `error: the producer ran longer than 0.3 s…`
  within 5 s, and `run` answers without a problem afterwards. e-stream: `error: 'debug' is not in the browser version
  yet. A producer cannot be replayed from a recording.`
- `pnpm test`: 245 passed, then 246 with the e-stream test; typecheck clean.
- Browser: `before: {"events":0}`, `after: {"running":{"events":"done"},"events":22} | took 2127 ms`, the log tile
  shows "22 lines", page errors none. Screenshot `.playwright-mcp/rewb-005-producer.png`.

### What didn't work
- First run of the tests: `TypeError: Cannot read properties of undefined (reading 'events')`: `app.state()` answers
  `{ state, seq, history }`, not the state.
- Then `expected 'error: interrupted' to match /^error: the producer ran longer than …/`: QuickJS's interrupt reached
  the script's promise as a rejection (`__done = 'error'`, `__error = 'interrupted'`), not as an exception out of
  `runJobs`. `produce` now recognises both.
- In the full suite, `j-state's producer emits what the original's did` failed with `TestTimeoutError: Test timed out
  in 5000ms` (2.5 s alone). The two `j-state` tests now have 60 s, like the other heavy tests (`ws.test.ts` 300 s).

### What I learned
- The producer's run takes ~2 s in the browser because it runs the whole `state` script again (decoding a print job,
  a PNG) before `__ninq_produce`, as the original does.

### What was tricky to build
- Nothing can be awaited inside the QuickJS door, which is why everything a producer causes goes through
  `dispatchNow(…, nested = true)`.

### What warrants a second pair of eyes
- The time limit (20 s) is the port's own; the original has none. A producer of a person's that legitimately takes
  longer will be cut off.
- After an interrupt the runner is marked stale; the tiles are built again on the next run.

### What should be done in the future
- A stop that reaches a running producer (shared memory; see Step 1).
- `e-stream` with the local runner (REWB-007).

### Code review instructions
- `web/src/worker/app.ts` (`emit`, `runProducer`), `runner.ts` (`produce`), `host.ts` (`deadline`).
- `cd web && pnpm vitest run src/test/producers.test.ts`.

### Technical details
- `node scripts/01-browser-check-producer.mjs <playwright-core> http://127.0.0.1:5402/ .playwright-mcp`.
