Turn 1 (design) is done.

## What I did

Read the original's `workspace.*` path end to end (`js/ui.js:576-620` → `bench.py: BenchHost.do_ws/do_wss` → `server.py: App.mutate`, `tile_summaries`, `tile_value`, `preview`, and the routes) and the port's pieces (`host.ts` door, `runner.ts`, `app.ts`, `router.ts`, `tools.ts`, `history.ts`, `wire.ts`, `pyjson.ts`). Then I ran the original in-process with a probe on a copy of the shared state folder to see the real answer shapes, and wrote the design note.

## Key findings that shaped the design

- **The QuickJS door is synchronous**, while the port's `run`/`dispatch`/`afterChange`/`runInfo` are async (they await `ready` and the golden fallback). So every operation gets a synchronous *nested* twin (the original's `nested=True` branches: no `bump()`, no `resume()`, `last = null` instead of running, `enqueue(refresh)` instead of refreshing inline), sharing helpers so each rule has one body.
- `do_ws` bookkeeping: `host.changed.push(['script', name])`, copying the answer's state into the host's `ui_state`/`params`/`ui_selection`, and the `changed/rerun/reason/seq/history/op` key filter.
- `do_ws('run')` is *not* nested, so it reuses the bench's runner and host — that is why `evidence` comes back filled after `workspace.run()` in the original.
- Answer shapes recorded: dispatch `{changed, rerun, reason, history, seq}`, `tiles()` `{title, problem, tiles, state}`, `refresh` `{refreshing, gen}` (no `state` key → not filtered), `addTile` `{op, seq}`, `workspaces.create` `{created, opened}`, and `/state` = `{…run, seq}` over `mutate`'s dispatch result.
- A recording run **mutates the state copy** (state is written back into the scripts), so cases must start from a fresh copy.

## Files

- `ttmp/…/design-doc/10-cosplay-G-design.md` (778 words of body)
- `ttmp/…/diary/10-diary-cosplay-G.md` (Step 1)
- `ttmp/…/scripts/06-cosplay-G-probe.py` (the probe)

## Checks

- `cd web && pnpm install --frozen-lockfile --offline` → done.
- `npx tsc -b` → clean (exit 0).
- `npx vitest run` → 6 files, **173 tests passed** (11.9 s).
- Probe: `python -I scripts/06-cosplay-G-probe.py . build/ninq-state` → exit 0, all answers printed (two earlier failures recorded in the diary: relative `sys.path` after `chdir`, and the read-only `cp -a` copy).

**Last commit:** `e95ff71` — `REWB-001 cosplay-G: design for workspace.* in eval() and POST /state, and the probe that ran the original`
