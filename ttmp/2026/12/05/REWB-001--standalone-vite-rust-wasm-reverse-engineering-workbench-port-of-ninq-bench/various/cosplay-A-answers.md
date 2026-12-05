---
Title: 'New-intern answers: ten questions about the REWB port (cosplay-A)'
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - wasm
    - architecture
    - vite
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/test/live.test.ts
      Note: List of presets computed live, and the replay reasons
    - Path: repo://web/src/worker/app.ts
      Note: App (server.py port), fallback to a replayed bench
    - Path: repo://web/src/worker/runner.ts
      Note: Runner (bench.py port), tile hash, refresh of builders
    - Path: repo://tools/golden/prepare.sh
      Note: Records the golden files from a fresh clone
ExternalSources: []
Summary: Ten questions a new intern asks on day one, answered from the code and the guide, with the line that shows each answer, then what the guide could say to save the time.
WhatFor: Onboarding, and a list of documentation gaps found by using the repository as a newcomer.
WhenToUse: When revising the intern guide, or when a new agent reports being stuck.
LastUpdated: 2026-12-05T16:00:00-05:00
---

# Ten questions as a new intern (cosplay-A)

Rules I used: every answer is from the files in this worktree (no other branch, worktree or agent's
notes); every claim has one `path:line` that shows it. Paths are repository-relative; `guide:NNN` is a line of the
intern guide (`design-doc/01-intern-guide-…md`). Where the guide has the fact, I say which section;
where the code is the only source, I say that too. `scripts/03-cosplay-A-check-citations` prints the
line each citation points at, and reports any that does not resolve.

## 1. Which of the 40 presets does the worker compute live today, and why is `j-layout` not one of them?

Nine: `capture`, `dsp`, `escpr`, `files`, `firmware`, `scan`, `state`, `traffic`, `unknown` — the
presets whose tiles need no engine op, because `ninq/fmt` decodes inside the script that QuickJS
runs in the worker. (`state` is preset `j-state`, `scan` is `i-scan`: a workspace seeded from a
preset is named after it without the group letter.) `j-layout` is replayed because it decodes
`/bin/ls`, a file of the machine the recordings were made on, and the browser has no copy: the host
raises `NotPorted('file:/bin/ls')` and the bench falls back to its recording.

**Evidence:** `web/src/test/live.test.ts:10` (`export const LIVE = ['capture', 'dsp', 'escpr', 'files', 'firmware', 'scan', 'state', 'traffic', 'unknown']`);
`imports/epson-driver-2026-12-05/tools/ninqlib/presets/j-layout.js:11` (`const PATH = '/bin/ls'`);
`web/src/worker/host.ts:243` (a read under `/bin/…` that the bundle lacks → `NotPorted(\`file:${…}\`)`);
`web/src/test/live.test.ts:82` (`expect(app.replays.get('layout')).toEqual(['file:/bin/ls'])`).
Guide: Section 20, P1 status ("nine of the ten presets run from source … `j-layout` reads `/bin/ls`").

## 2. When a bench needs an engine op that the browser does not have, what happens? Name the class that signals it and the method that switches the bench over.

`Engine.node` throws `NotPorted` at the first op that is not in the worker's op table; the runner
records the op name and the app then swaps that workspace's live `Runner` for a `ReplayRunner`
that serves the recorded tiles, keeping the current state — so the bench still works, under the
"Replay" banner, and says which ops are missing. The class is `NotPorted`; the method that switches
the bench over is `App.fallback`.

**Evidence:** `web/src/worker/engine.ts:30` (`export class NotPorted extends BinqError`) and
`web/src/worker/engine.ts:74` (`if (!op) { this.missing.add(n.op); throw new NotPorted(n.op) }`);
`web/src/worker/runner.ts:390` (the runner notes it);
`web/src/worker/app.ts:224` (`private async fallback(...)`) which builds the replacement at
`web/src/worker/app.ts:230` (`new ReplayRunner(this, name, g.full, …)`) and records the reason at
`web/src/worker/app.ts:233`. Guide: D3/17.4 describe the engine, but `NotPorted`/`ReplayRunner` are
only in the code (see the gap list at the end).

## 3. How do the files that runs read (demo binaries, the toy driver, fixtures) reach the worker in the browser, and why not one URL per file?

They arrive as one asset, `bundle.pack`: a Vite plugin concatenates the files of
`golden/bundle/files.json` in order, the worker fetches that one URL and slices it by the sizes in
`files.json` into its in-memory VFS under `/ninq-state/…`, where the paths match the recordings.
One URL per file was rejected because a static server decides `Content-Encoding` from the file
extension (a `.gz` fixture came back already decompressed, which failed the size check) and because
one request is one size check instead of a hundred.

**Evidence:** `web/vite.config.ts:9` ("One request, and no server decides that a .gz is an encoding");
`web/src/worker/bundle.ts:23` (`fetch(new URL(\`${import.meta.env.BASE_URL}bundle.pack\`, …))`);
`web/src/worker/bundle.ts:24,31` (slices by `files.json`, checks the total);
`web/src/worker/vfs.ts:7` (bundle lives under `STATE = '/ninq-state'`).
Guide: Section 17.6 says the bundle is "fetched into memory when the app starts"; the one-file
reason is in `web/vite.config.ts` and diary Step 9.

## 4. Where is a tile's hash computed, which fields does it cover, and why can a recorded hash differ from the worker's for the same tile?

At the end of `Runner.evaluate`, as SHA-1 (first 16 hex digits) of Python-style JSON of
`[kind, opts, value, error, context, evidence]` with sorted keys — the same list `bench.py` hashed,
which is why the worker reimplements Python's `json.dumps` number and string formatting. A recorded
hash can differ because a value can name a path in the state folder (e.g. a stream titled
`/home/…/build/ninq-state/ui/fixtures/formats/proto.hex @ 0x1090`), and the recorder rewrote those
paths to `<state>` before hashing; the conformance test therefore re-hashes such recorded tiles with
the worker's `/ninq-state`.

**Evidence:** `web/src/worker/runner.ts:385` (`const what = dumps([out.kind, out.opts, out.value, out.error, out.context ?? null, out.evidence], { sortKeys: true })`)
and `web/src/worker/runner.ts:386` (`out.hash = sha1Hex(what).slice(0, 16)`);
`imports/epson-driver-2026-12-05/tools/ninqlib/bench.py:749` (the original);
`web/src/worker/pyjson.ts:1-2` (why the JSON text has to match Python's);
`web/src/test/live.test.ts:17-22` (`asRecorded`/`asHere`/`hashOf`: "The original hashed its real
state path, so a recording that names a path is hashed again here with the worker's path").
Guide: Section 4 step 5 and Section 21.2.

## 5. What runs a script's reducers in the worker, and why not plain JavaScript in the worker?

`tools().store('reduce', …)` runs them inside a small, long-lived QuickJS context owned by
`Tools`, which loads acorn, `rewrite.js`, `store.js` and `shapes.js` (`TOOL_LIBS`) — the same four
files `bench.py: Tools` loaded. Not plain worker JavaScript because `store.js: reduce` compiles a
slice's reducer from source with `new Function` and `rewrite.js: pure()` is only a purity check, not
a sandbox: `(s, a) => s.constructor.constructor('return this')()` passes it, and in the worker that
would reach OPFS and the agent's API key (decision D11).

**Evidence:** `web/src/worker/tools.ts:13-14` (a QuickJS `Js` context built from `TOOL_LIBS`),
`web/src/worker/sources.ts:18` (`TOOL_LIBS = [acorn, rewrite, store, shapes]`),
`web/src/worker/app.ts:316` (`state = tools().store('reduce', state, plain, info.slices, …)`),
`scripts/02-reducer-purity/pure.mjs` (the probe that shows the escape). Guide: D11 (line 895).

## 6. Which command records the golden files from a fresh clone, and which file of the import must it not modify?

`tools/golden/prepare.sh` — it builds the Python environment and fixtures, then runs
`tools/golden/record.py`, which writes `golden/info.json` and `golden/ws/<name>.json`. It must not
modify `imports/epson-driver-2026-12-05/uv.lock`: `imports/` is read-only upstream, and a plain
`uv sync` "fixes" the lock/pyproject disagreement by rewriting the lock, so the script syncs with
`uv sync --frozen`.

**Evidence:** `tools/golden/prepare.sh:12` (`# --frozen: use the import's uv.lock as it is (imports/ is read-only; a plain sync rewrites the lock file)`),
`tools/golden/prepare.sh:40` (the recording step). Guide: Section 19 build pipeline and 21.2.

## 7. What is the page's `selectLocal`, and why does the app not use RTK Query's usual optimistic-update pattern?

`selectLocal` is the state the page draws: the worker's cached bench state with the actions the
worker has not answered yet (`page.inflight`) reduced on top, in order — a port of `app.js:
rebase()`. RTK Query's optimistic updates record one patch per request and undo it when the answer
arrives, but here several actions can be in flight and every newer state the worker sends has to
have the still-unanswered actions re-applied on top, in order, which is a re-reduce, not an undo.

**Evidence:** `web/src/app/store.ts:38-42` (`selectLocal`, "the worker's, with the actions it hasn't
answered yet applied on top (app.js rebase())"), `web/src/app/store.ts:31` (`reduceAll`),
`web/src/app/pageSlice.ts:35` (`send` pushes into `inflight`), `web/src/app/actions.ts:27,31-35`
(send at once, send to the worker, `answered()` then merge). Guide: D10 (line 878).

## 8. Run the test suite. How many tests pass? Give the command and the count.

`cd web && npx vitest run` (the same as `pnpm test`) → `Test Files 4 passed (4)`, `Tests 115 passed
(115)`, about 8 s. `npx tsc -b` also exits 0.

**Evidence:** the run, 2026-12-05, in this worktree (`npx vitest run`, start 15:50:56, duration
8.10 s). Guide: Section 20 counts tests per phase (92 at P0).

## 9. Which decision makes the app frontend only (its number in the guide), and what is the only use of the Python original?

D12 ("Frontend only: no backend of any kind"): the product is the output of `vite build`, all
computation in the page, the worker, QuickJS-WASM and Rust-WASM, all state in OPFS; the one
outbound call is the agent talking to the Anthropic Messages API with the user's key. The only use
of the Python original is recording the golden files at development time
(`tools/golden/prepare.sh` → `tools/golden/record.py`, which imports `ninqlib.server.App`); it is not
shipped and does not run alongside the app.

**Evidence:** `guide:915` (`### D12 — Frontend only: no backend of any kind`)
and `guide:936` ("(`tools/golden/record.py`) still uses the Python original, but only at development
time, and is not shipped"); `tools/golden/prepare.sh:2` and `:40`.

## 10. Changing `address` on the `firmware` bench: the path from the dispatch to the new tile, and does the script run again?

Page: the legacy `controls` renderer's `change` listener dispatches `{type: 'params/set', name:
'address', value}` → `bridge.ts: dispatch` → `actions.ts: sendActions`, which reduces the action
locally over `selectLocal`, pushes it into `page.inflight` and calls the RTK Query `dispatch`
mutation → `client.request` → `postMessage`. Worker: `bench.worker.ts: onmessage` → `router.route`
→ `App.dispatch`, which reduces the action with `tools().store('reduce')`, writes the new state back
into the script's `.state({...})` and calls `App.afterChange` → `Runner.refresh` →
`Runner.work(['bytes'])` → `compute` → `build` (`__ninq_build`, which records that this builder read
`params.address`) → `evaluate` (new value, new hash). Page again: the answer goes through
`acceptAnswer` → `acceptInto`/`mergeTiles` into the cache entry, `selectLocal`/`selectView` change,
`TileBody`'s `drawKey` changes and `draw` paints "Bytes at 0x10a0".

The workspace script does **not** run again: `afterChange` first asks whether what changed touches
the script's own reads (`touched`), and `params.address` is read only by the builder tile `bytes`,
so it takes the `rerun: 'tiles'` branch and rebuilds that one builder (`rebuilt: ['bytes']`).

**Evidence:** `web/src/legacy/coreWidgets.js:205` (`dispatch([{ type: 'params/set', … }])`);
`web/src/legacy/bridge.ts:27`; `web/src/app/actions.ts:18,27,31`;
`web/src/app/benchApi.ts:62-63` (`POST ws/<name>/dispatch`); `web/src/app/client.ts:28`;
`web/src/worker/bench.worker.ts:15` (`self.onmessage`); `web/src/worker/router.ts:33`;
`web/src/worker/app.ts:299` (`dispatch`), `:316` (reduce), `:326` (`saveState`), `:397`
(`afterChange`), `:399` (`touched`), `:408` (readers), `:410` (`rerun = 'tiles'`), `:413`
(`r.refresh(...)`); `web/src/worker/runner.ts:276` (`refresh`), `:278` (dirty builders), `:234`
(`compute`), `:219` (`build`), `:328` (`evaluate`), `:385` (hash);
`web/src/app/bench.ts:35` (`acceptInto`), `:8` (`mergeTiles`); `web/src/ui/TileBody.tsx:19`
(`drawKey`), `web/src/legacy/bridge.ts:161` (`draw`).
The test that asserts the last two facts: `web/src/test/live.test.ts:93-100`
(`out.rerun).toBe('tiles')`, `out.rebuilt).toEqual(['bytes'])`, `out.tiles.bytes.title).toBe('Bytes at 0x10a0')`).
Guide: Section 18.2, with `b-navigate`'s `nav.fn` example; the `params.address` case is the same
rule one level down.

---

# What confused me or cost me time, and the sentence that would have helped

Each item: what I looked for, where in the guide a sentence belongs, and the sentence.

1. **Preset file names vs. workspace names.** I read "`j-layout`" in the guide and hunted for a
   workspace called that; the app, the recordings (`golden/ws/layout.json`) and the tests call it
   `layout`. I found the rule only in the code (`web/src/app/actions.ts:90` gives a new workspace
   the preset's name without its group letter; `web/src/worker/workspaces.ts:73` seeds one
   workspace per preset the same way) and by listing `golden/ws/`.
   Guide Section 2 ("The words you need"), after the *workspace* row: *"A workspace seeded from a
   preset is named after the preset without its group letter (`j-layout` → `layout`), and that is
   the name in `golden/ws/<name>.json`, in the tests and in the URL `/#layout`."*

2. **Where the replay switch happens.** Section 17.4/18.1 describe the engine and the opening of a
   bench, but not what happens when an op is missing; `NotPorted` and `ReplayRunner` appear nowhere
   in the guide, so I grepped `NotPorted` to answer question 2.
   Guide Section 17.4, after the "analysis op is a thin wrapper" paragraph: *"While phases land, an
   op that the worker does not have throws `NotPorted` (`web/src/worker/engine.ts`): it is not an
   error and not a script's fault — `App.fallback` (`web/src/worker/app.ts`) replaces the runner
   with a `ReplayRunner` for that bench, so it opens from its recording under the Replay banner and
   `app.replays` says which ops are missing."*

3. **Why the bundle is one file.** Section 17.6 says bundled demos and fixtures "are fetched into
   memory when the app starts", which reads like one fetch per file. The single `bundle.pack` asset
   and the reason for it are only in `web/vite.config.ts` and diary Step 9.
   Guide Section 17.6, after the path-form table: *"The bundle is one asset, `bundle.pack`, built by
   the Vite plugin in `vite.config.ts` and sliced by the sizes in `golden/bundle/files.json`: one
   request, and no static server gets to decide that a `.gz` fixture is a transfer encoding."*

4. **Which module owns the reducers' QuickJS context.** D11 says "run `store.js` in a small
   long-lived QuickJS context, exactly as `bench.py: Tools` does", but the port's module for it
   (`tools.ts`, and `TOOL_LIBS` in `sources.ts`) is not named, so I could not tell whether `host.ts`
   or `tools.ts` ran the reducers.
   Guide Section 17.3, at the end of the host sketch: *"`tools.ts` is that small context: it loads
   acorn, `rewrite.js`, `store.js` and `shapes.js` (`TOOL_LIBS` in `sources.ts`), and every
   `reduce`, `diff`, `touches` and `normalize` in `app.ts` goes through it, one JSON call each."*

5. **How recorded hashes are compared.** Section 4 step 5 gives the hashed fields and Section 21.2
   says the recorder rewrites paths, but nothing says the two together make recorded hashes differ,
   so the `hashOf`/`asHere` helpers in `live.test.ts` looked arbitrary.
   Guide Section 21.2, after "Paths are written as `<state>`, `<original>` and `<repo>`": *"Because a
   tile value can contain such a path, and the hash covers the value, a recording's hash is only
   comparable after the path is rewritten back: the test re-hashes a recorded tile whose values name
   a path with the worker's `/ninq-state`."*

6. **The lock file.** Nothing in the guide says recording touches the import's `uv.lock`; I learned
   it from `AGENTS.md` and from a comment in `prepare.sh`, after wondering why a golden-file command
   could modify read-only code.
   Guide Section 21.2, next to "`tools/golden/prepare.sh` does everything from a fresh clone": *"The
   sync is `uv sync --frozen`: a plain sync rewrites `imports/…/uv.lock`, which upstream code is not
   allowed to be, and the import's lock predates `pycparser` in its own `pyproject.toml`, so the
   script installs that one package separately."*

7. **The page's funnel for a widget's change.** Section 18.2 shows the cursor case as "page: click →
   `dispatch([{type:'nav/goto'}])` → `S.local = Store.reduce(...)`", which is `app.js`'s code; in the
   port the funnel is `bridge.ts: dispatch` → `actions.ts: sendActions`, and I had to read four
   files to find that `sendActions` is what both applies the action and sends it.
   Guide Section 18.2, before the code block: *"Every page-side change, from any legacy widget or
   React control, goes through `bridge.ts: dispatch` → `actions.ts: sendActions`: it reduces the
   action over `selectLocal`, pushes it into `page.inflight` and sends the same actions to the
   worker; nothing writes the bench state directly."*

8. **One place that says how to run the tests and what passes.** Section 20 gives per-phase counts
   (92 at P0) and the diary says 115, but neither says the command and the current number as a fact
   to re-measure.
   Guide Section 21, opening paragraph: *"`cd web && npx vitest run` runs everything (four files,
   115 tests at the end of P1; about 8 seconds), and `npx tsc -b` type-checks the page and the
   worker."*
