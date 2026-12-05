## Turn 2: revise, then implement

A reviewer read your design note in a clean checkout of your base commit and wrote the review below. Reviewers can be wrong: before you act on a "must change" item, check it against the original (or record what the original does), then follow it or say why not.

---

# Review of your design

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

---

Now:
1. **Revise.** Add a section "Revision after review" to your design note (at most 300 words): what you accept, what you reject and why, and what changes in the plan.
2. **Implement** the revised design. Keep diary steps as you go, as AGENTS.md says: one per milestone, written when you reach it (in turn 1 every cell's diary was written only at the end). Record failures with the exact command and error text.
3. **Test** against answers recorded from the original: commit the recorder and its recordings with the tests that read them.
4. **Validate** before your last commit: `npx tsc -b` clean, the whole suite (`npx vitest run`) passing.
5. **Commit** on your branch at coherent boundaries (`REWB-001 cosplay-<ID>: …`). Do not push; never `git stash`.

Final message: what you built, the files, your checks with their results, what you left out, and your last commit hash.
