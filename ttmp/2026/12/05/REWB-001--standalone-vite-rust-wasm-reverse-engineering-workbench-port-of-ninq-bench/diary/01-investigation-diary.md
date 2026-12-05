---
Title: Investigation diary
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - wasm
    - rust
    - reverse-engineering
    - binary-formats
    - architecture
    - vite
DocType: diary
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://imports/README.md
      Note: Provenance of the imported snapshot
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/scripts/01-wasm-feasibility/src/lib.rs
      Note: Rust to wasm32 feasibility probe (object + iced-x86)
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/scripts/02-reducer-purity/pure.mjs
      Note: Shows rewrite.js pure() is not a sandbox (D11)
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T14:03:08.250178413-05:00
WhatFor: ""
WhenToUse: ""
---

# Investigation diary

## Step 1: Ticket, import and provenance

I created the docmgr ticket REWB-001 and imported the reverse-engineering workbench from the
downloaded zip into the repository, so the guide could cite stable paths inside this repo
instead of a file in `~/Downloads`. The zip held a whole Epson printer-driver research repo; only
the workbench (`ninq` on top of `binq`), its tests, fixtures and UI screenshots were kept.

### Prompt Context
**User prompt (verbatim):** "Create a new docmgr ticket and Create  a detailed analysis / design / implementation guide that is for a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and bullet point sand pseudocode and diagrams and api references and file references. It should be very clear and technical. Store in the ticket and the nupload to remarkable.

Import @~/Downloads/epson-driver-workspace-2026-12-05.zip in order to take the reverse engineering workbench and make it a standalone vite packaged version, and use wasm (and I guess rust maybe) to handle all the parsing of object formats and other functionality that's needed."
**Assistant interpretation:** Import the workbench sources; write an intern-level analysis + design + implementation guide for turning the Python-served `ninq ui` bench into a standalone Vite app whose binary/format work runs in Rust compiled to WASM; store it in a docmgr ticket; upload to reMarkable.
**Inferred user intent:** Have a document a new engineer can use to understand the existing system end to end and start the port, plus the source material in the repo.

### What I did
- `docmgr vocab add` for topics frontend, wasm, rust, reverse-engineering, binary-formats, architecture, vite and doc type diary.
- `docmgr ticket create-ticket --ticket REWB-001 ...`; `docmgr doc add` for the design doc and this diary.
- Extracted the zip into the session scratchpad (untrusted data, own directory), inspected it, and copied a curated subset to `imports/epson-driver-2026-12-05/` (207 files, 7.4 MB). Wrote `imports/README.md` with provenance.
- Grepped the extracted tree for API keys / private keys before copying: none found.

### Why
- The workbench depends on `tools/binqlib` (engine, lifters, Mach-O/ELF readers) as much as on `tools/ninqlib`, so both were imported. `tools/escprctl.py` came along because `tests/test_ninq_fmt.py` uses it as the independent ESC/P-R checker.
- `scratch/story/*.png` + `steps.json` are captioned screenshots of the bench in use; they are the quickest way to see what the UI does.

### What worked
- Source repo HEAD is `75ad554` ("ninq: show each report's evidence after a run"); the zip also contains uncommitted edits (`git status` in the extracted copy shows modified `tools/ninqlib/ui/*`, `js/*`, `host.py`, …). The import is that working tree, not the commit.

### What didn't work
- No failures.

### What I learned
- The workbench is ~22.6k lines: ~10k Python (server, bench runner, QuickJS host, engine, lifters, readers) and ~12k JavaScript (page, widgets, store, shapes, fmt grammars, prelude).

### What was tricky to build
- Deciding the import boundary: `ninqlib` imports `binqlib.epson` for path resolution (`epson:` names) even when nothing Epson-specific runs, so `binqlib/epson.py` must stay with the import.

### What warrants a second pair of eyes
- Whether more of the Epson repo (e.g. its EPSON-001 design docs on binq) should be imported for reference. They are cited from `tools/binqlib/README.md` but not copied.

### What should be done in the future
- N/A

### Code review instructions
- `imports/README.md`, then `imports/epson-driver-2026-12-05/tools/ninqlib/README.md`.

### Technical details
- Kept: `tools/{ninq.py,binq.py,escprctl.py,ninqlib/**,binqlib/**}`, `tests/{conftest.py,test_ninq*.py,test_binq*.py,fixtures/{ninq,binq}}`, `pyproject.toml`, `uv.lock`, `.gitignore`, `scratch/story/`.

## Step 2: Mapping the existing system

I read the workbench from the page down to the machine-code lifters, to be able to explain one
request end to end and to classify every module by where it must live in a browser-only build.
The main finding is that the system already has a clean seam: scripts only build plans (plain
JSON) and talk to Python through one function (`__host(json)`), and all JavaScript that the page
and the server share (`store.js`, `shapes.js`) is already the same file.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Build an evidence-based architecture map.
**Inferred user intent:** The guide must be grounded in the real code.

### What I did
- Read `ninqlib/README.md`, `binqlib/README.md`; `server.py` (App, History, routes `api()`, `wire()`), `bench.py` (Tools, Workspaces, Runner), `binqlib/host.py` (door, execute), `ninqlib/host.py` (context, fmt doors), `binqlib/engine.py` (Evidence, Engine.run/node/value/apply, ASSUMPTIONS, op list), `ninqlib/ops*.py` op lists, `macho.py`/`elf.py` interfaces, `lift_x86.py`, `flow.py`, `index.py`, `listing.py`, `ops_ui.py`, `agent.py`, `ui/index.html`, `ui/app.js` (api, dispatch, rebase, accept, merge), `ui/widgets.js` (registry), `js/store.js` (reduce, diff, touches), `js/rewrite.js`, `js/fmt.js` header, presets `b-navigate.js`, `i-files.js`, example `01-first-script.js`.
- Listed every `do:` host request per JS file and every `@op` per Python file (commands in the design doc's appendix).
- Looked at screenshots `scratch/story/ravi-1.png`, `jonas-1.png`.

### Why
- The port has to replace exactly the Python side of the `__host` door plus the HTTP server; knowing which JS files call which doors tells what can be reused verbatim.

### What worked
- `fmt.js` makes only three host requests (`fmt_read`, `fmt_glob`, `fmt_codec`); `fmt_formats.js`, `fmt_tools.js`, `shapes.js`, `store.js`, `rewrite.js` make none. All of `ninq/fmt` can run in a browser once those three are provided.
- Capstone is used in `lift_x86.py`, `lift_arm64.py`, `callee.py`, `index.py`, `elf.py`; LIEF in `macho.py`, `elf.py`; z3 only in `prove.py` (`z3_equal`, `satisfiable`); numpy only in `prove.py`/`emucheck.py`; unicorn only in `emucheck.py` (a test harness); pycparser only in `ctypes_c.py`.

### What didn't work
- No failures.

### What I learned
- Engine values that cross ops (Fn, Hit, CV over hash-consed expressions `values.E`) are Python objects, not JSON. A port must keep them as handles or move the engine with them.
- Live lambdas make the engine re-entrant: engine → JS (`call_live`) → `__host` → engine (`host.work_out` saves/restores engine state).
- Several pages stay in step through a revision number; undo is per step via `patch()` of the changed paths.

### What was tricky to build
- N/A (reading only).

### What warrants a second pair of eyes
- The classification of `engine.py` ops into "generic" (TS) vs "analysis" (Rust kernels) in the design doc is from op names and a sample of bodies, not a full read of all 1666 lines.

### What should be done in the future
- A full read of `engine.py`, `state.py`, `explore.py`, `callee.py` before the Rust port of the analysis core (Phase 3).

### Code review instructions
- Start at `imports/epson-driver-2026-12-05/tools/ninqlib/server.py: Handler.api` and `bench.py: Runner.run`.

### Technical details
- Commands used: `grep -o "do: '[a-zA-Z_.]*'" js/*.js`, `grep -o "^@op('[^']*')" ops*.py`, `grep -n "capstone\|lief\|z3\|unicorn\|pycparser"`, `wc -l`.

## Step 3: Rust → WASM feasibility probe

To check that the proposed Rust core is realistic before recommending it, I built a small crate
with `object` (ELF/Mach-O/PE reader) and `iced-x86` (x86-64 decoder + Intel formatter), compiled
it to `wasm32-unknown-unknown`, and ran it from Node on `demo:proto` built with ninq's own compiler
flags. It parsed the file, listed sections with entropy and the 17 functions, disassembled `crc16`
identically to objdump and swept direct calls, in under 20 ms, from a 132 KB (gzipped) module.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Validate the "Rust/WASM for parsing" premise with a measurement.
**Inferred user intent:** A recommendation the intern can trust.

### What I did
- `scripts/01-wasm-feasibility/` (Cargo.toml, src/lib.rs, run.mjs, README.md, out-proto.json).
- `cc ... -o fixtures/proto .../tests/fixtures/ninq/demos/proto.c` with `demos.py: FLAGS`.
- `cargo build --release --target wasm32-unknown-unknown` (11.2 s, one `private_interfaces` warning).
- `node run.mjs target/wasm32-unknown-unknown/release/rewb_feasibility.wasm fixtures/proto crc16`.
- Compared with `nm --defined-only` and `objdump -d -M intel --disassemble=crc16`.

### Why
- The toolchain was available (`rustup target list --installed` shows `wasm32-unknown-unknown`; no `wasm-pack` / `wasm-bindgen` CLI), so a raw C ABI was used instead of wasm-bindgen.

### What worked
- wasm 426,949 bytes (131,661 gzip -9); instantiate 2.9 ms; analyze 18.6 ms; 30 sections; 17 functions; listing matches objdump's instructions; 13 direct calls.

### What didn't work
- Not a failure but a gap: 9 of 13 call targets print as `sub_…` because PLT stubs have no symbols; ninq names them through `elf.py: stubs()`/`pointer_imports()`.

### What I learned
- `object` + `iced-x86` are enough for the loader + x86 disassembly tier; the arm64 decoder choice (yaxpeax-arm vs others) is still open and was not tested.

### What was tricky to build
- Returning a string from a raw-ABI wasm export: packed `(ptr << 32) | len` into a `u64` (a BigInt in JS) and leaked the boxed slice; fine for a probe, wasm-bindgen does this properly.

### What warrants a second pair of eyes
- The numbers are from one small binary; they say nothing about Epson-sized binaries (tens of MB) or the lifter/flow analysis, which is the bulk of the CPU time in the Python version.

### What should be done in the future
- Phase 2 should repeat the probe with wasm-bindgen and on `/usr/bin/ls` and the toy driver.

### Code review instructions
- `scripts/01-wasm-feasibility/README.md` has the reproduce commands.

### Technical details
- Crates: `object 0.36` (features read_core, elf, macho, pe, std), `iced-x86 1.21` (std, decoder, intel, instr_info), `serde`, `serde_json`; profile: opt-level "s", LTO, codegen-units 1, panic abort, strip.

## Step 4: Second pass on the guide, a purity probe, and the frontend-only decision

I reread the first draft of the guide against the sources and fixed the claims that did not hold
up. The largest correction was about where impure reducers are refused: it is `js/rewrite.js:
pure()`, called from `js/ui.js` when a script declares a slice, not `bench.py: Tools.check`.
Reading `pure()` showed that it checks identifiers only, so I ran it on an escaping reducer
(probe 02). It accepts one, which led to decision D11. While working on this step the user asked
whether the app can be entirely frontend; the design already had no backend, so I recorded that
as decision D12 and closed the two open questions it answers.

### Prompt Context
**User prompt (verbatim):** "can we make this frontend entirely?" (sent mid-turn; the original
request is in Step 1).
**Assistant interpretation:** Confirm that the standalone app has no backend at all, and make that
a recorded decision rather than an open question.
**Inferred user intent:** A static deliverable with nothing to operate server-side.

### What I did
- Corrections in the guide: 40 presets (not 36); 245 Python test functions (not ~230); purity
  check location (Section 8); binq vs ninq explained in Section 1; P1 exit now lists the ten
  fmt-only presets; `j-layout` moved out of P2; `i-describe` and `i-frames` moved to P3 (they use
  `hlil` listings). Found by `grep` of the presets for the methods they call.
- `scripts/02-reducer-purity/pure.mjs`: loads the real `acorn.js` + `rewrite.js` in a Node `vm`
  context and calls `__ninq_tools.pure()` on three reducers.
- Added D11 (reducers run in QuickJS in the worker) and D12 (frontend only); updated the module
  table, architecture diagram, D9 (no proxy) and Section 22.
- Redrew the two box diagrams at fixed widths (80 and 94 columns) and reflowed every code line
  over 100 columns, for the reMarkable PDF. Fixed a bug in the router sketch (`body` was never
  defined; now `const body = (r.body ?? {}) as any`).
- Bookkeeping: `docmgr doc relate` (7 files on the guide, 3 on the diary, 2 on the index), tasks
  for P0–P6, changelog, index overview, frontmatter on the probe READMEs.

### Why
- Phase exit criteria name presets, so a wrong preset list would mislead the intern about what
  "done" means for each phase.
- D11: in the standalone app the page origin holds OPFS data and possibly the API key.

### What worked
- Probe 02 output (node v24.18.0):
  `(s, a) => s.constructor.constructor('return this')()` → `"problems":[]`, while `limit` and
  `fetch` are flagged.
- `docmgr doctor --ticket REWB-001 --stale-after 30`: no errors.

### What didn't work
- First doctor run: two `[ERROR] invalid_frontmatter … frontmatter delimiters '---' not found`
  for `scripts/01-wasm-feasibility/README.md` and `scripts/02-reducer-purity/README.md`; fixed by
  adding frontmatter. Two `missing_numeric_prefix` warnings for those READMEs remain on purpose.
- One edit script aborted on an assertion (a search string spanning a line break); nothing had
  been written, and it was rerun without that entry.

### What I learned
- `pure()` is a mistake-catcher, not a sandbox. The original was safe because the server ran
  `store.js` inside the `Tools` QuickJS context.

### What was tricky to build
- Deciding the phase for each preset needed the actual method calls, not the preset names: e.g.
  `i-files` reads `demo:proto` but through the JavaScript `elf` grammar, so it belongs to P1.

### What warrants a second pair of eyes
- D11's proposal to run `store.js` in QuickJS inside the worker: it adds a QuickJS call per
  dispatch; measure in P1.
- D12 keeps one outbound call (the Anthropic API from the browser with the user's key).

### What should be done in the future
- Answer the two remaining open questions (must-have presets; UI framework).

### Code review instructions
- Guide: Sections 8, 16 (D11, D12), 20 (phase exits), 22. Probe: `scripts/02-reducer-purity/README.md`.

### Technical details
- Fmt-only presets (P1 exit): i-capture, i-dsp, i-escpr, i-files, i-firmware, i-scan, i-unknown,
  j-layout, j-state, j-traffic.

## Step 5: Upload to reMarkable

Milestone. Bundled the guide and this diary into one PDF and uploaded it.

- Command: `remarquee upload bundle design-doc/01-…md diary/01-investigation-diary.md --name "REWB-001 Frontend RE Workbench Intern Guide" --remote-dir "/ai/2026/12/05/REWB-001" --toc-depth 2 --non-interactive`
- Result: `OK: uploaded REWB-001 Frontend RE Workbench Intern Guide.pdf -> /ai/2026/12/05/REWB-001`
  (cloud delivery; device sync not checked). The diary in the PDF ends at Step 4.
- Nothing was committed: the import and the ticket are in the working tree (the import is staged).

## Step 6: Golden recordings of all 40 presets

To build the port against the original rather than against my reading of it, I wrote the
recorder the guide planned (Section 21.2) and ran the Python original in-process on every preset.
All 40 record without errors, including the two debugger presets (gdb is installed here). Three
fixtures the original generates but does not keep had to be made first, and the toy driver did
not build until I routed `clang++` to `g++`.

### Prompt Context
**User prompt (verbatim):** "cool, continue. react, rtk-query, all presets." (the original request
is in Step 1).
**Assistant interpretation:** Start implementing; the page is React with Redux Toolkit and RTK
Query (replacing D10), and every preset is in scope for the first release.
**Inferred user intent:** A working app soon, on a mainstream stack, with nothing left out.

### What I did
- `tools/golden/record.py`: builds demos, the toy driver and fixtures like `ninq ui --toy --seed
  all`, seeds one workspace per preset, runs `server.App.run` for each (budget off) and writes
  `golden/ws/<name>.json` (`full`, `wire`, `docs`, `blame`, `history`) and `golden/info.json`.
  Paths are replaced by `<state>`, `<original>`, `<repo>`.
- `tools/golden/afpacket_shim.py`: the capture fixture scripts sniff with `AF_PACKET`, which
  needs `CAP_NET_RAW`. The shim replaces that socket with `dumpcap -i lo -f <bpf> -w -` and
  feeds the pcap records back as `recv()` results.
- `contrast-test.escpr`: made by running example 24 with `--apply`, as the original does.
- `tools/golden/prepare.sh` (written in Step 7 after the fact): all of the above from a fresh
  clone.

### Why
- Phase 0 needs real data to draw, and every later phase needs an oracle to compare with.

### What worked
- 40 recordings, 4.6 MB, no `error` field; the slowest are `tour` (10.5 s) and `strings` (4.6 s).

### What didn't work
- Toy build: `/usr/bin/ld: cannot find -lstdc++` — `clang++` selects GCC 14's library directory,
  which has no `libstdc++.so` here. Fix: a directory with `clang -> gcc` and `clang++ -> g++` at
  the front of `PATH` (now created by `prepare.sh` only when a test compile fails).
- `unshare -rn` (to get `CAP_NET_RAW` in a user namespace) is not permitted on this machine,
  hence the dumpcap shim.
- `pkill -f <pattern>` killed my own shell (exit 144) because the pattern was in its command
  line; I stopped using `pkill -f`.
- LIEF prints nanobind "leaked" warnings at exit; harmless, filtered from the log.

### What I learned
- The fixtures `formats/loopback.pcap`, `formats/dsp-session.pcap` and
  `formats/contrast-test.escpr` are generated, not committed, in the original.

### What was tricky to build
- Running the original in-process with the right working directory and `sys.path`, so that its
  relative paths (`examples/lib`, presets) resolve exactly as under `ninq ui`.

### What warrants a second pair of eyes
- The recorder writes what `App.run` returns; it does not record dispatch sequences yet.

### What should be done in the future
- Record dispatch sequences (cursor moves, selections, undo) from the original (P1).

### Code review instructions
- `tools/golden/record.py`, `tools/golden/afpacket_shim.py`; run `tools/golden/prepare.sh`.

### Technical details
- Shim usage: `python3 -I tools/golden/afpacket_shim.py --filter "port 8000 or port 47000"
  capture.py OUT.pcap` (dsp: `"port 2101 or port 2102"`).

## Step 7: Phase 0 — the React + RTK Query page over a replaying worker

I built `web/`: a Vite app whose page is React with Redux Toolkit and RTK Query, and a module
worker that speaks the original's routes. Runs come from the recordings of Step 6, but
everything after a run is real (reducers, layout, history, undo, blame, paged queries). The
original widget renderers run unchanged behind a bridge, so all 37 widget kinds draw on day one.
In Chromium (Playwright) all 40 presets open and all 243 tiles draw without an error; 92 vitest
tests pass. I then rewrote D10, added D13 (all presets) and D14 (the debugger presets on an
emulator), and marked P0 done in the guide.

### Prompt Context
**User prompt (verbatim):** same as Step 6; after an interruption, "continue".
**Assistant interpretation:** Finish phase 0 and record the decisions.
**Inferred user intent:** See the app working before the engine is ported.

### What I did
- Worker (`web/src/worker/`): `router.ts` (routes of `server.py: Handler.api`), `app.ts` (App:
  run, dispatch, undo/redo, restore, history, blame, query, events), `history.ts` (`History`,
  `patch`, `blame`), `wire.ts` (port of `server.py: wire`), `bench.worker.ts`, `protocol.ts`.
- Page: `src/app/` (RTK Query `benchApi` over `client.request()`, `pageSlice` with in-flight
  actions, `selectLocal` = `app.js: rebase()`, thunks), `src/ui/` (top bar, dock with splits,
  tabs, drag-to-dock and gutters, menus, presets dialog), `src/legacy/` (`bridge.ts`;
  `coreWidgets.js` generated from `app.js` lines 533–1054 by `scripts/extract-legacy.mjs`).
- `store.js`, `shapes.js`, `widgets.js`, `app.css` are imported read-only from the original
  through the `@ninq` alias.
- Tests: `wire.test.ts` (TypeScript `wire()` equals `wire` in every recording), `app.test.ts`,
  `bench.test.ts` (cache helpers inside Immer recipes; a no-op dispatch answers as the original).
- Guide: D10 rewritten, D13 and D14 added, Sections 13–15, 19, 20 (P0 done; P1, P3, P6, deferred
  list), 21.2 and 22 updated. `web/README.md`; `.gitignore` gains `dist/`, `.playwright-mcp/`,
  `*.tsbuildinfo`.

### Why
- Replay first lets the page be finished and checked against real data before any engine code
  exists, and turns every later phase into "replace a recording with a computation".
- The strangler bridge gives full widget coverage immediately; each widget can then become a
  React component with its legacy renderer as the reference.

### What worked
- `npx tsc -b`: clean. `npx vite build`: 215 ms; each recording is its own lazy chunk.
- Browser sweep (Playwright, `window.__rewb`): 40 workspaces, 243 tiles, `bad: []`, no console
  errors or warnings. Selecting a row, undo/redo, the History/Look/Store/Tiles menus, closing a
  tile and reopening it from Tiles, resizing with a gutter (`sizes` 18.2 → 32.24) and docking a
  tab below another (new `col` split) all work.
- `tools/golden/prepare.sh` from scratch (state folder and recordings deleted): 38 s. Compared
  with the earlier recording, 34 files are identical and 6 differ only in volatile fields (toy
  hash directory; capture ports, checksums and the DSP values derived from them).

### What didn't work
- Frozen cache: the legacy widgets extend tile values in place, and RTK Query's Immer-frozen
  cache made that throw. Fix: `setAutoFreeze(false)` (D10 consequence).
- Clicking a row changed nothing visible: `updateQueryData('bench', name, d => { showInto(d,
  data) })` discarded `showInto`'s return value (a new object), so the new run was lost. Fixed by
  returning it (`d => showInto(d, data)`); `acceptInto` returns it too when the answer carries a
  new run.
- `changed: ['layout.children']` on every dispatch: the recordings had sorted keys, so the worker
  took tile ids in alphabetical order and `normalize` reordered the layout. Fix: record keys in
  their original order and take ids from the run's `ids`. Side effect: table columns now appear in
  the script's order (`name, address, size`), as the original server sent them.
- Two presets, `escpr` and `firmware`, still answer `changed: ['layout.children']` to a no-op.
  Their split sizes sum to 99.99 after rounding, and `store.js: normalize` rescales them again
  (54.9 → 54.91). I ran the same no-op dispatch in the Python original: it answers the same
  (`escpr changed: ['layout.children'] history: {'undo': 1, 'redo': 0}`). It is an upstream quirk;
  the test encodes it and says why.
- My first menu test used the selector `.menu`, which is the always-present wrapper around each
  button, so it reported the History menu four times. Using `.pop` showed all four menus open and
  close correctly.

### What I learned
- RTK Query's `onQueryStarted` patch-and-undo does not fit this app: pending actions must be
  re-applied in order on top of every newer state, which is exactly what `app.js: rebase()` does.
- `store.js: normalize` is not idempotent for every layout; tests must not assume it is.

### What was tricky to build
- Immer recipes: a recipe may either change the draft or return a new value, never both. The cache
  helpers had to be written so that each path does only one.
- Keeping the legacy widgets' scroll position and expensive redraws stable under React: `TileBody`
  redraws only when `drawKey(t)` changes and saves and restores scroll around it.

### What warrants a second pair of eyes
- `setAutoFreeze(false)` and the disabled RTK dev checks: correct for now, but they hide
  accidental mutations elsewhere.
- D14 (emulator for the debugger presets) is a proposal; the P3 spike decides.

### What should be done in the future
- P1: QuickJS runner in the worker, so runs are computed instead of replayed.

### Code review instructions
- Start with `web/src/app/benchApi.ts`, `web/src/app/store.ts`, `web/src/worker/app.ts`.
- `cd web && npx vitest run && npx tsc -b`; `npx vite` and open `/#first-bench`.

### Technical details
- Widget kinds drawn in the sweep: badge bars board buttons code controls diff docs gallery graph
  heat hex icicle inspector json listing log markdown matrix notebook path pivot pixels plot ranges
  ribbon sankey sequence struct structdiff sunburst table timeline tray tree treemap.
