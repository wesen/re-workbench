# 06-user-A-probe — running a workspace script headless

user-A used this to run `various/user-A/logger-dump.js` in the worker the way `web/src/test/live.test.ts` does
(`testApp()`), print `out.problem`, the logs, and every tile's value/error/evidence, and optionally run one eval.

```sh
cd web
cp ../../ttmp/*/scripts/06-user-A-probe/user-a-probe.test.ts src/test/user-a-probe.test.ts   # temporary; not committed
PROBE_SCRIPT=../../ttmp/*/various/user-A/logger-dump.js \
  pnpm vitest run src/test/user-a-probe.test.ts --silent=false --reporter=verbose
```

Environment:

- `PROBE_SCRIPT` — the workspace script to run (required).
- `PROBE_TILES=0` — print only `problem` (and the eval), not the tiles.
- `PROBE_CAP` — how many array items to print per tile (default 40; 200 for long tables).
- `PROBE_STR` — how long a string may be before it is cut (default 300).
- `PROBE_EVAL` — JavaScript to run after the workspace (`app.eval`), answered as JSON.

Files:

- `user-a-probe.test.ts` — the runner.
- `probe-8-negative-at.js` — the two-tile probe for bug 1 in `various/user-A/report.md`
  (`explore.checksum` with `at: -2, size: 2` finds nothing where `at: 6, size: 2` does).

The runner is deliberately *not* committed into `web/src/test/` (the brief asks for it to be removed); copy it in
when you need it and delete it afterwards.
