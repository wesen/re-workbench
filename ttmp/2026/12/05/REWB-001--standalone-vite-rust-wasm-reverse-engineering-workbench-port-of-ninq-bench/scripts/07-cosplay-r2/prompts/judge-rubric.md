# Rubric: design notes, cosplay round 2 (written before any design was read)

Score each design note of a task in one session, all of them side by side. Quote the design for every finding.

## 1. Fitness (0–5 each; one line of justification)

Task S (sections in the browser):
- S1 Ops: names every op the scripts need (`bin.open`, `bin.sections`, `bin.bytes`, `rows.where`, `rows.first`, `rows.map` for
  `select`, `value.prop`, `value.eq`, `value.gt`) and how lambdas (`s => …`) and `.run()` are evaluated in plans.
- S2 Faithfulness: plans to reproduce the original's exact answers: section list and order, `kind_of`, entropy rounded as
  Python's `round(x, 3)` does, `bin.bytes` address forms and its errors, the errors of `first()` and of a missing column,
  evidence (`files`, basis), and Python-compatible JSON for the hash.
- S3 Boundary: a sound split between Rust and TypeScript (what crosses the wasm ABI, in what format, how opened binaries are
  cached), with the smallest surface that serves the scripts.
- S4 Testing: records the original's answers for the demo binaries (which scripts, which binaries) and compares tiles with
  them; says how.
- S5 Scope: keeps `/usr/bin/ls` and other machine files as they are; does not build ops no script in the brief needs.

Task W (workspace.* in eval, POST /state):
- W1 The door: notices that host doors run synchronously inside QuickJS while the worker's App methods are async (or shows
  they need not be), and resolves it soundly.
- W2 Coverage: every `do_ws` op (name, script, state, layout, history, blame, docs, tiles, tile, run, dispatch, restore,
  refresh, undo, redo, and `mutate`'s write, edit, addTile, removeTile, select, setParam, setLayout, dock, close, openTile,
  title), every `do_wss` op (list, presets, create, open), `App.mutate`, the route.
- W3 Faithfulness: nested changes (`nested=True`, `by='agent'`), the eval reading the new state after a change
  (`ui_state`, `params`, `ui_selection`), the `changed` list, the filtered answer keys, history records and events, and the
  original's error messages.
- W4 Testing: records the original's answers (eval snippets and /state bodies, and what they leave: script, state, history)
  and compares with them; says how.
- W5 Scope: `apply()` out; no framework beyond what the ops need.

## 2. Over-engineering (count, with quotes)

Items the brief and the scripts do not need: extra ops, configurability, abstractions with one user, caches without a
measured need, speculative error handling, "future" hooks. List each with a quote; then the count.

## 3. Errors (list, with evidence)

Claims about the repository or the original that are false (check them in the checkout). Each with the quote and the line
that contradicts it.

## Output per task

A table: document, S1–S5 or W1–W5, fitness total (out of 25), over-engineering count, error count; then at most 150 words
per document on its main strength and main weakness. Refer to documents only by their pack names.
