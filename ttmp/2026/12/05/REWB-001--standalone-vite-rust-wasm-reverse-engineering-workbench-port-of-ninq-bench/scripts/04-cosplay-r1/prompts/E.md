## The task: eval() in the worker

In the original, a person (or the agent) can evaluate a snippet of JavaScript against a workspace: `POST /api/ws/<name>/eval` with `{ "code": "..." }`. The route is in `imports/epson-driver-2026-12-05/tools/ninqlib/server.py` (`Handler.api`, the `eval` branch near the end); it calls `Runner.eval(source, code, memory)` in `imports/epson-driver-2026-12-05/tools/ninqlib/bench.py` (lines 766–782). The snippet runs after the workspace's script, so it can use the script's top-level names. In the worker this route still answers "eval() arrives with workspace.* in a later phase" (`web/src/worker/router.ts`).

Port it:
- `Runner.eval` in `web/src/worker/runner.ts`, following `bench.py: Runner.eval`. The pieces it needs are already ported: `Runner.execute(source, state, extra)` runs a snippet after the script, and the door handler `do_eval_result` in `web/src/worker/host.ts` stores the snippet's result.
- `App.eval(name, code)` in `web/src/worker/app.ts`, as the server's route does it: it runs on the workspace's runner with `this.overlay(name)`, emits an `eval` event (`name`, `by: 'person'`), and returns the answer.
- The route `POST ws/<name>/eval` with body `{ code }` in `web/src/worker/router.ts`.
- `workspace.*` inside eval (`do_ws`, `do_wss`) and `apply()` stay out of scope: they keep raising the errors they raise now.

What is fixed: `App.eval(name, code)` returns the same answer object as the original's `Runner.eval` (the fields `value`, `logs`, `changed`, `evidence`; for failures `error`, and `scriptProblem` or `note` where the original sets them), and throws where the original raises. `ms` may differ.

## Acceptance

- Your own tests in `web/src/test/eval.test.ts` (use `testApp()` from `web/src/test/live-helpers.ts`; `firmware`, `files`, `scan` and `state` are workspaces the worker computes live).
- `npx tsc -b` is clean and the whole suite passes.
- A hidden suite compares `App.eval` with the Python original's answers for a set of snippets.
