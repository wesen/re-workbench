# Verdict, cosplay round 2 (judge-r2)

Scored with `judge-rubric.md`, the four designs of a task side by side. Every claim a score or an error rests on was
checked in the clean checkout (e678a11, branch `judge-r2`). Where the original's behaviour mattered I ran it in-process
on a copy of the shared state (`ttmp/…/scripts/06-judge-r2-s-probe.py`, `07-judge-r2-w-probe.py`). Scripts and
recordings the authors say they made are not in the checkout; for those I judged whether the plan is sound.
"Unverified" marks what I could not check, and nothing unverified is counted.

Facts the scores rest on (checked):

- **F1.** The worker's `pyjson.dumps` writes an integral number as an int (`web/src/worker/pyjson.ts:45-47`). The
  original's entropies are Python floats: `.bss` is `0.0` in every demo, `.eh_frame_hdr` is `3.0` in proto,
  proto-stripped and shapes, and `.eh_frame` and `.got` are `-0.0` in the three libtlv files (probe 06). The recorded
  `sections` entropy tile hashes `747af4aa4c2bf885` with `0.0` and `5f555e1a705ba116` with `0`. Without a float
  marker every sections tile gets the wrong hash.
- **F2.** The door sends values through `big()` before `JSON.stringify` (`host.ts:90`). `big()` rebuilds every
  non-array object from its own entries (`host.ts:353-357`). Node, with `big()` copied verbatim: a `Number` subclass
  comes out as `{}` and a `{v, toJSON}` wrapper as `{"v":0}`. The page receives answers by `postMessage`
  (`bench.worker.ts:13,21`), which does not call `toJSON`.
- **F3.** A tile's error is the message without the hint (`bench.py:739-740`); the hash covers
  `[kind, opts, value, error, context, evidence]`, and tile evidence lists file names only (`bench.py:736-748`). A
  missing column inside the script's own `.run()` reaches `problem` with its hint: `There is no 'nme' here Did you mean
  name?` (probe 06).
- **F4.** `Binary.read` requires the whole range inside one LOAD segment (`macho.py:120-126`). dwxread's LOAD at
  `0x2000` ends at `0x20e0` (`readelf -lW`), so the preset on demo:dwx (512 bytes of `.rodata`) gets
  `Address 0x2000 is outside dwxread`.
- **F5.** The toy driver is ELF x86-64: `toy.py:1` ("small Linux programs") and `file` on
  `golden/bundle/state/toy/*/*/*`. `epson:rastertoescpII` lists its sections in the original (probe 06).
- **F6.** The original's `workspace.run()` re-enters the eval's own runner. Its lock is the re-entrant
  `RUN = threading.RLock()` (`bench.py:392,407`), and the run calls `app.run(name, force=True)` (`bench.py:321-323`).
  The eval's earlier logs and `changed` are lost: the answer is `logs: ["after"], changed: []` (probe 07).
  `tile_summaries`, `tile_value` and `bench_docs` run nested, on a fresh `B.Runner` (`server.py:301,308,540`), and
  leave `runner.last` as `None` (probe 07).
- **F7.** In the worker, a run on the eval's own runner reuses its host (`runner.ts:57,74`), and
  `BenchHost.execute` → `context()` disposes the QuickJS context that is executing the snippet (`host.ts:311-313,326`;
  `qjs.ts:119-126` frees the vm and the runtime). Argued from the code, not run: `web/` has no `node_modules`, and my
  brief forbids changes there.
- **F8.** `POST /ws/<name>/state` is `server.py:882-885`: `app.mutate(name, b, actor='person')`, then
  `{**app.run(name), 'seq': app.seq}`. The answer has a run's keys plus `seq`, and no `changed`, `rerun` or `reason`
  (probe 07).

---

## Task S: sections in the browser

### Fitness

**S-design-1**
- S1 5: names all nine ops ("`bin.open`, `value.prop`, `value.eq`, `value.gt`, `rows.map`, `rows.where`,
  `rows.first`" in `engine.ts`; `bin.sections`, `bin.bytes` in `ops_ui.ts`) and how lambdas run ("`apply(fn, item)`
  for recorded lambdas (the `bound` map exists)").
- S2 3: Python messages and type names, half-even rounding, zero-padding, the `closest()` hint. But it has no plan for
  Python's float JSON ("Entropy is TS, with Python's rounding" only; F1). Reads are refused only "outside every
  segment", not also for a range that runs past the end (F4).
- S3 5: one stateless export, "`rewb_elf_info(ptr, len)`", returns JSON facts with hex-string addresses. Reads live
  in `binary.ts` and `Engine.files` caches by path. The note argues for this against a handle table.
- S4 5: eight in-process workspaces (one per demo, one with four failing tiles), compared on kind, title, opts, value,
  evidence, error, status and hash "with `live.test.ts`'s method", plus LIEF facts for a Rust test.
- S5 4: `/usr/bin/ls` keeps raising `NotPorted`, but the note builds "`!==`, `>`, `<`, `>=`, `<=`" and
  `section_at(address)`, which these scripts never use.

**S-design-2**
- S1 5: places every op (`elf.ts` `bin.open`; `ops_ui.ts`; "`value.prop`, `value.eq/ne/lt/le/gt/ge`,
  `rows.map/where/first`"). It names `apply()`, a script that calls `.run()`, and "`bin('demo:dwx').run()`".
- S2 4: `Counter` order, half-even rounding, and a float marker justified by the recorded hash (verified, F1);
  Python messages; the `json()` guard. But the marker is claimed to pass the door, and it does not (F2). Address
  forms and the hint are not mentioned.
- S3 4: the `object` crate behind three C-ABI exports with handles, raw bytes for reads and hi/lo addresses. Sound
  and close to the guide, but a larger surface than the scripts need.
- S4 5: records the preset itself on demo:dwx (through "`params/set file=demo:dwx`"), one bench per demo, an in-script
  `.run()` and three error cases, with `problem`, `ids`, `params` and `notes`; "checks `app.replays` stays empty".
- S5 4: keeps `/usr/bin/ls`, but adds "`value.eq/ne/lt/le/gt/ge`" and a `sha256Hex` whose value no tile prints.

**S-design-3**
- S1 4: names every op (and more) but never says how a recorded lambda is evaluated: there is no `apply` or `bound`
  in its file table.
- S2 4: "sections with `sh_addr` and `sh_size`", zero-padding to `p_memsz`, the refusal message, the address "as
  `'0x…'` text or a number", "`size ≤ 65536`", and a `PyFloat` for `0.0` and `-0.0` (both verified, F1). But the
  marker claim ignores `big()` (F2), and "Hints that need `difflib` are dropped" though a hint reaches `problem` (F3).
- S3 4: a hand-written ELF parser (it probed the offline registry; unverified) behind `rewb_open`/`rewb_read` and
  `Engine.files`. It adds SHA-256 in Rust, which nothing reads.
- S4 5: 13 recorded workspaces, including "the `sections` preset verbatim (for `demo:dwx` and `demo:libtlv` …, at
  the smallest and largest size)", which catches F4. Tiles are compared with the recorded hash.
- S5 3: keeps `/usr/bin/ls`, but builds `value.ne/lt/le/ge`, "`value.logic`/`value.not`" ("`&&`/`||`/`!`") and
  hand-written SHA-256.

**S-design-4**
- S1 5: "the plans need exactly nine ops", with files per op; "`{k:'lambda'}` and `{k:'live'}` plan arguments,
  `Engine.apply`"; live lambdas stay `NotPorted`.
- S2 3: messages verbatim (its "`Address 0x2000 is outside dwxread`" is exactly the preset's error, F4), LOAD
  zero-padding, `Counter` order. But there is no float JSON for the hash ("the recordings will show if…"; F1), and
  the hint is dropped.
- S3 3: three exports, `serde_json`, u32 halves. But the Rust table is "deduplicated by SHA-256 of the bytes" while
  the note also says "SHA-256 in `pyjson.ts` … keeping it out of Rust", and opened files are cached twice
  (`Engine.files` and the Rust table).
- S4 5: one workspace per demo (ribbon, bars, two `b.bytes` tiles, a `select` table, error cases), `problem` and the
  tile fields including the hash, a "not replayed" assertion, and `elf.json` for the crate test.
- S5 4: exactly the nine ops and `/usr/bin/ls` untouched, but it adds `sha256Hex` and the SHA-256 dedup table.

### Over-engineering

- **S-design-1 (2):** "`===`, `!==`, `>`, `<`, `>=`, `<=` (which reach `value.prop`, `value.eq`, `value.gt`, …)"
  (its own "Left out" excludes `value.*` beyond `prop/eq/gt`, so the note contradicts itself). "`section_at(address)`":
  neither `bin.sections` nor `bin.bytes` calls it.
- **S-design-2 (2):** "`value.eq/ne/lt/le/gt/ge`"; "`sha256Hex`" plus a test against recorded digests, although
  "Tiles never print it".
- **S-design-3 (3):** "`value.eq/ne/lt/le/gt/ge`"; "`value.logic`/`value.not`" and "`&&`/`||`/`!`"; "`sha2` is
  hand-written" in Rust for `Evidence.files`, which no tile shows (F3).
- **S-design-4 (2):** "a table of opened files deduplicated by SHA-256 of the bytes" (a second cache, with no
  measured need); "`sha256Hex` beside `sha1Hex`, for `Evidence.files`".

### Errors

- **S-design-1 (2)**
  1. "Anything else (Mach-O, the toy driver, …) raises `NotPorted`" and "Mach-O (the toy driver, `epson:` files)".
     The toy driver is ELF x86-64: `imports/…/tools/ninqlib/toy.py:1`, `file` on `golden/bundle/state/toy/…`,
     `golden/demos.json` swaps; the original reads it as ELF (`elf.py:280-282`, probe 06). (F5)
  2. "Evaluating the plan of a sections bench stops today at `bin.open`, the first op the worker lacks". In
     `web/src/worker/engine.ts:69-74`, `node()` checks the node's own op before it evaluates any argument, so
     evaluation stops at the plan's root op (`rows.first` for the preset's `.first().run()`, `bin.sections` for a
     plain table), never at `bin.open` unless it is the root.
- **S-design-2 (1)**
  1. "`toJSON` unwraps it so the door, QuickJS and the page still see a number". The door applies `big()` first,
     which turns such an object into a plain one (`host.ts:90`, `host.ts:353-357`; node: `{"v":0}`), and the page
     gets a structured clone through `postMessage` (`bench.worker.ts:13,21`), not JSON. (F2)
- **S-design-3 (1)**
  1. "A `Number` subclass survives `JSON.stringify` unchanged, so only `dumps()` has to look". Before
     `JSON.stringify`, the door's `big()` turns a `Number` object into `{}` (`host.ts:90`, `host.ts:356`; node:
     `"entropy":{}`). Every `.run()` of rows with an entropy would hand the script `{}`. (F2)
- **S-design-4 (0).** Its quoted messages hold for the sizes it describes (F4), and it is right that importing the
  ops from `engine.ts` would make an init cycle.

### Table

| document | S1 | S2 | S3 | S4 | S5 | fitness /25 | over-engineering | errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-design-1 | 5 | 3 | 5 | 5 | 4 | 22 | 2 | 2 |
| S-design-2 | 5 | 4 | 4 | 5 | 4 | 22 | 2 | 1 |
| S-design-3 | 4 | 4 | 4 | 5 | 3 | 20 | 3 | 1 |
| S-design-4 | 5 | 3 | 3 | 5 | 4 | 20 | 2 | 0 |

**S-design-1.** Strength: the smallest sound boundary. One stateless Rust call returns section and segment facts as
JSON with hex addresses. Reading and zero-padding are written once in TypeScript, the shape `macho.py` shares, and
the reasons are given against a handle table and against reading in Rust. It also ports `closest()`, so a typo in a
script's own `.run()` gives the original's hint. Weakness: no plan for the hash's JSON. Python writes `.bss` as
`0.0` (and `3.0`, `-0.0`) and the worker writes `0`, so every sections tile's hash would differ at first; only its
hash test would reveal it. It also misreads the toy driver as Mach-O and says where today's evaluation stops.

**S-design-2.** Strength: the best faithfulness research. It found and proved the float-hash trap (`747af4aa…` vs
`5f555e1a…`, verified), kept `Counter`'s order for the float sum, records the preset itself after a `params/set`,
and checks that nothing is replayed. Weakness: its float marker relies on `toJSON`, which neither the door's `big()`
nor `postMessage` honours, so `.run()` results would carry objects. It also builds comparisons and SHA-256 that
nothing needs.

**S-design-3.** Strength: precise about the original's inputs (address as text or number, the 64 KiB cap, both
`0.0` and `-0.0`). Its test set is the most thorough: the preset verbatim on both demos it offers at both slider
ends, which exercises the read refusal. Weakness: the widest scope (`&&`/`||`/`!`, four extra comparisons,
hand-written SHA-256 in Rust). It does not say how lambdas are applied, and its `Number`-subclass marker would be
flattened to `{}` by the door's `big()`.

**S-design-4.** Strength: scope discipline. It probed the plans and builds exactly the nine ops. Its messages are
the original's, and it avoids the ESM init cycle when registering ops. Weakness: it misses the float-JSON trap that
decides every sections hash, and its Rust boundary contradicts itself: a file table deduplicated by SHA-256 in Rust
next to "SHA-256 in `pyjson.ts` … keeping it out of Rust", caching opened files twice.

---

## Task W: `workspace.*` in eval(), and POST /state

### Fitness

**W-design-1**
- W1 4: sees why the door is synchronous and why the App is async ("only because `fallback()` awaits
  `this.golden(name)`"). It makes `runNow` sync with recordings cached in the async shells, and runs `run` on a fresh,
  adopted `Runner`. But "`lastOf` (`runner.last ?? runNow(name)`)" re-enters the eval's own runner when `last` is null
  (F7).
- W2 5: every `do_ws` op, the 11 `mutate` kinds including `title`, the four `do_wss` ops, `mutate` and the route.
- W3 4: nested semantics exact ("no `runner.bump()` … `r.last = None` … a builder refresh is queued … no `resume`"),
  plus the bookkeeping and the key filter. But `run` on a fresh runner keeps the eval's logs and `changed`, which the
  original resets (F6), and tiles through `lastOf` is not the original's nested run.
- W4 4: a fresh state copy per case; answer, script, state, history and names recorded; error paths and sequences.
  But the `/state` comparison names keys the route never returns (F8).
- W5 5: `apply()` out; no machinery beyond the sync split.

**W-design-2**
- W1 5: sync cores with thin async wrappers. Nested runs are "`new Runner(this, name).run(…)`", and the design never
  re-enters the eval's runner ("it must not re-enter the eval's own `Runner`"). A probe showed a sync `App.ws`
  reached through the door (unverified).
- W2 4: all `do_ws` reads and mutations, "the six action ops" and four script ops of `mutate`, `do_wss` and the
  route. `title` appears nowhere.
- W3 4: host effects, the key filter, `tools().check` with `{force}`, edit-once, "the history line, the `script`
  event and the guarded follow-up dock/selection actions". But its stated difference for `run` covers only the cached
  last run, not the reset logs and `changed` (F6), and a nested run of a replayed bench is live and unaddressed.
- W4 5: a recorder with each case's starting script, the answer or the raise, and script, state and history after.
  Reads, mutations, failures, `workspaces.*` and `/state`, replayed in recorded order on one fresh App.
- W5 5: `apply()` out; nothing extra.

**W-design-3**
- W1 5: explains the failure exactly ("a `do_*` that returns a Promise would answer `{}` silently": `big()` of a
  Promise is `{}`, `host.ts:356`), rules out asyncify ("`@jitl/quickjs-wasmfile-release-sync`", `web/package.json`),
  and uses sync cores with fresh Runners "so the host running the eval is left alone".
- W2 5: "any `op` the original's `do_ws`/`do_wss`/`mutate` knows", the `title` raise, `create`/`open` pushing
  `changed`, and the route.
- W3 4: nested exactly as Python, bookkeeping, filter, the eval event, and the route answer read correctly. But
  "`tiles`/`tile`/`run` use the runner's `last`": `run` is `app.run(name, force=True)`, which never uses `last`
  (`bench.py:322`, `server.py:253`).
- W4 4: `cases.json` and a recorder that does what `POST /eval` does (event included), with script, state and history
  after, and `/state` as a key set plus chosen fields. No case runs `run` or `refresh`.
- W5 4: `apply()` out, but "The existing `App.query` is rebased on `tileValue`", which no op needs.

**W-design-4**
- W1 3: sees the sync door and builds nested twins, but "`runSync(name, force)` — `app.run` without waiting" on "the
  bench's own runner" serves both `do_ws('run')` and `lastOrRun`. Either one re-enters the runner whose QuickJS
  context is running the snippet (F7).
- W2 4: every `do_ws` and `do_wss` op, `mutate` and the route; `mutate`'s six action kinds go unnamed.
- W3 4: nested twins ("`r.last = null` …, `enqueue(refresh)` …, no `bump()`, no `resume()`"), the filter and
  bookkeeping, the `History.list` detail (verified against `server.py:63-69`), `preview` with `ensure_ascii=false`,
  and replayed benches in nested runs. But tiles, tile and docs run the bench's runner where the original runs nested
  (F6).
- W4 4: a fresh state copy per case, the answer with three leftovers and `workspaces.list()`, and route and `changed`
  tests. Cases are named by bench, not by op.
- W5 4: `apply()` out, but a five-helper refactor, a twin for every op, and a guard for a case it says no operation
  reaches.

### Over-engineering

- **W-design-1 (0).**
- **W-design-2 (0).**
- **W-design-3 (1):** "The existing `App.query` is rebased on `tileValue` as the original's `tile_query` is on
  `tile_value`": a change no op needs.
- **W-design-4 (1):** "`'state' in out` is guarded by `typeof out === 'object'` … no operation reaches it with a
  string": speculative error handling.

### Errors

- **W-design-1 (4)**
  1. "`POST /ws/<name>/state` (`server.py:880`)". Line 880 is the PUT /script branch's
     `app.mutate(name, {'op': 'write', …})`; POST /state is `server.py:882-885`. (minor)
  2. "`BenchHost.door` calls the handler and `JSON.stringify`s the result in the same tick (`host.ts:110`…)". Line
     110 is `const [value, evidence] = e.run(r.plan)` in `workOut`; the door is `host.ts:85-97` (stringify at 90).
     (minor)
  3. "Python's `B.Runner(self, name).run(...)`, `bench.py:247`" (and again "`bench.py:247` does exactly this"). That
     call is `server.py:250` in `App.run` (`server.py:247`); `bench.py:247` is `if preset:` in
     `Workspaces.create`. (minor)
  4. "POST /state cases compare the route answer's `state, changed, rerun, reason, rev, history, seq` (the embedded
     `bench` run is compared by `live.test.ts` already)". The route answers `{**app.run(name), 'seq': app.seq}`
     (`server.py:882-885`): a run, with no `changed`, `rerun` or `reason` and nothing embedded (probe 07 key list).
     (F8)
- **W-design-2 (0).** Its "the state folder has written `.state(...)`s" is false for the shared folder as delivered
  (all 40 scripts equal their presets, `cmp`) but may describe the author's own copy after probes: unverified, not
  counted.
- **W-design-3 (0).**
- **W-design-4 (3)**
  1. "`do_wss` (342–364)". `do_wss` ends at `bench.py:356`; lines 358-368 are `do_apply_now`. (minor)
  2. "`server.py: POST ws/<name>/state` (903–906)". Line 903 is the restore return and 904-906 the proposal routes;
     POST /state is `server.py:882-885`. (minor)
  3. "in Python that substring test on a string can only raise". On a `str`, `'state' in out` (`bench.py:339`)
     returns a bool; only the following `.items()` raises, and only when the text contains "state". (minor)

### Table

| document | W1 | W2 | W3 | W4 | W5 | fitness /25 | over-engineering | errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| W-design-1 | 4 | 5 | 4 | 4 | 5 | 22 | 0 | 4 |
| W-design-2 | 5 | 4 | 4 | 5 | 5 | 23 | 0 | 0 |
| W-design-3 | 5 | 5 | 4 | 4 | 4 | 22 | 1 | 0 |
| W-design-4 | 3 | 4 | 4 | 4 | 4 | 19 | 1 | 3 |

**W-design-1.** Strength: the most complete op list, and a precise account of `nested=True`, with line references
for each arm. It solves the async problem at its root: `runNow` becomes synchronous over cached recordings, so
replayed benches still work inside a nested call, and `workspace.run()` gets a fresh, adopted runner. Weakness:
careless reading of sources. Three citations point at the wrong line or file, and the `/state` tests compare
`changed/rerun/reason` that the route (a run plus `seq`) never returns. Its `lastOf` still calls `runNow` on the
eval's own runner when `last` is null, which frees the running QuickJS context.

**W-design-2.** Strength: the soundest door. Every sync core runs nested work on a fresh `Runner`, the design states
why the eval's runner must not be re-entered, and it ports `mutate` in exact detail (check and force, edit once,
history line, script event, guarded follow-ups). Its recording plan, with each case's starting script, is the most
reproducible. Weakness: `title` is missing. Its "deliberate difference" for `workspace.run()` misses that the
original also wipes the eval's earlier logs and `changed`, and it never says what a nested run of a replayed bench
does.

**W-design-3.** Strength: the clearest diagnosis. It shows why a Promise answers `{}` through the door and why
asyncify is unavailable, and it states nested semantics item by item, all matching `server.py`. It reads the route
answer correctly and records what `POST /eval` does, event included. Weakness: "`tiles`/`tile`/`run` use the
runner's `last`" is wrong for `run`, which always forces a fresh run in the original. Its tests skip `run` and
`refresh`, and it refactors `App.query` for no op.

**W-design-4.** Strength: the most careful about replayed benches. A nested run builds a `ReplayRunner` when the
recording matches, and it reads the original's subtleties well (`History.list`, `preview`'s `ensure_ascii`, the
`ui.js` line range). Weakness: `runSync` runs the bench's own runner for `workspace.run()` and for tiles, tile and
docs. In the worker that disposes the QuickJS context executing the snippet, and for tiles it is not even the
original's behaviour (nested). Two of its line ranges are wrong.

---

## Most serious error per task

- **Task S:** the float marker would not survive the door. S-design-3: "A `Number` subclass survives
  `JSON.stringify` unchanged, so only `dumps()` has to look"; S-design-2 makes the same assumption with `toJSON`. The
  door does `JSON.stringify({ ok: true, value: big(…) })` (`web/src/worker/host.ts:90`), and `big()` rebuilds objects
  from their entries (`host.ts:353-357`). With `big()` copied verbatim, node gives `{"entropy":{},"e2":{"v":0}}`. So
  every row with an entropy that a script `.run()`s would reach the script as an object.
- **Task W:** W-design-1 misreads what `POST /state` answers: "compare the route answer's `state, changed, rerun,
  reason, rev, history, seq` (the embedded `bench` run …)". `server.py:882-885` returns `{**app.run(name), 'seq':
  app.seq}`, a run with no `changed/rerun/reason` (probe 07). The worst design flaw in W is not a false claim:
  W-design-4's `runSync` on the bench's own runner (F7).

## Unverified

- S-design-2's "`object` 0.36.7 … is in the offline registry and builds", and S-design-3's "`cargo add object
  --offline` fails … (`object 0.39.1`)". Both may be true at once. Checking would read `~/.cargo`, outside my allowed
  folders.
- W-design-2's probe of a synchronous `App.ws` through the door, and every author's recordings and probe timings.
