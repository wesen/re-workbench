## The task: workspace.* in eval(), and POST /state

In the original, a snippet evaluated against a workspace (`eval()`, already ported: `Runner.eval`, `App.eval`) can read and change that workspace and others through `workspace.*` and `workspaces.*`: see `imports/epson-driver-2026-12-05/tools/ninqlib/js/ui.js` ("the workspace, for eval()"). These reach the host as `do_ws` and `do_wss` (`tools/ninqlib/bench.py`, `BenchHost`), which call the App: dispatch, undo, redo, restore, run, tile summaries and values, history, blame, docs, and `App.mutate` for script edits (`write`, `edit`, `addTile`, `removeTile`). The old `/state` API, `POST /api/ws/<name>/state` (`tools/ninqlib/server.py`), changes a workspace through `App.mutate` too. In the worker, `do_ws` and `do_wss` (`web/src/worker/host.ts`) raise "arrives in a later phase", and the route answers with `NOT_YET.state` (`web/src/worker/router.ts`).

Port them: `do_ws`, `do_wss`, `App.mutate`, the route `POST ws/<name>/state`, and what they need in the App. `apply()` stays out of scope.

What is fixed:
- `App.eval(name, code)` answers as the original's eval does for snippets that use `workspace.*` and `workspaces.*`.
- `App.mutate(name, body, actor)` returns what the original's returns, and throws where it raises.
- What a call leaves behind is the original's: the script (`App.workspaces.read(name)`), the state (`App.stateNow(name)`) and the history (`App.history(name, limit).history`).
- The whole suite keeps passing.

## Acceptance

- Your own tests compare with answers you recorded from the original.
- `npx tsc -b` is clean and the whole suite passes.
- A hidden suite runs snippets and `/state` changes of this kind and compares the answers, and what they leave behind, with the original's.

## Now: turn 1, design

Write the design note, at most 800 words: what you will build and in which files; the operations you support; how you will test them against the original (which answers you will record, and how); the significant decisions with their simplest alternative; and what you leave out. Then your diary step, a commit, and stop.

## Your files

- Diary: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/diary/08-diary-cosplay-<ID>.md` (create it with docmgr as AGENTS.md says, then rename it to this name).
- Design note: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/design-doc/08-cosplay-<ID>-design.md` (`docmgr doc add --ticket REWB-001 --doc-type design-doc --title "cosplay-<ID> design"`, then rename it to this name).
