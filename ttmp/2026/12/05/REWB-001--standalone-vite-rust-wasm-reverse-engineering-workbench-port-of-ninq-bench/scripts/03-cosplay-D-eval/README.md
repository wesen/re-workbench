---
Title: Probe 03 - what eval() answers in the worker
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - reverse-engineering
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/worker/runner.ts
      Note: Runner.eval, the port of bench.py Runner.eval
ExternalSources: []
Summary: "eval() answers value/logs/changed/evidence, or error/scriptProblem/note; evidence is null for every live snippet"
LastUpdated: 2026-12-05T15:57:00-05:00
WhatFor: "The observations behind web/src/test/eval.test.ts"
WhenToUse: "When changing eval(), do_eval_result or the fmt handle proxies"
---

# cosplay-D: probes of `eval()` in the worker

`eval-probe.test.ts` next to this README was run as `web/src/test/probe.test.ts` (vitest, with `--silent=false`)
and then removed from `web/src/test/`; it is kept here so the observations below can be reproduced. To run it:

```sh
cp <ticket>/scripts/03-cosplay-D-eval/eval-probe.test.ts web/src/test/probe.test.ts
cd web && npx vitest run src/test/probe.test.ts --silent=false
rm web/src/test/probe.test.ts
```

No separate probe was needed for the QuickJS pieces: `web/src/test/live.test.ts` already proves that
`Runner.execute` + `tools().evalBody` work (the live benches run the script through them).

## What the probes showed (observed, not expected)

- `web/src/worker/qjs.ts` `Js#call` throws `JSException` for a snippet that does not parse, and
  `tools().evalBody` turns it into `BinqError('The code does not parse: …')`. So `App.eval` throws for
  unparsable code, as `Runner.eval` does in `bench.py` (it calls `tools().eval_body`, which raises).
- The appended snippet runs in the same async module wrapper as the script, so a snippet error's stack line is
  past the script's last line; `Runner.execute` rewrites that trailing line to `at eval:N` (already ported), and
  the probe confirmed `throw new Error('boom')` on line 1 answers `… at eval:1`.
> **Correction (main agent, 2026-12-05, diary Step 13):** the next item is wrong. The original answers
> `evidence: {basis: 'static', assumes: []}` for a snippet that returns a tile, e.g. `return ui.table({ title: 'T' }).of([{ a: 1 }])`
> on `scan` (`scripts/04-cosplay-r1/results/eval-oracle.json`), and this cell's own port passed that hidden case.

- `evidence` in the eval answer is `null` for every snippet the live benches can evaluate:
  - `file()` (a fmt handle in the *files* workspace) does not even answer: `__ninq_eval_result` reaches
    `Object.values(v)` on the handle proxy, the proxy refuses its internal `result` method, and the answer is
    `{error: "Png has no field or method result.", scriptProblem: …}`. The same JavaScript runs in the original,
    so this is faithful, not a port bug.
  - Queries (`found.select(…)`, `found.where(…)`), decoded values (`file().chunks.count()`), slices
    (`tasks`) and `file().as(ui.hex())` all take the `value:`/`tile:` branches of `do_eval_result`; the
    `plan:` branch (the only one that pushes evidence) needs a binq plan, i.e. an engine op, and no live
    bench's snippet produces one.
- Two evals in a row on the same workspace reuse the host (`Runner.execute` only makes a new host when the
  runner is stale) and answer the same value; `found.run().length` was 9 both times on *scan*.
- A workspace whose script fails (`const x = notDefined`) answers the `note` branch with
  `note: 'The workspace script failed, so this ran without it: ' + problem`, and no `scriptProblem` key;
  a snippet that also fails answers `{error, scriptProblem, logs}` with no `value`, `changed` or `ms`,
  exactly as `bench.py` `Runner.eval` does.
