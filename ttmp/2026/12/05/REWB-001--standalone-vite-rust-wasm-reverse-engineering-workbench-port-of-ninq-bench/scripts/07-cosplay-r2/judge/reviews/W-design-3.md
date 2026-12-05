# Review of W-design-3

## Must change

1. **`runLive` must not re-run the eval's runner, and must leave the original's answer.** If "`runLive`" runs
   `this.runner(name)`, it re-runs the runner whose QuickJS context is executing the snippet; `BenchHost.context()`
   disposes it first (`host.ts:311-312`). Probe: QuickJS aborts in `JS_FreeRuntime`, then
   `QuickJSUseAfterFree: Lifetime not alive`. Run on a fresh Runner, then copy into the eval's host what the
   original's `Runner.reset` and run leave there (`bench.py:426-431`): original, on `files`,
   `log('before'); workspace.select('x', 1); const r = workspace.run(); log('after'); return r` →
   `logs: ['after'], changed: [], evidence: {basis: 'static', assumes: []}`.
2. **`tiles`/`tile`/`docs` with no last run.** "use the runner's `last` when the bench has run on the page": on a fresh
   App it has not (`Runner.eval` never sets `last`, `runner.ts:405-426`), and the original then runs nested on a fresh
   Runner (`server.py:301, 308, 540` → `248-249`). Say that `nestedRun` is that path.
3. **One contract for `App.mutate`.** "`App.mutate(name, r, actor, nested)`" is called synchronously from `do_ws`, so
   `title`, an unknown op or a bad `write` would throw synchronously, while every public App method is async and tests
   use `await expect(...).rejects` (`eval.test.ts:87-92`). Keep a sync core; make the public `mutate` async.

## Cut

- "The existing `App.query` is rebased on `tileValue`": not in the brief, and it changes `query` from a run that sets
  `runner.last` (`app.ts:483-486`) to a nested one.

## Framework changes

- "`do_ws`, `do_wss` with the op tables" in `host.ts`: `host.ts:281-289` already forwards to `App.ws`/`App.wss`;
  keeping the tables in the App spares `HostApp` a dozen readers.
- "a golden replay *inside* a nested run" is left out: the original's `workspace.tiles()` on `first-bench` computes a
  15-row `fns` table; here it would show `NotPorted` errors.

## Keep

- "a `do_*` that returns a Promise would answer `{}` silently": confirmed by probe; and "no asyncify" (`qjs.ts:5`).
- "`nested: true` then means, as in Python": no bump, `last = null` instead of a rerun, a refresh enqueued under the
  current gen (`server.py:418-446`).
- The cases: "`edit` (once, zero times, twice)", "`write` (good, unparsable, and `{force: true}`)", "`addTile` (with
  and without `dock`)", `title`, the route's errors.
