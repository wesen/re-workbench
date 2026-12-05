---
Title: 'Diary: cosplay-D'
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
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/design-doc/07-cosplay-D-design.md
      Note: the turn-1 design note this step writes
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts
      Note: the probe behind the synchronous-door decision
ExternalSources: []
Summary: "cosplay round 2 cell D: workspace.* in eval() and POST /state - design turn"
LastUpdated: 2026-12-05T16:35:38.136620533-05:00
WhatFor: "How the workspace.* / /state port was designed and what was probed"
WhenToUse: "When reviewing or continuing this port"
---

# Diary: cosplay-D (round 2, cell D)

## Step 1: Design the `workspace.*` / `POST /state` port

This turn reads the specification (`ui.js`, `bench.py` `BenchHost.do_ws`/`do_wss`, `server.py` `App.mutate`, the
`/state` route, `tile_summaries`, `preview`) and the existing worker (`host.ts` `do_ws`/`do_wss`, `app.ts`,
`router.ts`, `runner.ts`, `tools.ts`, `history.ts`), probes the one structural risk, and writes the design note. No
changes under `web/` or `rust/` in this turn, as the brief says.

### Prompt Context
**User prompt (verbatim):** "You are a coding assistant running inside pi, a coding agent harness. ... # Your task in
re-workbench (REWB) ... ## The task: workspace.* in eval(), and POST /state ... Now: turn 1, design. Write the design
note, at most 800 words: what you will build and in which files; the operations you support; how you will test them
against the original (which answers you will record, and how); the significant decisions with their simplest
alternative; and what you leave out. Then your diary step, a commit, and stop." (the whole brief is in the session;
shortened here)
**Assistant interpretation:** design only: a design note, this diary step and a commit; no code under `web/`/`rust/`.
**Inferred user intent:** fix the architecture of the port before writing it, in particular how a synchronous
`do_ws` call reaches an `async` App, and how the port will be checked against recorded answers.
**Commit (code):** e678a11 (base) — this turn's commit follows this step

### What I did

- Read the specification: `imports/epson-driver-2026-12-05/tools/ninqlib/js/ui.js` lines 576-620 (`workspace.*`,
  `workspaces.*`), `tools/ninqlib/bench.py` `BenchHost.do_ws`/`do_wss` (lines 310-356), `tools/ninqlib/server.py`
  `App.mutate` (line 609), the `POST /state` branch (`app.mutate(name, b, actor='person')` then
  `{**app.run(name), 'seq': app.seq}`), `tile_summaries` (line 300), `preview` (line 776), `after_change`'s
  `nested` branches (lines 415-446) and `refresh_tiles` (line 500).
- Read the worker: `host.ts` (`do_ws`/`do_wss` raise through `HostApp.ws`/`wss`, `BenchHost.door` is synchronous),
  `app.ts` (`ws`/`wss` stubs, `dispatch`/`undo`/`restore`/`refresh`/`run` all `async`), `router.ts` (`NOT_YET.state`),
  `runner.ts` (`Runner.run` and `Runner.eval` synchronous), `tools.ts` (`check`, `addTile`, `removeTile`,
  `writeState`, `readState`, `body` — all already ported), `history.ts` (`blame(hist, paths)` already takes paths).
- Probed the structural risk (below) and wrote the design note,
  `design-doc/07-cosplay-D-design.md`.

### Why

`do_ws` arrives through `BenchHost.door` while QuickJS is executing a snippet, so it must answer with a value, not a
promise — and the App's mutation path is `async` today. The design fixes that with synchronous cores plus thin async
wrappers, and pins the rest of the port (operations, answers, side effects) to the original's code paths.

### What worked

The probe. `pnpm install --frozen-lockfile --offline` in `web/`, then a test copied to `web/src/test/probe.test.ts`
(`scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts`) that patches `app.ws` on the App instance to a synchronous
function and calls it from snippets. Output (verbatim):

```
name => {"value":"state","logs":[],"changed":[],"ms":180,"evidence":null}
run => {"value":{"problem":null,"errors":{}},"logs":[],"changed":[],"ms":450,"evidence":null}
script/state => {"value":[6180,["events","layout","nav","params","selection","settings","tasks"]],"logs":[],"changed":[],"ms":139,"evidence":null}
one eval, all ops => {"value":["state",null,7,6180],"logs":[],"changed":[],"ms":651,"evidence":null}
```

So: a synchronous `ws` handler is reached through the door, a fresh `new Runner(app, name).run(source, overlay, null, 0)`
runs synchronously inside it, and `name`, `run`, `state`, `script` all work in one snippet without disturbing the
eval's own host. That is the shape the design leans on for nested dispatch/undo/restore/refresh/run.

### What didn't work

N/A (the probe answered on the first run). The `word count` of the design note took three trims: 915 → 868 → 798
words; the first two drafts were over the brief's 800.

### What I learned

- `Runner.run` and `Runner.eval` are synchronous, so the whole "nested" half of `server.py` can be ported
  synchronously; only the App's `await this.ready` and the golden-loading `runNow` are async, and neither is needed
  inside a nested call.
- `python server.py` wires responses at the HTTP handler (`send_json(wire(...))`), not in `App.dispatch`; the worker
  wires inside the App methods. For `do_ws` and `/state` this makes no visible difference (the design note says why).
- `tools.ts` already has `check`, `addTile`, `removeTile`, `writeState`, `readState`, `body`, so `App.mutate` is
  mostly wiring; `preview()` and the tile summary/value readers are the genuinely new read helpers.

### What was tricky to build

Deciding what "nested" must mean in the worker. `server.py`'s nested mode builds a fresh `B.Runner` and does not bump
the generation, and the worker's equivalent must not touch the eval's `Runner` at all. The probe confirms a fresh
`Runner` is safe to run inside the door; the design records the one deliberate difference this forces
(`workspace.run()` does not replace the app runner's cached last run).

### What warrants a second pair of eyes

- The `nested` port of `after_change`: `r.last = None` when the script reads what changed, the
  `enqueue(refresh, gen: r.gen)` branch when nested, and `resume` only when not nested. Easy to get subtly wrong.
- `POST /state` returning `{...run(name), seq}` — the answer is a full bench, wired; my tests will compare it with a
  recording, so a wrong shape shows up.
- Whether `PUT ws/<name>/script` should also go through `mutate` (the original does; the worker keeps
  `writeScript`). Kept out, stated in the note.

### What should be done in the future

Record the answers for `docs`/`tile`/`tiles` from a bench the worker computes live (`firmware`), not a replayed one,
or the comparison proves less than it looks.

### Code review instructions

Read `design-doc/07-cosplay-D-design.md`; check that every operation in `BenchHost.do_ws`/`do_wss` and `App.mutate`
has a home in the plan, that the synchronous-core decision is acceptable, and that the recording plan compares
answer + script + state + history.

### Technical details

- Probe: `scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts`, run as
  `cp ttmp/.../scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts web/src/test/probe.test.ts && cd web && npx vitest run src/test/probe.test.ts --silent=false`
  (removed from `web/src/test/` afterwards).
- Files this turn: `design-doc/07-cosplay-D-design.md`, `diary/07-diary-cosplay-D.md`,
  `scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts`.
