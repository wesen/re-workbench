## Turn 2: revise, then implement

A reviewer read your design note in a clean checkout of your base commit and wrote the review below. Reviewers can be wrong: before you act on a "must change" item, check it against the original (or record what the original does), then follow it or say why not.

---

# Review of your design

## Must change

1. **`runSync` must not run on the bench's own runner from inside an eval.** "`runSync(name, force)` … on the bench's
   own runner) and `lastOrRun` (docs, tiles, tile) use it": that runner's QuickJS context is executing the snippet,
   and `BenchHost.context()` disposes it before a run (`host.ts:311-312`). Probe: QuickJS aborts in `JS_FreeRuntime`,
   then `QuickJSUseAfterFree: Lifetime not alive`. For `tiles`, `tile` and `docs` use your `runNested` (the original:
   `run(name, nested=True)`, `server.py:301, 308, 540` → `248-249`). For `run`, run on a fresh Runner, then copy into
   the eval's host what the original's `Runner.reset` and run leave there (`bench.py:426-431`): original, on `files`,
   `log('before'); workspace.select('x', 1); const r = workspace.run(); log('after'); return r` →
   `logs: ['after'], changed: [], evidence: {basis: 'static', assumes: []}`.
2. **`mutate` async throughout.** "one function that returns a value or a promise … kept in `mutate`": `title`, an
   unknown op or a bad `write` then throw synchronously, so `await expect(app.mutate(...)).rejects` (the style of
   `eval.test.ts:87-92`) fails. Every public App method is async; keep `mutateNested` sync and `mutate` async.
3. **Compare `seq`.** "`ms`, `seq` and history `time` are not compared": `seq` is part of the answers and is
   deterministic on a fresh App (original: a nested dispatch answers `seq: 1`; `addTile` answers
   `{op: 'addTile', seq: 1}`). Drop only `ms` and `time`.

## Cut

- "`dispatchNested`, `afterChangeNested`, `setStateNested` …, `refreshNested`, `mutateNested`" on top of "One body
  per rule": one sync core per job with a `nested` flag, as `server.py` has it, plus thin async wrappers, is less code.

## Framework changes

- "`runNested` builds a `ReplayRunner`" only when already replayed: the original's `workspace.tiles()` on
  `first-bench` computes a 15-row `fns` table on a fresh App; loading the recording in `App.eval` first would cover it.
- "`preview()` in `wire.ts` on `pyjson.dumps`": right.

## Keep

- "Recordings from a fresh state copy per case".
- "`History.list` already keeps `undone: false` and drops `why: null`" (confirmed, `history.ts:41-43`).
- "`'state' in out` is guarded by `typeof out === 'object'`".
- The route tests ("any other method answering `No API …`"), "`do_ws`'s `changed` list", "`apply()` still raises".

---

Now:
1. **Revise.** Add a section "Revision after review" to your design note (at most 300 words): what you accept, what you reject and why, and what changes in the plan.
2. **Implement** the revised design. Keep diary steps as you go, as AGENTS.md says: one per milestone, written when you reach it (in turn 1 every cell's diary was written only at the end). Record failures with the exact command and error text.
3. **Test** against answers recorded from the original: commit the recorder and its recordings with the tests that read them.
4. **Validate** before your last commit: `npx tsc -b` clean, the whole suite (`npx vitest run`) passing.
5. **Commit** on your branch at coherent boundaries (`REWB-001 cosplay-<ID>: …`). Do not push; never `git stash`.

Final message: what you built, the files, your checks with their results, what you left out, and your last commit hash.
