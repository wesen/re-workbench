Turn 1 (design) is done and committed.

## What I did

1. **Read the specification in the original** — `bench.py`'s `BenchHost.do_ws`/`do_wss` and `Runner.eval`, `server.py`'s `App.mutate`, `dispatch`/`set_state`/`after_change` (including every `nested` arm), `tile_summaries`/`tile_value`, `blame`, `preview`, and the `/ws/<name>/state` route — and compared them method by method with `web/src/worker/{app,host,router,runner,tools,workspaces,history}.ts`.
2. **Probed the original**: `scripts/06-cosplay-E-probe.py` runs `server.App` in-process on a *fresh copy* of the shared state folder (chmod'd writable, with `demos.build`/`toy.build`) per case, and records each answer plus what it left behind (script, state, history, workspace names). 54 cases: every `workspace.`/`workspaces.` op, its error paths, short sequences, and all `/state` mutation ops. Each case takes 0.07–0.5 s; answers are committed as `scripts/06-cosplay-E-answers.json` (248K).
3. **Wrote the design note** (695 words) around what the probe showed:
   - the key decision is that `do_ws` is a *synchronous* host door call, so `App`'s run/state machine becomes synchronous and the awaits (`ready`, golden fetch) stay in the async wrappers — one run implementation instead of a second nested one;
   - Python's `nested=True` semantics (no bump, script not re-run, refresh queued) are ported as a flag on dispatch/undo/restore/setState/afterChange plus a sync `dispatchNested`;
   - `workspace.run()` must run on a fresh `Runner` (a QuickJS context can't run two scripts) and is adopted as the bench's runner, with `App.eval` disposing the old host.

## Files added
- `ttmp/.../design-doc/08-cosplay-E-design.md`
- `ttmp/.../diary/08-diary-cosplay-E.md`
- `ttmp/.../scripts/06-cosplay-E-probe.py`, `…/06-cosplay-E-answers.json`

## Checks run
- Probe against the original: all 54 cases recorded, 0.07–0.5 s each, no failures beyond the intended error cases.
- No changes under `web/` or `rust/`, so no typecheck/test run this turn.

## Commit
`4f1e90b REWB-001 cosplay-E: design for workspace.* in eval() and POST /state, with 54 recorded answers from the original`

Stopping here for the reviewer's reply.
