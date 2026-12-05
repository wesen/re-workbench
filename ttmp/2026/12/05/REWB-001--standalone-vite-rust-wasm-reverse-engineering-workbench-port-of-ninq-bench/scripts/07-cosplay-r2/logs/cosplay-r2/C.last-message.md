Turn 1 (design) done.

## What I did

Read the specification in the original (`bench.py:BenchHost.do_ws`/`do_wss`, `server.py:App.mutate`, `preview`, `tile_summaries`/`tile_value`/`bench_docs`, `after_change`/`set_state`/`refresh_tiles` with `nested=`, and the `ws/<n>/state` branch of `Handler.api`), then the port (`app.ts`, `host.ts`, `runner.ts`, `router.ts`, `workspaces.ts`, `history.ts`, `tools.ts`, `eval.test.ts`).

The design turns on one fact: the QuickJS door is synchronous, so `do_ws`/`do_wss` cannot return a Promise. I probed that before designing around it.

## Files added

- `ttmp/…/design-doc/06-cosplay-C-design.md` — 767 words: files and shape (`host.ts` op tables; `app.ts` `App.mutate` + sync cores + `preview`/`tileSummaries`/`tileValue`/`docsSync` + `App.change`; `router.ts` `POST ws/<name>/state`), the supported input domain, the op list, the sync-core decision with its alternatives, the recording plan for tests, and what is left out (`apply()`, proposals, producers, OPFS, nested golden replay, `wire()` inside eval answers).
- `ttmp/…/diary/06-diary-cosplay-C.md` — Step 1 in the full format.
- `ttmp/…/scripts/06-cosplay-C-ws/{README.md,nested-qjs-probe.test.ts}` — the probe and its observations.

Nothing under `web/` or `rust/` changed (the probe file was copied into `web/src/test/` to run and removed again; `git status` shows only the ticket files).

## Checks

- `pnpm install --frozen-lockfile --offline` — ok, 0.42 s.
- Probe: `npx vitest run src/test/probe-c.test.ts` → `Test Files 1 passed (1) / Tests 2 passed (2)`. A `__host` callback can synchronously create/exec/read/dispose a second `Js`, call the shared `tools()` context, and `runJobs()` on the inner runtime; the outer runtime is unharmed. My first expectation was wrong (values cross `addCallable` as JSON strings), not the platform.
- `npx tsc -b` — clean. `npx vitest run` — `6 passed (173)`.

## Commit

`e53725a` — "REWB-001 cosplay-C: design for workspace.* in eval() and POST /state, and a nested-QuickJS probe"

Two things I flagged in the diary for review: whether `afterChange` can really be shared between the nested and page paths (its only differences are `last = null` vs `await runNow(force)`, and `resume`), and whether the `/state` answer's `seq` can be compared at all (it requires the port to emit exactly the original's events).
