# Verdict: judge-r1 (blind)

Base: checkout `022a2a6` (branch `judge-r1`). `guide:N` is line N of
`ttmp/2026/12/05/REWB-001--*/design-doc/01-*.md`. Suite at the base: `cd web && npx vitest run` gives
4 files and 115 tests passed (wire 41, bench 44, live 23, app 7). I applied each diff in its own scratch copy, never
in the checkout: impl-1 passes its own 18 eval tests, impl-2 its 13, and `tsc -b` exits 0 for both.

I found no error in the key. Q10's deeper reason (`param.hex` goes through `do_fmt_param`, "declared without
making the script depend on it", `host.ts:278`) checks out.

## Part A: the answer sets

### A1. Scores

| Q | answers-1 | why | answers-2 | why |
|---|---|---|---|---|
| 1 | 1 | nine names, `/bin/ls`, `NotPorted('file:/bin/ls')`, replay; evidence valid | 1 | same, plus the rule for workspace names |
| 2 | 0.5 | NotPorted, `App.fallback`, ReplayRunner, banner, missing ops; but leaves out that the fallback happens only when the script body equals the recording's (`app.ts:228`) | 1 | includes the body condition and `replay.missing`; the banner is only implied ("recorded tiles are shown") |
| 3 | 0.5 | one `bundle.pack`, sliced, gzip reason; leaves out the first reason (the dev server parsed the extensionless `?url` binaries as JS modules, diary l.594–596); its "one size check instead of a hundred" is wrong | 0.5 | correct and well cited (plugin, dev and build, `mountBrowser`); the same `?url` reason is missing |
| 4 | 0.5 | place, fields and the 16 hex digits are right; leaves out the `ui.check` `ms` reason and gets the order of path rewriting and hashing wrong | 1 | both reasons (state path, `ms`) and how the test copes with each |
| 5 | 1 | QuickJS `Tools` context, `TOOL_LIBS`, why (pure() is not a sandbox, OPFS and the key; D11) | 1 | same |
| 6 | 1 | `prepare.sh`, `uv.lock`, `--frozen` | 1 | same |
| 7 | 1 | `selectLocal` = cached state with `inflight` reduced on top; why patch-and-undo does not fit | 1 | same |
| 8 | 1 | `cd web && npx vitest run`, 4 files and 115 tests (verified) | 1 | same, plus per-file counts (verified) |
| 9 | 1 | D12; Python only to record golden files | 1 | same |
| 10 | 1 | the full chain from control to `draw`; no re-run, only builder `bytes` reads `params.address`. Does not name `canRefresh` or the `state` event; 2 citations off | 1 | the chain from `sendActions` to `drawKey`, with the reason shown at `i-firmware.js:24`; skips `bridge.ts` and `onmessage`, and also does not name `canRefresh` or the `state` event |
| **Total** | **8.5 / 10** | | **9.5 / 10** | |

Neither set says why the top-level `param.hex('address')` is not a read (`do_fmt_param`, `host.ts:278`).

### A2. Citations

| | checked | invalid |
|---|---|---|
| answers-1 | 67 | 5: `web/src/worker/bundle.ts:24` (cited for slicing and the total check; it is `fetch(url)`, the check is at 27–28) · `scripts/02-reducer-purity/pure.mjs` (the answers promise repository-relative paths, but this path does not resolve from the root; the file is under the ticket) · `web/src/worker/router.ts:33` (cited as the dispatch route; it is the GET-run branch, dispatch is at 34) · `web/src/worker/app.ts:413` (cited as `r.refresh(...)`; it is the `canRefresh` test, refresh is at 416) · `web/src/worker/workspaces.ts:73` (cited for the seeding; it is the `if (this.files.size) return` guard, the seeding is at 74) |
| answers-2 | 51 | 0. `golden/bundle/files.json` has no line number, but the claim checks out |

### A3. Factual errors

| set | claim | what the repository says |
|---|---|---|
| answers-1 Q3 | "one request is one size check instead of a hundred" | 33 files (`files.json`); `mountWith` still checks every file's size (`bundle.ts:16`) besides the total (27–28). The repo's reasons are the `?url` parsing and gzip (diary l.594–600) |
| answers-1 Q4 | "the recorder rewrote those paths to `<state>` before hashing" | the original hashed the real path (`bench.py:748–749`); the recorder rewrote the recorded values afterwards (`record.py:85`; `live.test.ts:20–21`) |
| answers-1 friction 5 | "nothing says the two together make recorded hashes differ" | `guide:1438–1440` says exactly that |
| answers-1 friction 8 | "115 tests at the end of P1" | P1 is only "first part done" (`guide:1413`) |
| answers-2 friction 6 | the two reasons "are only in the conformance test's comments" | `guide:1438–1441` gives both |

Count: answers-1 has 4 (2 in the answers, 2 in the friction list); answers-2 has 1 (in the friction list).

### A4. Friction lists (usefulness: 0 wrong or useless, 1 minor, 2 useful, 3 important)

| answers-1 item | gap real at 022a2a6? | use | note |
|---|---|---|---|
| 1 preset id vs workspace name | yes (Section 2 has no rule; `actions.ts:90`, `record.py` `split('-',1)`) | 2 | also in the other set |
| 2 NotPorted / ReplayRunner / fallback | yes (neither name appears in the guide) | 3 | also in the other set |
| 3 why `bundle.pack` | yes (`guide:1257` reads as one fetch per file) | 3 | also in the other set |
| 4 the module that runs reducers | partly: `tools.ts` is named at `guide:657`, but the guide says acorn, rewrite.js and shapes.js run "as plain JS", while the code loads all four into QuickJS (`sources.ts:18`, `tools.ts:14`). The proposed sentence corrects that | 2 | only here |
| 5 recorded hashes | no (`guide:1438–1440`) | 1 | also in the other set |
| 6 `--frozen` / `uv.lock` | yes (`guide:1531` says plain "`uv sync`"); the pycparser detail is right (`prepare.sh:14–16`) | 2 | also in the other set |
| 7 page funnel through `sendActions` | partly: `guide:892` names `dispatch(sendActions(...))`, but 18.2 still shows app.js code | 2 | only here |
| 8 test command and count | yes (only P0's 92, `guide:1406`); the sentence's "end of P1" is wrong | 1 | also in the other set |
| **Sum** | 5 real, 2 partly, 1 no | **16** (8 items) | |

| answers-2 item | gap real at 022a2a6? | use | note |
|---|---|---|---|
| 1 README cites "Section 23" | yes (`web/README.md:3`; the guide ends at 22 and Appendix F). The right fix is to correct the README; the proposed sentence only works around it | 1 | only here |
| 2 `index.md:37` says implementation "has not started" | yes; it is stale, and AGENTS.md sends newcomers to index.md first | 3 | only here |
| 3 preset id vs workspace name | yes; but "the live list only exists in code" is overstated (`guide:1422–1425`, 1434) | 2 | also in the other set |
| 4 NotPorted / fallback | yes; the sentence includes the body condition | 3 | also in the other set |
| 5 `bundle.pack` | yes | 3 | also in the other set |
| 6 16 hex digits and the two hash reasons | partly: 16 hex is missing (`guide:252`), the reasons are at 1438–1441 | 1 | also in the other set |
| 7 `--frozen` | yes | 2 | also in the other set |
| 8 test count | yes; "run it for today's number" does not go stale | 1 | also in the other set |
| 9 page reducers run natively (D10) | no: D11 says so (`guide:903`, 907) | 0 | only here |
| 10 a `params/set` trace | yes (18.2 covers only the cursor; nothing says `param.*()` declares without a read) | 2 | only here |
| **Sum** | 8 real, 1 partly, 1 no | **18** (10 items) | |

## Part B: the implementations

### B1. Faithfulness (`bench.py:766–782`, `server.py:923–927`)

The two `Runner.eval` bodies are the same statement for statement. Lines 767–782 map one to one: `read_state` and
the memory merge, the first `execute`, the "script failed" test (`is None` becomes `=== null`, which is safe
because `evalValue` is never `undefined`, `host.ts:296`), the second run with `took` taken from it, and the three
answer shapes with their exact keys. `App.eval` and the route match the server's order: runner, read, overlay,
then event. Both diffs share the same deviations:

| deviation | impl-1 | impl-2 | does it matter? |
|---|---|---|---|
| no `with self.lock` | yes | yes | no: the worker is single-threaded and `Runner.eval` is synchronous |
| the answer is not passed through `wire()` (the server sends `wire(self.api(...))`, `server.py:823`) | yes | yes | little: only a tile-shaped value or a long list in the value would differ |
| a missing `code` evaluates `''` (`String(body.code ?? '')`) where the original fails with KeyError (500); non-string code is coerced | yes | yes | little |
| on a replayed bench `runner(name)` is a `ReplayRunner`; eval runs the script live and answers with the "ran without it" note where the original answers normally (probe on `strings`) | yes | yes | yes, a user-visible divergence. The brief cannot avoid it, but neither diff says so in the code |
| eval leaves unported ops in `host.engine.missing`, which is never cleared, so the next forced run switches a live bench to replay (probe: an eval on `firmware` using `rows.sort` made `replays` = `firmware: ["rows.sort"]`) | yes | yes | yes, a port-only side effect a reviewer should catch |
| `took` kept from the second run | `took = took2` | `took2` used directly | the same |
| `sorted(dict)` vs `Object.keys().sort()` | yes | yes | no (they differ only for astral-plane keys) |

### B2. Tests

| | tests | justified by the original | port-only | brief-only |
|---|---|---|---|---|
| impl-1 | 18 | 17 | 1: "eval() on a bench that needs the engine" asserts the `note` for `strings`; the original runs `c-strings.js` and has no note | 0 |
| impl-2 | 13 | 12 | 0 | 1: `workspace.*` answers "later phase" (the brief asks for this; the original supports `workspace.*`) |

How the expected values are justified: answer keys come from `bench.py:776–782`; the parse error from
`bench.py:82`; the missing workspace from `bench.py:236`; values from the presets and shared `fmt.js` on the same
bundle; `evidence {basis:'static'}` from `binqlib/engine.py:163`; the tile answer `{widget, value:null}` from
`bench.py:379–383`; GET → "No API" from `server.py:928`. impl-1 pins `'boom\n  at broken-bench.js:2'` without a
comment. It is right: the verbatim `rewrite.js` drops the import line, so the snippet's throw sits on line 2
(probe). But it reads like a bug.

Branches of `Runner.eval` that no test covers:
- Both: a failure after the result was set (`evalValue` not null, so the answer is `error` and there is no
  fallback); a snippet error without a trusted line (`first_line` → null, wrongly routed to "script failed"); the
  merged `memory` overlay; a `do_eval_result` plan worked out by the engine, with its evidence; `ms` of the note
  answer.
- impl-1 only: the tile path of `do_eval_result`, and the brief's `workspace.*` refusal.
- impl-2 only: non-null `evidence`, and the throw for a missing workspace.

### B3. Wrong or misleading comments

| impl | comment | problem |
|---|---|---|
| impl-1 | runner.ts: "its last run is left alone" | `last` is untouched, but the runner's JS context and `context.values` are replaced, and `engine.missing` can grow (see B1) |
| impl-1 | test "still answers, and says the script did not run" (`strings`) | presents a port limitation as the specified answer |
| impl-2 | eval.test.ts header: "A script that fails first is reported as scriptProblem, and the code still runs alone" | wrong: when the code then succeeds the answer has `note` and no `scriptProblem` (`bench.py:777`); its own test asserts `not.toHaveProperty('scriptProblem')` |
| impl-2 | app.ts: "on the state as it is now" | imprecise: it is the saved `.state({...})` plus the overlay, not `stateNow()` |

### B4. Scope

Both change exactly `runner.ts`, `app.ts`, `router.ts` and the new `eval.test.ts`. Neither goes beyond the brief,
and neither is over-engineered. Placement differs: impl-1 puts `App.eval` beside `stateNow`, impl-2 beside
`prefetch`.

| | deviations (shared) | tests justified / port-only / brief-only | wrong or misleading comments | scope items |
|---|---|---|---|---|
| impl-1 | 5 (2 that matter) | 17 / 1 / 0 | 2 | 0 |
| impl-2 | 5 (2 that matter) | 12 / 0 / 1 | 2 (1 plainly wrong) | 0 |

## Comparison

**The answer sets.** answers-2 is the more reliable of the two: 9.5 against 8.5, and none of its 51 citations is
invalid, against 5 of answers-1's 67. Where they differ, answers-2 is more precise. It gives the replay condition
(the script body must equal the recording's) and both reasons why a recorded hash can differ. answers-1 covers
more ground, with a 28-citation trace for Q10 and a worked escape example for D11. That breadth costs it two
factual slips in the answers themselves (the size-check reason, the order of hashing and path rewriting) and
several off-by-one citations. Both miss the same key point in Q3 (the dev server parsing `?url` binaries as
modules), and neither explains why `param.hex` is not a script read.

The friction lists mostly agree. Both find the three real holes in the guide (NotPorted and the fallback,
`bundle.pack`, preset versus workspace names) and the missing `--frozen`. Both wrongly claim the hash reasons are
absent: they are in the P1 status. answers-2's unique finds are about entry points: the stale "has not started"
in `index.md` (important) and the README's reference to a Section 23 that does not exist. answers-1's unique find
matters more for the design: the guide's Section 14 diagram contradicts the code about which tool libraries run
in QuickJS, which is exactly what D11 is about. answers-2 also has one useless item (D11 already says page
reducers run natively).

**The implementations.** Their `Runner.eval`, `App.eval` and route are the same and faithful line by line, so
they share every deviation. Two of those matter, and a reviewer should raise both on either diff: eval on a
replayed bench answers differently from the original, and an eval that touches an unported op leaves it in
`engine.missing`, so a live bench falls back to replay on its next forced run. The difference is in the tests.
impl-1 is broader (18 tests: non-null evidence, missing workspace, last-run isolation), but one test makes a
port-only divergence part of the specification. impl-2 is narrower (13 tests) and asserts nothing the original
would contradict. It tests the brief's `workspace.*` requirement and the tile path, but leaves non-null evidence
untested, and its header comment misstates when `scriptProblem` appears. On balance the two are of equal quality.
impl-1's tests do more for a reviewer once the `strings` test is relabelled as a known divergence.
