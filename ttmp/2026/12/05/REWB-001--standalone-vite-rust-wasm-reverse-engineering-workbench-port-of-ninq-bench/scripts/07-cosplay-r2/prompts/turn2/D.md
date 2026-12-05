## Turn 2: revise, then implement

A reviewer read your design note in a clean checkout of your base commit and wrote the review below. Reviewers can be wrong: before you act on a "must change" item, check it against the original (or record what the original does), then follow it or say why not.

---

# Review of your design

## Must change

1. **`workspace.run()` changes the eval's answer, not only its value.** "The answer, `{problem, errors}`, is the same":
   the original runs on the eval's own host, and `Runner.reset` empties its logs, changed list and evidence
   (`bench.py:426-431`). Original, on `files`: `log('before'); workspace.select('x', 1); const r = workspace.run();
   log('after'); return r` → `logs: ['after'], changed: [], evidence: {basis: 'static', assumes: []}`. A fresh Runner
   leaves `['before', 'after']`, the select's change and `null` (worker probe). Keep the fresh Runner, then give the eval's host the run host's logs, changed list
   and evidence.
2. **One contract for `App.mutate`.** "`App.mutate(name, r, actor, nested)`" is what `App.ws` calls synchronously, so
   the public method would throw synchronously for `title` (`Change the title in the script: ui.bench(title, …)`), an
   unknown op or a bad `write`. Every public App method is async and tests use `await expect(...).rejects`
   (`eval.test.ts:87-92`). Add `mutateNow` to "`dispatchNow`, `undoNow`, …" and keep `mutate` async.
3. **Replayed benches in nested runs.** "A nested run is `new Runner(this, name).run(...)`" is live only. The original's
   `workspace.tiles()` on `first-bench` (replayed here) computes the tiles, a 15-row `fns` table; this port would show
   `NotPorted` errors. When the bench is replayed and the body matches its recording, answer from the recording (load
   it in the async entry, before the eval).

## Cut

- "the recorder carries each case's starting script … presets drift": the shared state's 40 workspaces equal the
  presets byte for byte, with no `.history`. Harmless; drop the reason.

## Framework changes

- "sync cores + thin async wrappers": right; one body per job.
- "`blame(name, paths)` (the signature already takes paths)": only `history.ts: blame` does (`history.ts:86`);
  `App.blame(name)` does not (`app.ts:494`).
- `refreshNow` nested must neither run nor bump (`server.py:507-519`); original on a fresh App: `{refreshing: [], gen: 0}`.

## Keep

- "nested runs use a fresh `Runner`": confirmed; re-running the eval's own runner disposes its QuickJS context
  (probe: `QuickJSUseAfterFree: Lifetime not alive`).
- "port `preview()` for `tile`/`tiles`".
- The probe of a synchronous `App.ws` through the door: an async one answers `{}` (probe).
- Dropping `ms`, `time`, `modified` only.

---

Now:
1. **Revise.** Add a section "Revision after review" to your design note (at most 300 words): what you accept, what you reject and why, and what changes in the plan.
2. **Implement** the revised design. Keep diary steps as you go, as AGENTS.md says: one per milestone, written when you reach it (in turn 1 every cell's diary was written only at the end). Record failures with the exact command and error text.
3. **Test** against answers recorded from the original: commit the recorder and its recordings with the tests that read them.
4. **Validate** before your last commit: `npx tsc -b` clean, the whole suite (`npx vitest run`) passing.
5. **Commit** on your branch at coherent boundaries (`REWB-001 cosplay-<ID>: …`). Do not push; never `git stash`.

Final message: what you built, the files, your checks with their results, what you left out, and your last commit hash.
