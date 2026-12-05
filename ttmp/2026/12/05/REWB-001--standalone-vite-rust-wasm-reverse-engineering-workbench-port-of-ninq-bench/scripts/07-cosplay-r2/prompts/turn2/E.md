## Turn 2: revise, then implement

A reviewer read your design note in a clean checkout of your base commit and wrote the review below. Reviewers can be wrong: before you act on a "must change" item, check it against the original (or record what the original does), then follow it or say why not.

---

# Review of your design

## Must change

1. **`lastOf` must not run on the eval's runner.** "`lastOf` (`runner.last ?? runNow(name)`)": inside an eval `last` is
   null on a fresh App (`Runner.eval` never sets it, `runner.ts:405-426`), and
   `runNow` re-runs the runner whose QuickJS context is executing the snippet. `BenchHost.context()` disposes it first
   (`host.ts:311-312`). Probe: QuickJS aborts in `JS_FreeRuntime`, then `QuickJSUseAfterFree: Lifetime not alive`.
   `tiles`, `tile` and `docs` need the original's nested run on a fresh Runner (`server.py:301, 308, 540` →
   `run(name, nested=True)`, `server.py:248-249`).
2. **What `workspace.run()` leaves in the eval's answer.** "I run it on a fresh `Runner` seeded with the old `gen`,
   adopt it": the original runs on the eval's own host, and `Runner.reset` empties its logs, changed list and evidence
   (`bench.py:426-431`). Original, on `files`: `log('before'); workspace.select('x', 1); const r = workspace.run();
   log('after'); return r` → `logs: ['after'], changed: [], evidence: {basis: 'static', assumes: []}`; a fresh runner
   gives `['before', 'after']`, the select's change, `null` (worker probe). After the run, give the eval's host the run
   host's logs, changed list and evidence.
3. **`refresh` needs the nested branch.** "a `nested` flag to `dispatch`/`undo`/`restore`/`setState`/`afterChange`"
   leaves out `refresh`: nested, it neither runs nor bumps (`server.py:507-519`); original on a fresh App:
   `{refreshing: [], gen: 0}`. `App.refresh` runs and bumps (`app.ts:517-528`).

## Cut

- Nothing significant.

## Framework changes

- "`runNow(name, force)` is sync; `fallback` reads the golden from the cache": right, and it lets a nested run of a
  replayed bench answer from its recording (the original's `workspace.tiles()` on `first-bench` computes a 15-row
  `fns` table; a live nested run here would show `NotPorted` errors).
- "`blame(name, paths?)`": right; `App.blame` lacks the parameter today (`app.ts:494`).

## Keep

- "Nested semantics": no bump, `r.last = None` instead of a rerun, refresh queued under the current gen, no `resume`
  (all confirmed in `server.py:326-447`).
- "`mutate` … stay async": public `App` methods are async and tests use `.rejects` (`eval.test.ts:87-92`).
- "`App.eval` disposes the eval's old host afterwards".
- "a **fresh copy** of the shared state folder" per case, with short sequences on one app; `seq` compared.

---

Now:
1. **Revise.** Add a section "Revision after review" to your design note (at most 300 words): what you accept, what you reject and why, and what changes in the plan.
2. **Implement** the revised design. Keep diary steps as you go, as AGENTS.md says: one per milestone, written when you reach it (in turn 1 every cell's diary was written only at the end). Record failures with the exact command and error text.
3. **Test** against answers recorded from the original: commit the recorder and its recordings with the tests that read them.
4. **Validate** before your last commit: `npx tsc -b` clean, the whole suite (`npx vitest run`) passing.
5. **Commit** on your branch at coherent boundaries (`REWB-001 cosplay-<ID>: …`). Do not push; never `git stash`.

Final message: what you built, the files, your checks with their results, what you left out, and your last commit hash.
