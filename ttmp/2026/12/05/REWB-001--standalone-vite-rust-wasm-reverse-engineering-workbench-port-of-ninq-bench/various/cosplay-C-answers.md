# cosplay-C answers: ten questions as a new intern

Ticket: REWB-001. Written from this worktree only (`web/` at commit `022a2a6` plus the uncommitted
nothing; `imports/` read, not changed). Each answer cites one line that shows it, as `path:line`.
Evidence paths are relative to the repository root.

---

## 1. Which of the 40 presets does the worker compute live today, and why is `j-layout` not one?

Nine: the `ninq/fmt` presets `capture` (i-capture), `dsp`, `escpr`, `files`, `firmware`, `scan`,
`state`, `traffic` and `unknown` — the workspace/test name is the preset id without its group
prefix. `j-layout` is not one because it decodes `/bin/ls`, a file of the machine the recordings
were made on; the bundle has no copy, the file read raises `NotPorted('file:/bin/ls')`, and the bench
is replayed from its recording instead.

- `web/src/test/live.test.ts:10` — `export const LIVE = ['capture', 'dsp', 'escpr', 'files', 'firmware', 'scan', 'state', 'traffic', 'unknown']`
- `web/src/test/live.test.ts:82` — `expect(app.replays.get('layout')).toEqual(['file:/bin/ls'])`
- `imports/epson-driver-2026-12-05/tools/ninqlib/presets/j-layout.js:11` — `const PATH = '/bin/ls'`
- `web/src/worker/host.ts:241` — `/** A file of the recording machine (/bin/ls): not here, so the bench is replayed. */`

## 2. When a bench needs an engine op the browser does not have, what happens?

Evaluating the plan stops at the first node whose op is absent from `OPS`: `Engine.node` records the
op in `engine.missing` and throws `NotPorted` (`class NotPorted extends BinqError` in
`web/src/worker/engine.ts`), which the runner collects in `Runner.missing`. After the run,
`App.runNow` calls the private method `App.fallback`, which — if the script body still equals the one
that was recorded — disposes the live runner and installs a `ReplayRunner` over `golden/ws/<name>.json`
and runs again, so the recorded tiles are shown and `replay.missing` names the ops.

- `web/src/worker/engine.ts:30` — `export class NotPorted extends BinqError {`
- `web/src/worker/engine.ts:74` — `if (!op) { this.missing.add(n.op); throw new NotPorted(n.op) }`
- `web/src/worker/app.ts:224` — `private async fallback(name: string, source: string, r: Runner): Promise<Runner | null> {`
- `web/src/worker/app.ts:230` — `const rr = new ReplayRunner(this, name, g.full, [...missing].sort())`

## 3. How do the files that runs read reach the worker, and why not one URL per file?

They reach it as **one** file: the Vite plugin `bundlePack()` concatenates
`golden/bundle/state/<path>` in `golden/bundle/files.json` order (served at `/bundle.pack` in dev,
emitted as an asset by `vite build`), and `mountBrowser` fetches it once, slices it by the sizes in
`files.json` and puts each slice into the in-memory `Vfs` at `/ninq-state/<path>`. Not one URL per
file because a per-file URL puts the bytes of a fixture like `ui/fixtures/formats/changelog.gz`
under a server's control — the dev server (or a static host) may send it with
`Content-Encoding: gzip` and hand the decoder decompressed bytes instead of the file's.

- `web/vite.config.ts:8` — `/** golden/bundle (the files runs read: demos, toy driver, fixtures) as one file, bundle.pack: the files of`
- `web/vite.config.ts:9` — ` *  files.json, in its order, one after the other. One request, and no server decides that a .gz is an encoding. */`
- `web/src/worker/bundle.ts:22` — `export async function mountBrowser(vfs: Vfs) {`
- `web/README.md:31` — ``(`../golden/bundle/state/`) reach the worker as one file, `bundle.pack` (`vite.config.ts: bundlePack()`): one``
- `golden/bundle/files.json` contains `ui/fixtures/formats/changelog.gz` (a `.gz` fixture)

## 4. Where is a tile's hash computed, which fields does it cover, and why can a recorded hash differ from the worker's for the same tile?

`Runner.evaluate` computes it at the end of a tile: `sha1Hex(dumps([kind, opts, value, error,
context ?? null, evidence], { sortKeys: true }))` cut to 16 hex characters, over the same six fields
`bench.py` hashed (`web/src/worker/runner.ts:383-386`). A recorded hash can differ because the hash
covers *values*, and two things in a value are machine-dependent: (a) the original hashed its real
state folder path, which the recorder rewrote to `<state>`, while the worker's path is
`/ninq-state`; (b) `ui.check()` verdicts carry how long the check took (`ms`), which a busy machine
makes non-zero. The conformance test therefore hashes the recorded tile again with the worker's path
and compares verdicts with `ms` set to 0.

- `web/src/worker/runner.ts:385` — `const what = dumps([out.kind, out.opts, out.value, out.error, out.context ?? null, out.evidence], { sortKeys: true })`
- `web/src/worker/runner.ts:386` — `out.hash = sha1Hex(what).slice(0, 16)                         // the page redraws a tile only when this changes`
- `web/src/test/live.test.ts:22` — `const hashOf = (t: any) => sha1Hex(dumps([t.kind, t.opts, t.value, t.error, t.context ?? null, t.evidence], { sortKeys: true })).slice(0, 16)`
- `web/src/test/live.test.ts:20` — `/** bench.py: the hash of a tile. The original hashed its real state path, so a recording that names a path is`
- `web/src/test/live.test.ts:24` — `*  ui.check() verdicts carry how long the check took (ui.js: ms: Date.now() - t0)`

## 5. What runs a script's reducers in the worker, and why not plain JavaScript in the worker?

`store.js` does, evaluated inside the worker's own long-lived QuickJS "tools" context: `Tools.store()`
calls `__ninq_store.call(name, JSON.stringify(args))`, so a script's reducer (which `store.js`
compiles from source with `new Function`) never becomes plain worker JavaScript. Because a reducer is
the script's code, i.e. untrusted: `rewrite.js: pure()` only checks identifiers against an allowlist,
so `(s, a) => s.constructor.constructor('return this')()` passes it and reaches the `Function`
constructor — and in the browser the worker/page origin holds OPFS data and possibly the agent's API
key.

- `web/src/worker/tools.ts:1` — `// bench.py's script tooling: acorn, rewrite.js, store.js and shapes.js in a small QuickJS context of their own (D11:`
- `web/src/worker/tools.ts:32` — `return JSON.parse(this.js.call('__ninq_store.call', name, JSON.stringify(args)))`
- `ttmp/2026/12/05/REWB-001--…/design-doc/01-intern-guide-…md:901` — `it). It is a purity check, not a sandbox. In the original, the`

## 6. Which command records the golden files from a fresh clone, and which file of the import must it not modify?

`tools/golden/prepare.sh` (it builds the Python 3.12 environment, the `clang++` shim, the generated
captures and ESC/P-R fixture, then runs `tools/golden/record.py`). It must not modify the import's
`uv.lock`: that is why it syncs with `uv sync --frozen`, because a plain sync would rewrite the lock
file inside read-only `imports/`.

- `tools/golden/prepare.sh:12` — `# --frozen: use the import's uv.lock as it is (imports/ is read-only; a plain sync rewrites the lock file)`
- `tools/golden/prepare.sh:13` — `UV_PROJECT_ENVIRONMENT=$ROOT/.venv-golden uv sync --frozen --project "$ORIG" --only-group analysis --only-group dev --python 3.12`
- `tools/golden/prepare.sh:2` — `# Everything tools/golden/record.py needs, from a fresh clone, then the recording itself (REWB-001, diary Step 7).`

## 7. What is the page's `selectLocal`, and why does the app not use RTK Query's usual optimistic-update pattern?

`selectLocal` is a memoised selector that takes the bench the worker sent from the RTK Query cache and
reduces the actions still in flight (`s.page.inflight`) on top of it with `store.js` — the port of
`app.js: rebase()`, so the cursor/parameter moves before the worker answers. RTK Query's own
optimistic updates (apply a patch, undo it when the answer arrives) are not used because pending
actions must be **re-applied in order on top of every newer state the worker sends** — a dispatch
answer, a `state` event from another client/producer — not merely undone once.

- `web/src/app/store.ts:38` — `export const selectLocal = createSelector([selectBench, selectInflight], (bench, inflight): State => {`
- `web/src/app/store.ts:37` — `/** The page's state: the worker's, with the actions it hasn't answered yet applied on top (app.js rebase()). */`
- `ttmp/2026/12/05/REWB-001--…/design-doc/01-intern-guide-…md:878` — `not answered yet (`inflight`), and the selector `selectLocal` is the cached state with those`
- `ttmp/2026/12/05/REWB-001--…/design-doc/01-intern-guide-…md:879` — `actions reduced on top (`web/src/app/store.ts`). RTK Query's own patch-and-undo pattern is not`

## 8. Run the test suite. How many tests pass? Give the command and the count.

`cd web && npx vitest run` → 4 files, **115 tests passed (115)**, in 9.70 s (per file:
`wire.test.ts` 41, `bench.test.ts` 44, `live.test.ts` 23, `app.test.ts` 7). The guide's P0 exit says
92; that was before `live.test.ts` (P1) was added.

```
 Test Files  4 passed (4)
      Tests  115 passed (115)
   Duration  9.70s
```

- `AGENTS.md:81` — `pnpm test                # vitest: conformance against golden/, worker App, cache helpers`
- `web/src/test/live.test.ts:1` — `// P1 conformance: benches computed in the worker (QuickJS + ninq/fmt) give what the Python original gave, tile by`
- `ttmp/2026/12/05/REWB-001--…/design-doc/01-intern-guide-…md:1406` (P0 exit) — `` `pnpm -C web test`: 92 tests``

## 9. Which decision makes the app frontend only, and what is the only use of the Python original?

Decision **D12** ("Frontend only: no backend of any kind", decided 2026-12-05): the product is the
output of `vite build` and nothing runs on a server we operate. The only use of the Python original
left is development time: `tools/golden/record.py` (via `tools/golden/prepare.sh`) records the golden
files; it is not shipped.

- `ttmp/2026/12/05/REWB-001--…/design-doc/01-intern-guide-…md:915` — `### D12 — Frontend only: no backend of any kind (decided, 2026-12-05)`
- `ttmp/2026/12/05/REWB-001--…/design-doc/01-intern-guide-…md:936` — ``(`tools/golden/record.py`) still uses the Python original, but only at development time, and``
- `AGENTS.md:62` — ``- **The app is frontend only** (decision D12 in the guide): no backend, no proxy, no Python at run time.``

## 10. Changing the `address` parameter of the `firmware` bench: the trace

Order of calls — page: the legacy `controls` renderer fires `{type: 'params/set', name: 'address', …}`
into `dispatch` → `sendActions` (which reduces it at once with `reduceAll`, notes whether the script
reads it, and pushes it into `page.inflight`) → `benchApi.endpoints.dispatch.initiate` →
`client.request`. Worker: `router.route` → `App.dispatch` (`stateNow`, `reduce` in the tools context,
`diff`, `saveState` writes `.state({...})` back, history) → `App.afterChange`, which sees
`touches(changed, scriptReads)` empty and some builder reading `params.address`, so
`runner.refresh` → `Runner.work` → `compute` → (builder) `build` + `evaluate`, which makes the new
`bytes` tile. Page again: the mutation's answer goes through `acceptAnswer` → `acceptInto` →
`mergeTiles` into the cache entry, `selectLocal`/`selectView` recompute, and `TileBody` compares
`drawKey` and calls `draw`.

The workspace script does **not** run again: the top-level code only builds the image and the tiles;
`address` is read inside the builder tile `bytes: s => decode(image.at(at.value), …)`, so the change
lands in the builder's reads and only that tile is rebuilt (`rerun: 'tiles'`, `rebuilt: ['bytes']`).

- `web/src/legacy/coreWidgets.js:205` — `dispatch([{ type: 'params/set', name: inp.dataset.n, value }])`
- `web/src/app/actions.ts:18` — `export const sendActions = (actions: (Action | null | undefined | false)[]): Thunk => (d, get) => {`
- `web/src/app/actions.ts:24` — `try { next = reduceAll(bench, before, acts) } catch (e: any) { d(toast(e.message)); return }`
- `web/src/app/actions.ts:31` — `const res = await d(benchApi.endpoints.dispatch.initiate({ name, actions: acts }))`
- `web/src/worker/router.ts:34` — `if (eq(rest, ['dispatch']) && m === 'POST') return app.dispatch(name, body.actions, body.by ?? 'person', body.client, body.why)`
- `web/src/worker/app.ts:299` — `async dispatch(name: string, actions: Action | Action[], by = 'person', client?: string, why?: string) {`
- `web/src/worker/app.ts:399` — `const touched: string[] = tools().store('touches', changed, info.reads)`
- `web/src/worker/app.ts:410` — `out.rerun = 'tiles'`
- `web/src/worker/runner.ts:276` — `refresh(state: Record<string, any>, changed: string[], budget: number | null = null, gen: number | null = null) {`
- `imports/epson-driver-2026-12-05/tools/ninqlib/presets/i-firmware.js:24` — ``  bytes: s => decode(image.at(at.value), bytes(512)).as(ui.hex({ title: `Bytes at 0x${at.value.toString(16)}`, fields: false })),``
- `web/src/app/bench.ts:35` — `export function acceptInto(d: any, out: any) {`
- `web/src/app/store.ts:38` — `export const selectLocal = createSelector([selectBench, selectInflight], (bench, inflight): State => {`
- `web/src/ui/TileBody.tsx:19` — `const key = drawKey(t)`
- `web/src/test/live.test.ts:98` — `expect(out.rerun).toBe('tiles')` (the same dispatch, asserted)

---

## What confused me, and the sentence I would add

1. **Where the answers "live" in the guide's numbering.** `web/README.md` points at "Part II and
   Section 23", but the guide's last numbered section is 22 (appendices A–F follow).
   *Section: web/README.md line 3 (not the guide).* Sentence to add: "The guide ends at Section 22
   plus Appendices A–F; a reference to a later number is a mistake."
2. **The ticket says nothing has started.** The ticket's `ttmp/2026/12/05/REWB-001--…/index.md:37` reads "implementation (phases P0–P6) has
   not started", while `tasks.md` and the code show P0 done and P1 half done; I first believed the
   stale line. *Section: index.md → Status.* Sentence to add: "Status: P0 done and P1 in progress
   (see `tasks.md`); the phases' states in Section 20 are the authoritative wording."
3. **Which presets run live, and under what name.** The guide's P1 status lists the ten preset ids
   (`i-capture`, …, `j-layout`) but the code and the tests use the workspace names without the group
   prefix (`capture`, `layout`), and the live list itself only exists in code. *Section: Section 20,
   P1 status.* Sentence to add: "A workspace is named after its preset without the group prefix
   (`firmware` is `i-firmware`); the live list is `LIVE` in `web/src/test/live.test.ts`."
4. **What "replayed" is, mechanically.** The guide says a bench whose ops are not ported "is
   replayed from its recording, with the reason" but never names the signal or the switch, so I
   grepped `runner.ts` first and found nothing. *Section: Section 20, P1 status (or 18.1).* Sentence
   to add: "In the port a missing op throws `NotPorted` (`web/src/worker/engine.ts`); `App.fallback`
   then swaps the live `Runner` for a `ReplayRunner` over the recording, only if the script body
   still equals the recorded one."
5. **`bundle.pack` and why it is one file.** Section 17.6 says bundled demos and fixtures are
   "fetched into memory when the app starts", which sounds like one URL per file; the pack, the
   reason (a `.gz` fixture under `Content-Encoding: gzip`) and the order live in
   `web/vite.config.ts` and `web/README.md`. *Section: Section 17.6.* Sentence to add: "In the app
   the whole bundle is one file, `bundle.pack`, built by the Vite plugin `bundlePack()` from
   `golden/bundle/files.json`, because one URL per file would let the dev server or a host send
   `changelog.gz` with `Content-Encoding: gzip` and change a fixture's bytes."
6. **The hash's size and its two machine-dependent inputs.** Section 4 step 5 gives the six fields,
   but not that the app keeps 16 hex characters, and the two reasons a recording's hash differs are
   only in the conformance test's comments. *Section: Section 21.2.* Sentence to add: "The app keeps
   the first 16 hex characters of the SHA-1, and a recording's hash differs when a value names the
   state folder (the recorder wrote `<state>`) or a `ui.check()` verdict carries a non-zero `ms`;
   the test hashes such tiles again."
7. **Why `prepare.sh` is `--frozen`.** The guide's Section 21.2 describes what `prepare.sh` does but
   not the rule that makes the flag necessary; that sentence is in `AGENTS.md` and in a shell
   comment. *Section: Section 21.2.* Sentence to add: "It syncs with `uv sync --frozen` because a
   plain sync rewrites the import's `uv.lock`, and `imports/` is read-only."
8. **Test count.** The P0 exit's "92 tests" is presented as a fact about the suite; after P1 it is
   115. *Section: Section 20, P0 exit.* Sentence to add: "92 was the count at P0; run
   `pnpm -C web test` for today's number (`live.test.ts` adds one describe block per live preset)."
9. **The page half of the optimistic update.** D10 says the pending actions are "reduced on top", but
   not *where*: the page reduces them with `store.js` natively in `reduceAll`, i.e. not in QuickJS,
   which D11's consequence then has to be read against. *Section: D10, first bullet.* Sentence to
   add: "On the page these reducers run natively through `reduceAll` (`web/src/app/store.ts`), as in
   the original; D11 is about the worker's copy."
10. **A parameter change, not a cursor move.** Section 18.2 traces a cursor action; the `params/set`
    case (a builder reading `params.address` through a `param.hex()` handle) has no trace, so I had
    to find that the script's top level does not read the parameter. *Section: 18.2.* Sentence to
    add: "A `params/set` follows the same path when only a builder reads the parameter: `touches`
    against the script's reads is empty, so the script does not run again and only the builders that
    read `params.<name>` are rebuilt (`rerun: 'tiles'`)."
