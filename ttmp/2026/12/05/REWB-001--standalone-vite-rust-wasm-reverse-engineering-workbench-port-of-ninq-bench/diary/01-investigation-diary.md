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

## Step 8: First commits, AGENTS.md, and keeping the import pristine

Until now nothing was committed (only the import was staged). The user asked for commits at
intervals and a mandatory diary for every agent, modelled on the AGENTS.md of a sibling repository.
I wrote `AGENTS.md` for this repository and split the work so far into four commits on a new branch
`rewb-001/standalone-port`: the import, the ticket docs, the golden recordings, and P0. Phase 1's
files (QuickJS runner, still untested) stay out of the commits until they are validated.

On the way, three things were wrong with what was about to be committed. A previous `uv sync` had
rewritten the import's `uv.lock`, the bundled `crash.ips` fixture contained an absolute path to my
home folder, and git was about to convert CRLF line endings in two fixture files the decoders read
byte for byte. All three are fixed before the commits.

### Prompt Context
**User prompt (verbatim):** "commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill) btw. backfill diary if necesary and you haven't written one yet. Subagents also should commit their own diary. In fact copy AGENTS.md from @../2026-12-04--gb-riscv32/ (I think that is explained in more detail in there)"
(sent mid-turn, while writing `web/src/worker/host.ts`). Earlier in the same stretch, also mid-turn:
"when done, run some cosplay testing where you use pi lunaroute deepseek-4.1-flash low/high matrix to test if the agents can get their work done. Look for playbook on how to do that in ~/code/wesen/go-go-golems/go-go-parc/Research/playbooks (I think that's where there's a write up)"
(handled after P1; see a later step).
**Assistant interpretation:** Commit the work so far in coherent pieces, keep committing at
boundaries, keep this diary in the detailed format, and give the repository an AGENTS.md that makes
diaries mandatory (subagents included, each committing its own).
**Inferred user intent:** A reviewable history and a written trail that other agents (and the
cosplay subagents) follow without being told.
**Commit (code):** 0ce1d58 — "REWB-001: import the ninq bench snapshot (epson-driver-workspace-2026-12-05.zip)";
d4621f5 — "REWB-001: ticket, intern guide, diary and AGENTS.md";
71256b7 — "REWB-001: golden recordings of the Python original (40 presets) and their recorder";
09cd60a — "REWB-001 P0: React + RTK Query page over a bench worker that replays the recordings"

### What I did
- Read `../2026-12-04--gb-riscv32/AGENTS.md` (85 lines): mandatory diary, per-subagent diary files,
  the step format, repository rules, hardware rules. Wrote this repository's `AGENTS.md` with the
  same diary section (paths under `REWB-001--*/diary/`, `docmgr doc add --doc-type diary`), a line
  that subagents commit their own diary, and rules for this repository: `imports/` read-only (also
  when running it), frontend only (D12), golden files are recordings, untrusted input, what not to
  commit, how to run the app, and how subagents test the guide/app (Pi + LunaRoute playbooks).
- `git checkout -- imports/epson-driver-2026-12-05/uv.lock` (the staged original), and
  `tools/golden/prepare.sh` now syncs with `uv sync --frozen`.
- `bundle()` in `tools/golden/record.py` replaces the state folder's absolute path in bundled files
  with `/ninq-state` (the worker's path for it; `VIRTUAL_STATE`), and records the rewritten size.
  Re-ran `record.py --bundle-only`.
- `.gitattributes`: `golden/bundle/** -text`, re-added the bundle, amended the golden commit.
- Committed P0 from a tree checked in isolation (below).

### Why
- `imports/` is the reference the port is compared against; a silently changed lock file is a change
  to upstream nobody asked for.
- A home path in a committed fixture leaks local details and makes the bundle machine-specific.
- `proto.hex` and `proto.srec` are format fixtures with CRLF line ends; normalizing them changes what
  the decoders see and what the recordings were made from.

### What worked
- `git archive $(git write-tree) | tar -x` into the scratchpad, `node_modules` symlinked, gave a
  checkout of exactly the staged P0 tree: `npx tsc -b` exit 0, `npx vitest run` 3 files, 92 tests
  passed.
- After `.gitattributes`: `cmp <(git show HEAD:golden/bundle/state/ui/fixtures/formats/proto.hex) …`
  reports identical bytes, and the committed blob still contains `\r`.
- `grep -rl /home/manuel golden` finds nothing after the re-bundle; `crash.ips` now says
  `"path": "/ninq-state/toy/aa735d6cbed0/13.51/rastertoescpII`.

### What didn't work
- `uv sync --frozen … --only-group analysis --only-group dev` printed
  `Uninstalled 1 package in 0.62ms` / ` - pycparser==3.12`: the import's `uv.lock` predates
  `pycparser>=2.22` in its `pyproject.toml` (the lock's `analysis` group lists capstone, lief,
  numpy, quickjs, unicorn, z3-solver only). `prepare.sh` now installs it separately:
  `uv pip install --python "$ROOT/.venv-golden" pycparser==3.12` (the version the recordings used).
- My first attempt to unstage the P1 files used `git reset -q $WIP` with a space-separated variable;
  zsh does not split words, so git saw one path and answered
  `fatal: ambiguous argument 'web/src/worker/qjs.ts web/src/worker/pyjson.ts …': unknown revision or path not in the working tree.`
  The isolated check that followed therefore included the P1 files. Redone with the paths written
  out; the second isolated check had only P0's worker files (app, bench.worker, history, protocol,
  router, wire).
- `git add golden` warned `in the working copy of 'golden/bundle/state/ui/fixtures/formats/proto.hex', CRLF will be replaced by LF`
  (core.autocrlf is `input`); fixed with `.gitattributes` as above.

### What I learned
- The import's lock file and pyproject.toml disagree; any non-frozen `uv sync` "fixes" that by
  rewriting the lock (revision 3, upload times).
- In zsh, `$VAR` with spaces is one argument; use arrays or write paths out.

### What was tricky to build
N/A

### What warrants a second pair of eyes
- `AGENTS.md` repository rules: they encode decisions (D12, golden files as the oracle) that a
  reviewer may want worded differently.
- The amended golden commit (71256b7) replaced the one made before `.gitattributes`; the branch
  was never pushed, so nothing else refers to the old hash.

### What should be done in the future
- Keep P1's files out of commits until `tsc` and the golden comparison pass.

### Code review instructions
- `git log --stat rewb-001/standalone-port`; `AGENTS.md`; `tools/golden/prepare.sh`;
  `tools/golden/record.py: bundle()`; `.gitattributes`.

### Technical details
- Branch: `rewb-001/standalone-port` off `main` (c85709c).
- Commit sizes: import 8.5 MB (204 files), golden 79 files / 178,420 lines (5.0 MB).

## Step 9: Phase 1 (first part) — scripts run in QuickJS in the worker

The worker no longer only replays. It now ports `bench.py`'s Runner and BenchHost and
`server.py`'s App: a run executes the workspace's script in QuickJS with the same libraries the
original loads (prelude, acorn, rewrite, ninq, ninq/fmt, ui). Builder tiles are built alone with
what they read, each tile is worked out and hashed as `bench.py` does, the state goes back into
the script's `.state({...})`, and a dispatch rebuilds only the builders whose reads changed. A
bench whose tiles need engine ops (none are ported yet), or a file of the machine the recordings
were made on, falls back to its recording and says why.

Outcome: the nine `ninq/fmt` presets that read only bundled files run live and equal the
recordings tile for tile, hash included. `j-layout` reads `/bin/ls` and is replayed, as are the
31 presets that need the engine. On the page, scripts can be edited and saved, and new
workspaces made from presets. 115 tests pass; all 40 workspaces open in Chromium.

### Prompt Context
**User prompt (verbatim):** see Step 6 ("cool, continue. react, rtk-query, all presets.") and
Step 7 ("continue"); commit and diary rules from Step 8.
**Assistant interpretation:** Continue the phase plan: P1 is the QuickJS runner in the worker, with
the fmt presets computed instead of replayed and checked against the recordings.
**Inferred user intent:** A browser-only bench that really runs scripts, proven equal to the
original where it claims to be.
**Commit (code):** 52cef3a — "REWB-001 P1: scripts run in QuickJS in the worker; benches without engine ops are computed live"

### What I did
- New worker modules: `qjs.ts` (QuickJS wrapper with the Python binding's surface), `pyjson.ts`
  (Python-compatible `json.dumps` and sync SHA-1, for tile hashes), `vfs.ts` (files in memory
  below `/ninq-state`, `demo:`/`epson:` names, read roots), `codec.ts` (zlib/deflate/gzip via
  pako's low-level API for exact used-byte counts), `sources.ts` (`?raw` imports of the original
  JavaScript), `tools.ts` (store.js/shapes.js in their own QuickJS context; `.state()` read/write),
  `engine.ts` (Evidence, `NotPorted`, empty op table), `host.ts` (the door), `runner.ts`,
  `workspaces.ts`, `bundle.ts`; `app.ts` rewritten as a port of server.py's App.
- Replay fallback: after a live run, if the engine (or a door handler) raised `NotPorted` and the
  script's body equals the recording's, the workspace gets a `ReplayRunner` (recorded tiles, the
  current state). `app.replays` and `bench.replay.missing` say which ops.
- Files of the recording machine: `vfs.ts: MACHINE_ROOTS` (the recorder's `read` roots plus
  `/bin`, `/sbin`, `/lib64`); `host.ts: machine()` raises `NotPorted('file:<path>')` when a read
  there is not in the bundle.
- Tests: `src/test/live-helpers.ts` (an App that reads the bundle and recordings from disk),
  `src/test/live.test.ts` (conformance), P0's App tests moved onto it.
- Page: `ScriptPanel.tsx` (edit, Ctrl+S, revert), `PresetsDialog.tsx` creates workspaces as
  `app.js` does (free name, preset or blank), the replay banner is per bench.
- Delivery: `bundle.pack` (Vite plugin in `vite.config.ts`), and only the release-sync QuickJS
  variant (`quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync`).

### Why
- Porting Runner/App closely (same names, same order of steps) makes the recordings a fair test:
  any difference is a porting bug, not a design choice.
- Whole-bench replay (instead of per-tile mixing) keeps a bench internally consistent until its
  ops are ported.

### What worked
- A first survey of all 40 workspaces (a throwaway vitest file writing JSON): 10 live, 30
  replayed; 8 of the live ones matched every tile hash at once.
- After the fixes below: `npx vitest run src/test/live.test.ts` → 23 passed; full suite
  `Tests 115 passed (115)`; `npx tsc -b` exit 0; `npx vite build` → `bundle.pack 295.74 kB`, one
  `emscripten-module-*.wasm 503.13 kB`.
- Browser (Playwright, dev server on 5199): firmware runs live (169 ms); typing `0x10a0` in the
  address control gives status `built again: bytes (read params.address)`, the tile becomes
  "Bytes at 0x10a0" with first bytes `f0 50 54 45`, and the script's `.state()` holds it. Saving
  an edited `files` script changes the title and adds a `script` history line; appending
  `throw new Error("broken on purpose")` shows `broken on purpose\n  at files.js:40`, and line 40
  is that line. A sweep of all 40 workspaces: 9 live, 31 replayed with the banner, no tile errors.

### What didn't work
- `layout` first ran live with `problem: Reading /bin/ls is not allowed. Use --allow-read /bin/ls
  at layout.js:20` (the preset hard-codes `const PATH = '/bin/ls'`). Fixed by the machine-file
  fallback above.
- `firmware` matched 7/8: tile `bytes` had equal fields but hash `f4c11a02898c19a8` against the
  recorded `8327e10a0a73378d`. Recomputing the recorded fields in Python gave `b7db2d0d2c62df94`,
  so the original had hashed something else. A probe in the scratchpad
  (`hash_probe.py`, run with `.venv-golden/bin/python -I`) spied on `bench.hashlib.sha1` and
  captured the original's input: the value contains
  `"stream": "/home/…/build/ninq-state/ui/fixtures/formats/proto.hex @ 0x1090"`, which the
  recorder's `dump()` rewrote to `<state>`. The test now hashes such recorded tiles again with
  `/ninq-state`.
- Then `escpr` and `files` failed on `params`/`controls`: `"value": null` missing. Python's
  `self.host.params.get(name, p.get('value'))` always sets the key; my `p.name in h.params ?
  … : p.value` left `undefined`. Fixed with `?? null` in both places in `runner.ts`.
- The dev server answered the bundle's `?url` imports by parsing them as modules:
  `[vite] Internal server error: Failed to parse source for import analysis because the content
  contains invalid JS syntax.` / `File: …/golden/bundle/state/demos/fe9684b7c5a7/proto-stripped`.
  Serving `golden/bundle` as `publicDir` fixed that, but then the worker reported
  `Error: bundle: ui/fixtures/formats/changelog.gz is 23077 bytes, files.json says 7212`:
  `curl -sI …/changelog.gz` showed `Content-Encoding: gzip`, so the browser unzipped it. Replaced
  by one `bundle.pack` (`application/octet-stream`).
- After switching to the release-sync variant one full run failed once:
  `× works out every tile as the original did 15ms` /
  `FAIL src/test/live.test.ts > benches computed in the worker > dsp > works out every tile as the original did`.
  I did not capture the assertion diff; 3 + 8 further full runs passed. Hypothesis from reading
  the code, not from captured output: dsp's `same` tile is a `ui.check()` verdict and
  `ui.js:677` stores `ms: Date.now() - t0`, which is 1 instead of 0 when the machine is busy
  (vitest runs test files in parallel). The test now compares verdicts without `ms` and, when it
  had to remove a non-zero one, checks the hash against our own serialization.
- zsh: `wc -l ../2026-12-04--gb-riscv32/AGENTS.md`-style globbing errors aside, one command used
  `ttmp/2026/12/05/REWB-001*/…` inside a variable without expansion:
  `ugrep: warning: ttmp/2026/12/05/REWB-001*/diary/01-investigation-diary.md: No such file or directory`.
  Use `$(ls …)`.

### What I learned
- The recordings are only as exact as the recorder's rewriting: anything it rewrites (paths) must
  be rewritten back before comparing hashes.
- Some tile values are timing-dependent in the original itself (`ui.check` ms); conformance tests
  have to know them.
- Static servers decide encodings from file extensions; ship binary fixtures under a neutral name.

### What was tricky to build
- Re-entrancy: a builder may read `s.tiles.X`, which computes X inside the same host call
  (`valueNow`), and a live lambda may run another plan meanwhile (`workOut` saves and restores
  the engine's nodes/stack/bound).
- Cancellation without threads: `gen` checks happen between tiles; a `tiles` job does one tile
  and re-queues the rest so requests can come in between (`app.ts: doJob`).
- `body()` must match `bench.py: body()` exactly, or `canRefresh` and the replay check both fail
  silently (they compare bodies).

### What warrants a second pair of eyes
- `host.ts: param()` against `binqlib/host.py: do_param` + ninq's choice override: the order of
  checks decides error messages.
- `ReplayRunner.refresh` returns no tiles: on a replayed bench, a builder's reads changing changes
  nothing on screen (the status says so).
- `App.emit`/`runProducer` are stubs: `feeds/start` on a bench with a producer queues a job that
  does nothing yet.

### What should be done in the future
- P1b tasks: OPFS, `rewb-wasm` with lzma/xz/bzip2, producers, `eval()`/`workspace.*`, recorded
  dispatch sequences (vd3r).
- A small bundled ELF for `j-layout` would need a changed preset; better: let a person drop a file
  into the VFS (later phase).

### Code review instructions
- Start with `web/src/worker/app.ts` (`runNow`, `fallback`, `dispatch`, `afterChange`), then
  `runner.ts` (`run`, `work`, `compute`, `evaluate`), then `host.ts` (`door`, `execute`).
- `cd web && npx tsc -b && npx vitest run`; `npx vite`, open `/#firmware`, change `address`.

### Technical details
- Live presets: capture, dsp, escpr, files, firmware, scan, state, traffic, unknown.
- Replay reasons (examples): first-bench `fn.callees, fn.callers, fn.context, fn.il, rows.map`;
  crash/file-format/protocol `types.declare`; debugger `debug`; layout `file:/bin/ls`.
- Survey timings in Node (vitest), first run per workspace: 98–683 ms (state 683, dsp 662).

## Step 10: Cosplay round 1 — Pi + DeepSeek 4.1 Flash, low and high, on two tasks

The user asked (Step 8) for cosplay testing: cheap agents (Pi with LunaRoute's DeepSeek 4.1 Flash) at
thinking `low` and `high`, to see whether they can get their work done here. I read the three
playbooks in `~/code/wesen/go-go-golems/go-go-parc/Research/playbooks/` (comparing configurations;
the Pi subagents handbook; briefing and launching) and set up a 2 × 2 matrix: two tasks, two
thinking levels, one cell each, blind letters, one worktree per cell from base `022a2a6`, hidden
evaluators written before any cell ran.

The two tasks differ in kind. **E** is an execution task: port `eval()` (`bench.py: Runner.eval`,
the `/eval` route) into the worker; the brief names the files and the fixed surface
(`App.eval(name, code)`), and a hidden suite compares answers with the Python original's. **Q** is
the "intern" cosplay: answer ten factual questions about the system with `path:line` evidence,
and report what in the guide cost time; a hidden answer key scores it.

### Prompt Context
**User prompt (verbatim):** see Step 8 (the cosplay request, quoted there).
**Assistant interpretation:** Run Pi agents on DeepSeek 4.1 Flash at low and high thinking on
realistic work in this repository, following the playbooks, and report whether they manage it.
**Inferred user intent:** Learn whether cheap agents can carry work in this repository (and where
the repository's instructions and guide fail them) before handing them phases.
**Commit (code):** N/A (the experiment's material stays outside the repository until it is scored)

### What I did
- Coordinator folder outside the repository: `/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay/`
  (`prompts/` policy and briefs, `results/` key, oracle and answer key, `scripts/`, `kit/` logs
  and sessions). Worktrees: `/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees/cosplay-r1-{a,b,c,d}`,
  branches `cosplay-r1/{a,b,c,d}`.
- Hidden oracle for E: `scripts/01-record-eval-oracle.py` runs `server.App` in-process on a copy of
  `build/ninq-state` and records 15 cases (`results/eval-oracle.json`): values, logs, a script's
  top-level names (`image.map()`, `at.value`, `same`), a tile (`ui.table().of(...)` →
  `{widget, value}` with evidence), errors with line mapping (`nope\n  at eval:1`,
  `'notDefined' is not defined\n  at eval:3`), a parse error (thrown:
  `The code does not parse: SyntaxError: Unexpected token (1:8)`), the broken-script fallback
  (`note`, `scriptProblem`, both labelled `broken.js:2`), and an unknown workspace (thrown).
- Checked that the hidden suite is reachable: a plain reference port in a throwaway worktree
  (`cosplay-r1/ref`, ~25 lines) passes `Tests 15 passed (15)`; the base fails it (no `App.eval`).
- Answer key for Q: `results/q-answer-key.md`, scoring 1 / 0.5 / 0.
- Policy (`prompts/policy.md`, Pi `--append-system-prompt`): the playbook's standard text, with the
  compiler block replaced by porting rules (follow the original; `imports/` and `golden/` are the
  specification and are not changed).
- Brief: `prompts/r1/common.md` (orientation, AGENTS.md first, diary file
  `02-diary-cosplay-<ID>.md`, repository facts, isolation, final message) plus `E.md` or `Q.md`.
- Key (seeded shuffle, `results/r1-config-key.json`): A = Q high, B = E high, C = Q low, D = E low.
- Launch (`scripts/02-launch-r1.sh`, the kit's `12-launch-pi-round.sh`): `pi -p --no-extensions
  --no-mcp -e <lunaroute extension> --tools read,bash,edit,write --model lunaroute/deepseek-4.1-flash
  --thinking low|high --append-system-prompt policy.md`, 90-minute timeout, started 15:50; skills and
  AGENTS.md context files left on (the diary rules come from AGENTS.md).

### Why
- A task with a hidden oracle and named files is the kind cheap agents are reported to do well
  (briefing playbook §4); the intern questions test the guide and AGENTS.md, which is what a new
  agent actually meets first.
- Low against high on the same model, brief and base isolates the thinking level.

### What worked
- `pnpm install --frozen-lockfile --offline` in a fresh worktree: done in 0.5 s (so the brief's
  command works without network).
- `~/.pi/agent/models-store.json`: deepseek-4.1-flash maps `low` → `low`, `high` → `high` (both real
  levels).

### What didn't work
N/A so far.

### What I learned
- The worker's `GET /ws/<name>/docs` already equals the recording's `docs` for all 40 workspaces
  (a private survey), so a "docs conformance" task would only have been a test to write; I dropped it
  as a cosplay task and will add the test to the suite myself.

### What was tricky to build
- Making the oracle's quirks fair: the original labels the snippet's own error in the broken-script
  fallback as `broken.js:2`; a faithful port reproduces it, and the brief says the original's answer
  is the specification.

### What warrants a second pair of eyes
- One run per cell: differences between low and high are anecdotes, not measurements.

### What should be done in the future
- Score the cells (hidden suite, answer key, AGENTS.md compliance, isolation from transcripts), then
  decide whether to merge the best eval() port.

### Code review instructions
- `/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay/prompts/` and `results/` (after scoring,
  copied into the ticket).

### Technical details
- Base `022a2a6`; worktrees share the main repository's object store; Pi has no sandbox (isolation
  is the brief's line only; checked from the sessions afterwards).

## Step 11: P1b — lzma/xz/bz2 in Rust (rewb-wasm), and a docs conformance test

While the cosplay cells ran, I did task 2ulw: the codecs the original's host gets from CPython
(`lzma.decompress`, `bz2.decompress`, `bz2.compress`; `ninqlib/host.py: do_fmt_codec`) and the
browser lacks. They are now a small Rust crate, `rust/rewb-wasm`, compiled to a plain wasm32 module
with a C ABI, the way probe 01 did it (no wasm-bindgen). The worker loads it once with the App
(`rewb.ts: loadRewb`, `App.ready`) and calls it synchronously from the door, as every door handler
is synchronous. Before that, I added the docs conformance test I had only checked privately in Step
9: `GET /ws/<name>/docs` equals the recording for all 40 workspaces.

### Prompt Context
**User prompt (verbatim):** see Step 3 ("cool, continue. react, rtk-query, all presets.") and Step 8.
**Assistant interpretation:** Continue the phases; P1b's Rust crate is next on the task list.
**Inferred user intent:** A complete port, with the binary analysis in Rust/WASM.
**Commit (code):** 8f42ce7 — "REWB-001: test that every bench's docs (GET /docs) equal the recording's";
23861bd — "REWB-001 P1b: lzma/xz/bz2 codecs in Rust (rust/rewb-wasm, wasm32, C ABI) for fmt_codec"

### What I did
- `tools/golden/record_codecs.py` calls the original's own `NinqHost.do_fmt_codec` (the method, with
  a stand-in `self`) on 38 inputs. Its answers go to `golden/codec.json`, so the error messages are
  the original's too. The inputs:
  - for each of empty, short, repetitive text and noise: decode as .xz, as .xz through `lzma`, as
    .lzma (FORMAT_ALONE) and as .bz2, plus encode with each codec;
  - two concatenated streams (with and without padding);
  - truncated input, garbage, empty input, and a stream followed by junk.
- `rust/rewb-wasm/src/lib.rs`:
  - `rewb_alloc`/`rewb_free`/`rewb_out_ptr`/`rewb_out_len`/`rewb_version`/`rewb_codec`;
  - lzma-rs for .xz and .lzma, and libbz2-rs-sys (through `bzip2` 0.6, its default backend) for bz2;
  - a `cargo test` that reads `golden/codec.json`.
- `rust/build.sh` builds the module and copies it to `web/src/worker/wasm/rewb_wasm.wasm` (committed).
- `web/src/worker/rewb.ts` loads the module and checks its version. `codec.ts` sends lzma/xz/bz2 to
  it, `bench.worker.ts` fetches it via `?url`, and `testApp()` reads it from disk.
- `web/src/test/codec.test.ts`: the 38 vectors through `fmtCodec`, plus a workspace script that
  decodes .xz (two streams), .lzma and .bz2 through `ninq/fmt` → door → Rust.

### Why
- The original's answers are the specification, error text included. Recording them from the
  original's own method was cheaper than reading CPython's and liblzma's sources for every edge case.
- The wasm is committed because the web app should build with `pnpm` alone. `rust/build.sh` and the
  version check keep it honest.

### What worked
- `cargo test --release`: `test result: ok. 1 passed` (all 38 vectors).
- vitest `codec.test.ts`: `Tests 39 passed (39)`. Whole suite: `Test Files 5 passed (5)`, `Tests 155 passed (155)`.
- `vite build` emits `dist/assets/rewb_wasm-D7pvu2Ua.wasm 165.25 kB │ gzip: 58.43 kB` beside the
  503 KB QuickJS module.
- In Chromium (dev server, Playwright), a new workspace decoded a two-stream .bz2, encoded it, and
  decoded it again in the page's worker: tile `{"text": "first stream\nsecond stream\n"}`, 70 ms for
  create + run.
- bz2 encoding gives the same bytes as CPython's `bz2.compress` (libbz2-rs-sys is a faithful port).

### What didn't work
- `bzip2 = { version = "0.6", default-features = false, features = ["libbz2-rs-sys"] }` →
  `package rewb-wasm depends on bzip2 with feature libbz2-rs-sys but bzip2 does not have that feature`
  (0.6 uses `dep:` syntax; the pure-Rust backend is simply the default). Fixed with `bzip2 = "0.6"`.
- First decoder: `"xz" "decode" "two .xz streams": got Err("Corrupt input data")`, also with padding
  and with trailing junk. `lzma_rs::xz_decompress` wants the stream alone: bytes after it are an error.
  Fixed by finding the stream's end first (`xz_stream_end`: the 12-byte footer ends with "YZ" and the
  header's flags, and its CRC32 is checked).

### What I learned
- CPython's `lzma.decompress` decodes stream after stream and stops quietly at data that is not a
  stream, but only after the first one: garbage first is an error, garbage later is ignored. Padding
  between .xz streams ends the decoding too, at the first stream (`two .xz streams with padding` →
  `first stream\n` only). `bz2.decompress` behaves the same way. My first guess (allow padding,
  error on leftover junk) was wrong on both points; the recordings settled it.
- liblzma's FORMAT_AUTO tells .lzma from garbage with a strict header check (properties < 225, a
  dictionary size of 2^n or 2^n + 2^(n−1), size < 2^38 or unknown). `alone_header_ok` copies it,
  so garbage gives "Input format not supported by decoder", as in the original.

### What was tricky to build
- Making a pull-style Rust decoder report how much input it consumed. For .lzma, a `Cursor` used
  as `BufRead` has no read-ahead, so `position()` is exact. For .xz the footer search gives the end.
  For bz2 the low-level `Decompress` reports `total_in`.

### What warrants a second pair of eyes
- `xz_stream_end` picks the first offset whose footer matches its CRC. In principle a footer-shaped
  12 bytes inside compressed data could match: the CRC makes that about 2^-32 per candidate, and the
  decoder would then fail rather than give wrong bytes.
- The decompression limit (`FMT_MAX * 4`) is a browser-side difference: `lzma.decompress` has none.

### What should be done in the future
- Encoding .xz/.lzma: only if an encoder that writes liblzma's bytes turns up (or the original's
  answers stop being the specification for encoders).
- The crate grows into the P2 core (object + iced-x86 from probe 01) behind the same ABI.

### Code review instructions
- Start at `rust/rewb-wasm/src/lib.rs` (`codec_call`, `lzma_decode`, `xz_stream_end`, `bz2_one`), then
  `web/src/worker/rewb.ts` and `codec.ts: fmtCodec`.
- Validate: `rust/build.sh --test`; `cd web && npx vitest run src/test/codec.test.ts`; re-record with
  `.venv-golden/bin/python -I tools/golden/record_codecs.py` (must give the same file).

### Technical details
- Module exports: `memory, rewb_alloc, rewb_free, rewb_out_ptr, rewb_out_len, rewb_version,
  rewb_codec`. It has no imports. Return code 0 means the bytes are in the out buffer; 1 means an
  error message is there.
- Codec ids: lzma 1, xz 2, bz2 3; mode: decode 0, encode 1.

## Step 12: Cosplay round 1 — results, merges, and the guide fixed where the agents stumbled

All four cells finished at 15:58, 4–8 minutes after the start, each with its work committed and a
diary in the AGENTS.md format. Both `eval()` ports (B high, D low) pass the hidden suite, 15/15. The
intern answers score 9.0 (A, high) and 9.5 (C, low) of 10 against the key. Thinking `low` did as well
as `high`; the tasks were too easy to tell the two apart. The full write-up is
`reference/01-cosplay-round-1-pi-deepseek-4-1-flash-low-and-high.md`. I merged B's port and the
answers, and preserved every cell's diary on this branch. The friction the cells reported went into
the guide, the ticket index and the web README.

### Prompt Context
**User prompt (verbatim):** see Step 8 (the cosplay request) and Step 9 ("Subagents also should
commit their own diary").
**Assistant interpretation:** Score the cells, report whether the agents got their work done, and keep
their own records.
**Inferred user intent:** Know whether cheap agents can carry this repository's work, and improve
what they meet first.
**Commit (code):** c73705c — merge of cosplay-B's eval() port; 24e07bc — merge of cosplay-A and
cosplay-C; 42e27ed — cosplay-D's diary and probe

### What I did
- `scripts/04-cosplay-r1/03-score-r1.sh` (written before any cell finished) records each cell's:
  - commits, uncommitted files, changed paths, and anything outside scope;
  - diary sections;
  - for E: tsc, the cell's whole suite, and the hidden suite.
- `04-isolation-r1.sh` runs the kit's Pi extractor, then searches commands and reads for the main
  checkout, the coordinator folder, other worktrees and ref enumeration. All four are clean.
- Scored the two answer files by hand against `results/q-answer-key.md`.
- Merged B with `--no-ff` (c73705c). On main, tsc is clean, the whole suite passes (`Test Files 6
  passed (6)`, `Tests 173 passed (173)`), and so does the hidden suite (`Tests 15 passed (15)`).
- Merged A and C (24e07bc, documents only). Took D's diary and probe without its duplicate code (42e27ed).
- Copied briefs, policy, hidden evaluators, key, scores and session metrics into the ticket's
  `scripts/04-cosplay-r1/`.
- Guide changes, from the cells' friction lists:
  - §2: preset id against workspace name.
  - §17.3: `tools.ts`.
  - §17.4: `NotPorted` → `App.fallback` → `ReplayRunner`.
  - §17.6: `bundle.pack` and both reasons it is one file.
  - §18.2: the page's single path for a change, and the `params/set` case.
  - §20: P0's 92 is a P0 count; P1's "done since" (codecs, eval).
  - §21: how to run the suites.
  - §21.2: the hash, its two differences, and `--frozen`.
- `index.md` status corrected; README's "Section 23" fixed.
- Tasks roml (D11 on the page) and c2gj (round 2).

### Why
- A cell's diary is that agent's record, and AGENTS.md says the subagent commits it. Merging the
  branches (or checking out D's files unchanged) keeps their commits and text as they wrote them.
- The friction lists are the round's most useful output for the repository. Both Q cells
  independently missed the same four facts in the guide.

### What worked
- The brief + AGENTS.md was enough for diary and commit discipline in all four cells, with no
  reminder. Each cell quoted its brief verbatim, used the step format, and recorded its commit hash in
  a later diary commit.
- `pnpm install --frozen-lockfile --offline` in each worktree; no cell needed network beyond the model.
- Cell A wrote a citation checker on its own initiative (`scripts/03-cosplay-A-check-citations`),
  and it caught four of A's own wrong line numbers.

### What didn't work
- My scorer looked for `cosplay-$x-answers.md` with a lower-case letter and reported "answers:
  MISSING" for A and C. The files were there (`cosplay-A-answers.md`); fixed to `$X` and re-run.
- Parallel cells cannot follow "next free number" for diaries: all four took 02.

### What I learned
- On well-specified tasks in this repository, DeepSeek 4.1 Flash at `low` is enough. Cell C (low)
  wrote the best friction list, including three stale facts (README "Section 23", index status, the
  92-test count).
- C's item 9 is a real design gap. D11 runs reducers in QuickJS because the purity check is no
  sandbox, but the page reduces in-flight actions natively (`reduceAll`), so the same reducer runs as
  page JavaScript. That is task roml.
- B (high) was the only cell to report a difference it could not remove: eval on a replayed bench
  takes the `note` branch. D (low) did not mention it.

### What was tricky to build
- Telling convergence from contamination: B's and D's ports share a line and a comment. The comment
  is `bench.py:771` verbatim, and the route line copies the base's `PUT script` line.

### What warrants a second pair of eyes
- The Q scores are mine, against my key; Q3 and Q4 were judged partial when one of two reasons was
  missing.
- The guide's new §17.4 paragraph describes the replay mechanism as it is today; it should shrink as
  phases land.

### What should be done in the future
- Round 2 (task c2gj): harder tasks whose answer is not in the brief; the brief assigns each cell's
  diary number.
- Task roml: decide where the page's reducers run.

### Code review instructions
- `reference/01-cosplay-round-1-…md` for the results.
- `scripts/04-cosplay-r1/` to re-run: `01-record-eval-oracle.py` (needs a state copy),
  `02-launch-r1.sh`, `03-score-r1.sh`, `04-isolation-r1.sh`.
- `git diff 42e27ed -- ttmp/*/design-doc web/README.md ttmp/*/index.md` for the guide fixes
  (after this step's commit).

### Technical details
- Session metrics (`results/session-summary.json`):

  | Cell | Minutes | Tool calls | Output tokens | Cache-read tokens |
  |---|---:|---:|---:|---:|
  | A | 4.4 | 68 | 34 097 | 5.09 M |
  | B | 6.4 | 81 | 37 196 | 5.01 M |
  | C | 3.9 | 70 | 24 758 | 4.42 M |
  | D | 7.7 | 86 | 39 110 | 5.23 M |

## Step 13: What round 1 did not measure, a transcript analysis, and an optional local runner (D15)

The user asked whether the agents' work had been analysed and judged. My honest answer: the outputs
were checked (an objective hidden suite for `eval()`, compliance, isolation). But the intern answers
were scored only by me, against my own key, knowing which cell was which. Before this step I had not
analysed how the agents worked. The playbook's blind judge, blind review and report turn were
skipped. I wrote a transcript analysis
(`scripts/05-transcript-analysis.py`), whose findings are below. The user then asked whether the app
needs a backend, given the original's dynamic features. They chose an optional local runner (D15)
and asked me to launch round 2 now.

### Prompt Context
**User prompt (verbatim):** "any improvements? suggested? did you analyze their work / transcripts? were they judged? then yes, make harder tasks"
and, during the turn: "do we need a backend ? i forgot we have dynamic runner functionality."
Answers to my two questions: "Optional local runner (Recommended)"; "Launch now (Recommended)".
**Assistant interpretation:** Do the evaluation round 1 lacked, run round 2 with harder tasks and the full turn
structure, and settle the backend question.
**Inferred user intent:** Trustworthy evidence about what cheap agents can do here, and an architecture that keeps the
original's dynamic analysis.
**Commit (code):** N/A (documents; this step's commit is noted in Step 14)

### What I did
- `scripts/05-transcript-analysis.py` reads each Pi session and reports, per cell:
  - a timeline (first code edit, diary start, first commit);
  - the orientation documents read, and guide lines read;
  - test and type-check runs, and failing tool calls with their output;
  - thinking volume.

  Output: `scripts/04-cosplay-r1/results/transcript-analysis.md`.
- Re-surveyed the 31 replayed benches for every op in their plans, not just the first missing one:
  50 ops in all; `bin.open` is in 25 of them.
- Listed the original's process-running code:
  - `debug.py` (gdb MI, lldb);
  - `epson.py` and `engine.py: oracle.*`, which run the vendor engine;
  - `printer.py` (`ipptool`), and `actions.py` (install, codesign);
  - `demos.py`/`toy.py` (`cc`, `strip`, `objcopy`).

  Wrote D15, amended D12 and D14, updated AGENTS.md, and added task 8a3o (the runner's design).
- Added an attributed correction to cosplay-D's README (its claim about `evidence` is false).

### Why
- A hidden suite that a 20-line port passes says little about how an agent works. The transcripts
  show whether it oriented, tested against the original, and kept its diary as it went.

### What worked
- The analysis script gives, per cell, the minute of its first code edit, diary and commit, and every
  test run, from the session records alone.

### What didn't work
- My round-1 brief told the agents "The Python original is not set up in your worktree and you do not
  need to run it". So neither eval porter could check an expected value against the original. Both
  wrote expectations by guessing and then changed them to the port's output. For example, B replaced
  `['nav', 'params', 'settings', 'tasks']` with `['events', 'layout', 'nav', 'settings', 'tasks']`,
  and D's first run had 3 failing tests. That breaks the repository's own rule: tested against the
  original, "not against expectations derived by hand". The hidden suite found nothing only because
  the port is a transcription.

### What I learned
- **Orientation differs by task, not by thinking level.** Both Q cells read the whole guide (~1800
  lines). The E cells read none of it: Pi loads AGENTS.md as context, and the brief named the files.
- **Diary timing.** D (low) started its diary at 6.3 min, after all its work (first code edit at 1.2
  min), against "as you go". A, B and C started theirs within 1.5 min.
- **Thinking volume does not follow the level.** A (high) thought 43.6 k characters and C (low)
  24.5 k; but B (high) thought 64.7 k and D (low) 69.4 k.
- **D committed a false generalization.** Its README says "evidence is null for every live snippet",
  but the original answers `{basis: 'static'}` for a snippet that returns a tile. Its own port passed
  that case. A report turn, where an agent explains its results, is where such a claim would surface.
- **The dynamic side.** No preset uses `oracle.*` (only binq scripts do, through `prelude.js`).
  `e-debugger` and `e-stream` run `demo:proto` under gdb. Real targets, such as the Epson driver
  itself, need a native process, hence D15.

### What was tricky to build
- Reading Pi's sessions: a tool call and its result are separate messages, joined by `toolCallId`.
  A failure is either `isError` or "Command exited with code N" in the text.

### What warrants a second pair of eyes
- D15's security constraints (localhost only, token, `Origin` check, allow lists) are a sketch; the
  runner needs a design review before any code (task 8a3o).

### What should be done in the future
- Round 2 (next step):
  - harder tasks;
  - the original made available to the agents, with a recipe;
  - assigned diary numbers;
  - a design turn, then a blind judge and a blind review, then implementation and hidden
    acceptance, then a report turn;
  - two runs per cell.
- A blind judge for round 1's outputs, in parallel.

### Code review instructions
- `scripts/05-transcript-analysis.py`, `scripts/04-cosplay-r1/results/transcript-analysis.md`.
- Guide D12, D14, D15; AGENTS.md "Repository rules".

### Technical details
- Ops per replayed bench (full plans), for choosing tasks:
  - `sections`: `bin.open bin.sections rows.first rows.where value.eq value.gt value.prop`.
  - `sections` reads `/usr/bin/ls` by default, a file of the recording machine, so even with its ops
    it stays replayed for that parameter. A task built on it must use the demo binaries.

## Step 14: Cosplay round 2 — harder tasks, the original made available, the full turn structure

Round 2 runs the playbook's whole protocol, with tasks whose answer is not in the brief:
1. a design turn;
2. a blind judge and a blind review of the designs;
3. revision and implementation;
4. hidden acceptance;
5. a report turn, where each agent explains its own results.

Eight Pi cells: 2 tasks × thinking low/high × 2 runs. In parallel, a Claude judge scores round 1's outputs blind.

### Prompt Context
**User prompt (verbatim):** see Step 13.
**Assistant interpretation:** Make harder tasks and evaluate them properly (judge, review, report turn).
**Inferred user intent:** Find where cheap agents stop being able to do this repository's work.
**Commit (code):** N/A (the experiment's material stays outside the repository until the report turn)

### What I did
- **Task S, "sections in the browser".**
  - The work: port `bin.open`, `bin.sections` and `bin.bytes`, and the row and value ops (`rows.where/first/map`,
    `value.prop/eq/gt`, plan lambdas, `.run()`), with ELF parsing in `rust/rewb-wasm`.
  - Fixed surface: `App.run(name)` gives the original's tiles, for scripts of that kind on the demo binaries.
- **Task W, `workspace.*` in eval and `POST /state`.**
  - The work: port `do_ws`, `do_wss`, `App.mutate` and the route.
  - Fixed surface: the answers of `App.eval` and `App.mutate`, and what they leave behind (script, `stateNow`,
    history).
  - Unstated, for the agent to find: QuickJS's door is synchronous, while the worker's App methods are async.
- **Hidden oracle.** `r2/scripts/01-record-oracles.py` runs the Python `App`, on a fresh copy of a pristine state per
  case. It records:
  - 11 S workspaces (both the preset over `demo:dwx` and `demo:libtlv`, and edge cases: empty `first()`, a typo'd
    column, a missing demo, `.bss`, bytes of `.text`);
  - 30 eval snippets;
  - 6 `/state` bodies.

  Keys that change from run to run (`time`, `modified`, `ms`, `seq`) are dropped on both sides.
- **Hidden suite `hidden-r2.test.ts`.** It mirrors `live.test.ts`'s comparison. On the base, the 3 control cases pass
  and all 44 others fail, for the expected reasons:
  - S: `'bin.open' is not in the browser version yet`;
  - W: `workspace.name arrives in a later phase`;
  - M: `app.mutate is not a function`.
- **The original, made available.** Round 1's brief had said the original "is not set up". This time a shared,
  read-only folder (`../2026-12-05--re-workbench-shared/`) holds:
  - a pristine state copy, `ninq-state`;
  - `ccshim` (gcc behind clang, as `prepare.sh` does it);
  - `venv`, a symlink to `.venv-golden`.

  The brief gives the recipe and points to round 1's recorder as an example. It requires tests against recorded
  answers.
- **Bookkeeping.**
  - Diary and design-note numbers are assigned per cell (04–11). Round 1's judge is 03.
  - The blind key is in `r2/results/r2-config-key.json`: A, F = S high; B, H = S low; C, G = W high; D, E = W low.
  - The judge rubric and the review protocol were written before any design was read.
- **Launch.** Turn 1 started at 16:32 from `e678a11`, through the kit's launcher.

### Why
- Round 1's tasks were too easy to separate the thinking levels (playbook §9: the answer was in the brief). S needs
  Rust + TypeScript + exact Python-compatible output; W needs a design decision about synchronous doors.
- Two runs per cell show how much one configuration varies against itself.

### What worked
- The hidden suite's controls pass on the base; the harness compares what it should.

### What didn't work
- The first oracle run failed:
  `binqlib.errors.BinqError: Building the toy driver failed: /usr/bin/ld: cannot find -lstdc++`.
  A fresh state copy rebuilds the toy driver, whose build key includes the compiler path. Fixed by putting
  `prepare.sh`'s gcc shim (`build/ccshim`) on `PATH`.
- `sections` defaults to `/usr/bin/ls`, which stays replayed whatever ops exist. The S oracle sets the preset's
  `file` parameter to demo binaries in the script's `.state({ params })`.

### What I learned
- The original's own answers include quirks a "fix" would break. For example, `.rodata @ 0x2000` answers
  `Address 0x2000 is outside dwxread` for 512 bytes. The hidden suite therefore measures faithfulness, not plausibility.
- The demos' build key does not include the compiler and they are built with `-g0`, so a copied state reuses the
  bundled binaries. Agents recording from the shared state get the same bytes the worker has.

### What was tricky to build
- Keeping the hidden material away from the agents while giving them the original. The shared folder holds only the
  state, the shim and the environment; the coordinator folder is out of bounds in the brief.

### What warrants a second pair of eyes
- The shared `venv` is the main checkout's `.venv-golden` through a symlink: an agent that ignores "never install"
  could change it.

### What should be done in the future
- After turn 1:
  - pack the designs blind;
  - a judge session (rubric) and a reviewer session (protocol, in a clean checkout at `e678a11`);
  - verify the reviews' load-bearing claims;
  - send each cell its review (turn 2).

### Code review instructions
- Coordinator material: `/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay/r2/` (it moves into the ticket after
  the report turn).

### Technical details
- Turn 1: `AGENT_TIMEOUT=5400`. Turn 2 will use `03-resume-turn.sh` with per-cell prompts and `AGENT_TIMEOUT=10800`.

## Step 15: Round 1's blind judge, a bug it found, and round 2's design turn

Two things finished in this step.

Round 1's blind judge (a Claude subagent, diary `03-diary-judge-r1.md`) mostly agreed with my scores: A 8.5 and C 9.5
out of 10, against my 9.0 and 9.5. It found a bug in the merged eval port that the hidden suite could not see, and
I fixed it (`558ff16`).

All eight of round 2's design turns finished with exit 0, in 5–12 minutes each, each with one commit and nothing
under `web/` or `rust/`. They are now judged and reviewed blind, in parallel.

### Prompt Context
**User prompt (verbatim):** see Step 13.
**Assistant interpretation:** Carry on with round 2's protocol; act on what the round-1 judge found.
**Inferred user intent:** Find out what cheap agents can do, and keep the port correct along the way.
**Commit (code):**
- 558ff16 — "REWB-001: an eval snippet's missing op no longer switches a live bench to replay"
- 7b305ff — the judge's diary merged
- 8d03987 — the verdict, and the round-1 write-up's judge section

### What I did
- **The bug.** `Runner.eval` runs on the bench's host. An op the snippet needs and the worker lacks stayed in
  `host.engine.missing`. `Runner.run` reset only its own set, while `App.fallback` reads both.
  - I first wrote a test that reproduces it (an eval of `bin('demo:proto').fns().run()` on `firmware`, then
    `app.run('firmware', true)`), and saw it fail: `expected true to be false`.
  - Then the fix: a run clears the engine's set, and eval saves and restores both sets.
  - After the fix: `tsc -b` is clean and the suite passes, 174/174.
- **Round-1 verdict.** Copied to `scripts/04-cosplay-r1/results/judge-verdict.md`, with its key, and summarized in a new
  section of `reference/01`.
- **Round 2, turn 1.** All eight cells exited 0 between 16:37 and 16:44.
  - `r2/scripts/04-isolation-r2.sh` found all eight clean. A's four `cargo add` hits were offline probes on a copy
    in `/tmp`. The shared venv's `site-packages` is unchanged since 15:24.
- **Turn-1 transcript metrics** (`r2/results/transcript-analysis-turn1.md`):

  | Cell | Task | Thinking | Minutes | Tool calls | Thinking chars | Diary started (min) | Guide lines read |
  |---|---|---|---|---|---|---|---|
  | A | S | high | 11.8 | 112 | 126k | 10.3 | ~455 |
  | F | S | high | 9.8 | 105 | 109k | 6.8 | 0 |
  | B | S | low | 8.3 | 82 | 86k | 7.2 | ~121 |
  | H | S | low | 6.9 | 107 | 83k | 5.7 | ~299 |
  | C | W | high | 6.7 | 63 | 79k | 5.3 | 0 |
  | G | W | high | 8.0 | 64 | 129k | 6.5 | 0 |
  | D | W | low | 5.3 | 64 | 42k | 3.2 | 0 |
  | E | W | low | 8.3 | 68 | 71k | 6.3 | 0 |

- **The blind pack** (`r2/scripts/05-blind-pack.py`).
  - Within each task the designs are shuffled, the letters and numbers scrubbed, and the frontmatter dropped.
  - The pack and the briefs live in a folder of their own, `../2026-12-05--re-workbench-judge-r2/`, so that the
    judge and the reviewer cannot come across the hidden oracle in the coordinator folder.
  - The key is `r2/results/judge-r2-key.json`.
- **Judge and reviewer.** Two Claude subagents, launched in parallel. Each has a clean checkout at `e678a11`
  (branches `judge-r2` and `review-r2`), diaries 12 and 13, and access to the original through the shared folder.

### Why
- The reviewer's reviews go back to the cells for turn 2, so they must be verified before they are sent. A wrong
  "must change" would steer an implementation wrong.

### What worked
- The cells used the original this time: every cell's commands name the shared folder, except C's (0 hits). A and
  H recorded section answers in the design turn, and E recorded 9,208 lines of eval answers.

### What didn't work
- My first pack leaked a letter. S-design-4 names `web/src/test/cosplay-b.test.ts`, which my case-sensitive scrub
  missed. The scrub also renamed the real path `04-cosplay-r1` to `NN-cosplay-r1`. Both were fixed (`re.I`, `(?!-r1)`)
  and the pack rebuilt before either agent started.

### What I learned
- **Diaries are written at the end.** Every cell wrote its diary in the last 15–40% of the turn, after its probes.
  Round 1's D did the same. "As you go" in AGENTS.md does not change this habit.
- **Thinking level and effort.** High thinking does not reliably mean more effort. G (W, high) thought 129k
  characters, while C (W, high) thought 79k; D (W, low) was the shortest at 5.3 min and 42k.
- **Task W reads no guide.** No W cell read the guide; two of the four S cells did. As in round 1, the task decides
  how much orientation a cell does.
- **Word limits.** D's design is 850 words, over the brief's 800.

### What was tricky to build
- Blinding prose that cites its own files: authors name their scripts, tests and diaries by number and letter.

### What warrants a second pair of eyes
- The turn-1 metrics are the analysis script's heuristics. "First code edit" counts any write outside `ttmp/`;
  C's 3.0 min is a probe test placed temporarily in `web/src/test/`.

### What should be done in the future
- When the reviews arrive:
  - verify their load-bearing claims;
  - send each cell its own review with `r2/scripts/03-resume-turn.sh` (turn 2: revise, implement, commit);
  - then the hidden suite, then the report turn.

### Code review instructions
- `web/src/worker/runner.ts` (`run`, `eval`/`evalNow`), and the new test at the end of `web/src/test/eval.test.ts`.

### Technical details
- Judge and reviewer folder: `/home/manuel/code/wesen/2026-12-05--re-workbench-judge-r2/`.
- Worktrees: `../2026-12-05--re-workbench-worktrees/{judge-r2,review-r2}`.

## Step 16: Round 2's designs judged and reviewed; the user track launched; turn 2 under way

The blind judge and the blind reviewer of round 2's design notes both finished; their branches are merged (`eab6f85`,
`b45a83b`). I checked the reviews' load-bearing claims against the original and sent each cell its own review
(turn 2, 17:12).

The user then asked whether the cosplay agents had used the UI. They had not: no cell in either round ran the dev
server or a browser. The user chose to add a user track with both kinds, now, launched at 17:11.

### Prompt Context
**User prompt (verbatim):**
- "did you have the cosplay personas use the UI as well?"
- "or write ui tiles etc..."
- (choice) "Both kinds, now (Recommended)"
- "carry on with the user track"

Later in the same turn:
- "when finished, write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a textbook writing style (no analogies, see skill). Commit and push the bsidian vault when done (go-go-parc vault). about the entire thing. and create public repo and push to github."
- "and create PR to main (with the whole implementation, that way we get a codex review"

**Assistant interpretation:**
- Add cells that use the workbench as users: through the page, and by writing workspaces with tiles.
- At the end: a vault report, a public repository, and a PR to `main`.

**Inferred user intent:** Test the product as well as the porting, and publish the whole thing for an outside review.

**Commit (code):** 9512752 — "REWB-001: an invented binary format (logger-dump.bin) in the bundle, for the user-track
cosplay" (on branch `user-base` only)

### What I did
- **Round 2 judge (blind), scores out of 25.**
  - S: F 22 (high), H 22 (low), A 20 (high), B 20 (low).
  - W: D 23 (low), E 22 (low), C 22 (high), G 19 (high).
  - The deciding trap in S: the original's entropies are Python floats (`0.0`, `3.0`, `-0.0`), while
    `pyjson.dumps` writes integral numbers as ints. Without a float marker the hashes are wrong. F measured this
    exactly, and H and B missed it.
  - In W: running `workspace.run()` or `tiles` on the bench's own runner disposes the QuickJS context that is
    running the snippet (G, and E in one path).
- **Round 2 reviews.** Eight reviews, 340–349 words each. I checked the load-bearing claims:
  - `live.test.ts:66-67` re-hashes tiles that name `<state>` (so a cell's own test would hide a float error).
  - `pyNumber` writes integral floats as ints (`pyjson.ts:45-48`).
  - `bin.bytes` clamps the size to 65536 (`ops_ui.py:56`); a read must stay inside one segment (`macho.py:120-126`).
  - `workspace.run()` goes through `app.run(name, force=True)` on the eval's own runner, and `Runner.reset` empties
    the logs, changed list and evidence (`bench.py:321-323, 426-431`).
  - A nested refresh on a fresh App answers `{refreshing: [], gen: 0}` (`server.py:507-519`).
  - Nested runs get their own Runner (`server.py:249-250`).
- **A bug in my hidden suite, found through a review.** Vitest's `toEqual` tells `-0` from `0`. My harness passes the
  port's values through `JSON.stringify`, which writes `-0` as `0`, while the oracle keeps Python's `-0.0` as `-0`.
  - `sections-libtlv` would have failed however right the port was.
  - Fixed by normalizing `-0` on both sides: the hash still checks how floats are written.
  - The fix was made before any cell was scored. On the base the suite is unchanged: 3 pass, 44 fail.
- **Turn 2.** `r2/scripts/06-turn2-prompts.py` puts each cell's review into `turn2-template.md`.
  - The template asks for a "Revision after review" section and diary steps as they go, and gives the validation
    gate.
  - Launched with `03-resume-turn.sh turn2`, `AGENT_TIMEOUT=10800`.
- **User track (`../2026-12-05--re-workbench-cosplay/u/`).** Four cells, one run each:

  | Cell | Task | Thinking | Diary |
  |---|---|---|---|
  | A | T: describe an undescribed format, headless | high | 14 |
  | B | T: describe an undescribed format, headless | low | 15 |
  | C | P: questions in the page, port 5313 | low | 16 |
  | D | P: questions in the page, port 5314 | high | 17 |

  - **Task T** needed a format nobody has described. The `.dwx` drawings would not do: their grammar ships in
    `fmt_formats.js:573-583`. So `u/scripts/01-make-logger-dump.py` invents a data logger's dump (1587 bytes) and
    writes its truth:
    - a 32-byte header with a `crc16/ccitt-false`;
    - four channels;
    - 144 records of 10 bytes, each with a `sum8`;
    - a name table and a `WEND` trailer;
    - planted faults: humidity faulty in records 40–42, and record 97 corrupted after its checksum was computed.

    The fixture is on branch `user-base` only (bundle + `files.json`) and in the shared state folder for the
    original. With it in the bundle the suite still passes (174/174). The workbench's own `explore.checksum` finds the
    header CRC uniquely, so the task can be solved inside the workbench.
  - **Task P** has three parts:
    - the `dsp` bench: the bytes to rename preset 12 to "Matinee" (the original:
      `02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03`), the checksum (`xor8`), and 26 frames
      out of 168 messages;
    - a `logo-chunks` workspace written in the page's editor (`logo.png`: 48×48, color type 6, one IDAT chunk, every
      CRC right, by the stdlib);
    - the `state` bench's move, undo and redo.
  - **Browser for Pi.**
    - The adapter extension `pi-mcp-adapter` with a per-cell `--mcp-config` gives each page cell an isolated,
      headless `@playwright/mcp@0.0.70`, with its output in the cell's `.playwright-mcp/`.
    - The tool allowlist must name `mcp` (`--tools` applies to MCP tools too).
    - A probe cell drove the app on port 5199 and came back with tiles, the replay banner and a console error.
  - **The other pieces.**
    - Dev servers: `vite --port 5313/5314` in the page cells' worktrees. Both serve the full 297,331-byte bundle.
    - A short user policy (reproduce before reporting; keep what was expected apart from what was seen).
    - The fidelity recorder `u/scripts/02-record-scripts.py`. It writes any workspace scripts' tiles from the
      original in the oracle's shape, so `hidden-r2.test.ts` (`R2_ONLY=S`) compares port and original on scripts
      users wrote.

### Why
- No cell had touched the product as a user. Porting tasks cannot find what a user meets: missing persistence,
  discoverability, editor behaviour, replayed benches.

### What worked
- The fidelity harness works: the probe workspace over `logger-dump.bin` gives the same tiles, hashes included, in
  the original and in the port.

### What didn't work
- `02-record-scripts.py` first called `app.spaces.create`:
  `AttributeError: 'App' object has no attribute 'spaces'`. The App's method is `create(name, source=…)`.
- A shell loop of mine used zsh-incompatible `${x^^}`: `(eval):1: bad substitution`. Replaced with `tr`.

### What I learned
- Pi's `--tools` allowlist also filters MCP tools, and the adapter exposes a single `mcp` proxy tool. Without `mcp` in
  the list, the browser is silently missing.
- Round 2's high-thinking cells were not better at design: in W both low cells scored above both high cells.

### What was tricky to build
- An RE task with a checkable answer and no leak. Every existing format in the repository is described somewhere.

### What warrants a second pair of eyes
- The user track's fixture changes `golden/bundle` on a side branch. It must not reach `rewb-001/standalone-port`
  unless it is recorded through the original's state too.

### What should be done in the future
- When the user cells finish:
  - check the answers against the truth;
  - check every reported bug myself;
  - run each delivered script through the fidelity harness;
  - have a blind judge read the friction logs.
- When turn 2 finishes: the hidden suite, then the report turn.
- Then the vault report, the public repository and the PR.

### Code review instructions
- `u/scripts/01-make-logger-dump.py` (the format and its truth), `u/scripts/02-record-scripts.py`,
  `u/scripts/03-launch-u.sh`.

### Technical details
- Ports 5313/5314.
- User cells: `timeout 7200`. Turn-2 cells: 10800.
- Shells: dev servers `bj64btyo2` and `ba65vlm30`; watchers `byysrxx9l` (user cells) and `bmzjb91ha` (turn 2).

## Step 17: Round 2 accepted, the user track scored, two implementations merged

All eight round-2 cells pass the hidden suite, after one harness correction that I made after seeing the results
(below). All four user cells delivered, and the port reproduces the original exactly on the workspaces they wrote.
I merged the best-designed implementation of each task: F (sections, `67a8133`) and D (`workspace.*`, `7187932`).
The branch then passes `tsc -b`, 220/220 tests and the whole hidden suite, 47/47.

### Prompt Context
**User prompt (verbatim):** see Step 16 ("carry on with the user track"; the PR request "with the whole
implementation").
**Assistant interpretation:** Finish both experiments, score them honestly, and bring their verified results into
the branch that goes to the PR.
**Inferred user intent:** A reviewed, published increment, with the experiment's evidence next to it.
**Commit (code):**
- 67a8133 — merge cosplay-r2/f
- 7187932 — merge cosplay-r2/d
- c9af5af — the cells' notes, the released hidden material, `reference/02`, tasks

### What I did
- **Gates per cell** (`r2/scripts/07-score-r2.sh`): `tsc -b`, the whole suite, `rust/build.sh --test` for S, then
  the hidden suite. The hidden suite was copied into the cell's tree only for the run.
  - Run in parallel, every suite failed 4–10 tests, all on vitest's 5 s timeout.
  - Run one at a time, all eight pass (175–243 tests each).
  - The `.wasm` committed by each S cell is reproduced byte for byte by a rebuild.
- **Hidden suite.**
  - S: 11/11 for A, B, F and H.
  - W/M: at first 34/36 for all four, failing the same W 11 and M 0. The cause was a harness defect (below);
    after the fix, 36/36 for C, D, E and G.
- **Report turn** (turn 3). Each cell got its result with the full case list, 409–510 words. All eight answered
  in about two minutes. A diff of `web/`, `rust/`, `golden/` and `imports/` from each scored commit is empty.
- **User track.** Answers checked against the truth files:
  - A: 7/7;
  - B: 3 of 7 fully right; it misaligned the record (status, pressure and wind wrong);
  - C and D: all right.

  Fidelity (`u/scripts/04-score-u.sh`): all four delivered workspaces are equal in port and original, hashes
  included.
- **Bugs the users reported.**
  - Port findings, confirmed in code:
    - the Script drawer shows a cached script (`ScriptPanel.tsx:9`);
    - a producer hangs silently;
    - the `--allow-read` wording.
  - Upstream: the error-message complaints. The original gives the same messages
    (`scripts/08-cosplay-u/bugs/*.js` through `02-record-scripts.py` + the hidden S comparison).
  - A's `explore.checksum` "bug" is a documentation gap. A negative `at` names the checksum's last byte
    (`fmt_tools.js:117`).
- **Merges.**
  - F merged without conflicts; `tsc` clean, 215/215, hidden S 11/11.
  - D conflicted in `host.ts` (D's `adopt()` next to F's `dispose()` closing files). Kept both; `tsc` clean,
    220/220, hidden 47/47.
- **Into the ticket.**
  - The other twelve cells' notes, diaries, probes and user reports (`git checkout <branch> -- <added ticket
    files>`, without their code).
  - The coordinator's material, as `scripts/07-cosplay-r2/` and `scripts/08-cosplay-u/`.
  - `reference/02-cosplay-round-2-and-the-user-track-results.md`.
  - Tasks: c2gj checked; done entries for the two merged features; five follow-ups.
- **The user-report judge** (Claude subagent, blind pack, diary 18, branch `judge-u`) is still running.

### Why
- I merged the top-scored *design* of each task rather than an implementation I preferred. Every cell passed
  acceptance, so the judge's blind design score is the least biased tie-breaker available.

### What worked
- The protocol's review turn. Every cell fixed the trap its review named, and every cell passed.

### What didn't work
- **The harness.**
  - **Correction made after seeing results.** All four W cells failed W 11 and M 0 on the `bytes` tile's hash alone.
    That tile's `stream` names `<state>/ui/fixtures/formats/proto.hex`, which the original hashed with its own
    temporary path. No port can reproduce that.
    - Fixed as `live.test.ts` does it: the expected hash is computed over the recorded tile with the worker's path
      (`rehash` in `hidden-r2.test.ts`).
    - The previous version is kept as `hidden-r2.v2-before-rehash.test.ts`; the first scoring is in
      `score/*-hidden.txt`.
    - On the base the suite still gives 3 passes and 44 failures.
  - **Known gap, not fixed.** My S comparison does not normalize paths in `problem`. A user script that fails at load
    with a path in its message differs only by `<state>` against `/ninq-state`. No round-2 case has such a problem.
- **The incident.** User cell A ended with `pkill -f "vite"`. It killed my three dev servers (exit 144), a running
  scoring loop (exit 144), and A's own Pi process (exit 143; its prompt contains `…standalone-vite-…`).
  - The loop left `web/src/test/zz-hidden-r2.test.ts` in G's worktree. G's turn 2 had already ended, and I removed
    the file and reran G before turn 3.
  - A's work was already committed.
- **zsh.** `git checkout $b -- $files` failed with `error: pathspec '…\n…' did not match any file(s) known to git`:
  zsh does not split an unquoted variable on newlines. Fixed with `git diff -z … | xargs -0 -r git checkout $b --`.
- **docmgr doctor.** It reported invalid frontmatter in the user reports, B's diary and F's README.
  `.docmgrignore` matches names, not paths, so I added `user-A` … `user-D`, `06-cosplay-F` and
  `15-diary-user-B.md`. I left the agents' files as they wrote them.

### What I learned
- **One thinking level does not do better.** Low and high made no difference to acceptance in round 2. Where a
  difference appeared, in the user track's format task, high thinking took 2.3× longer and got everything right,
  while low thinking misaligned a record and built conclusions on the misalignment.
- **Users find what porting tests cannot.** The stale Script drawer and the silent producer are invisible to any
  conformance suite.
- **Agents' process hygiene needs rules for shared machine state, not just for reads.**

### What was tricky to build
- Keeping the scoring honest while fixing the harness. Each correction is recorded with its timing (before or after
  seeing results), the previous version and the raw outputs.

### What warrants a second pair of eyes
- **The merged W code.** D's `app.ts` grew by about 330 lines of sync cores with async wrappers. Its report names
  two fragile spots: `runForEval` does not hand over the fresh runner's context, and `runMainNow` cannot fetch a
  recording.
- **The merged S code.** F's `pyjson.ts` float marker, and the `elf.ts:56` error attribution.

### What should be done in the future
- Merge the user-report judge's diary when it finishes.
- Write the vault report.
- Publish: a public repository, then the PR to `main`.

### Code review instructions
- Merges `67a8133` and `7187932`. Start at `web/src/test/engine-sections.test.ts` and `web/src/test/ws.test.ts`.

### Technical details
- Hidden suite on the branch: `R2_ORACLE=…/scripts/07-cosplay-r2/results/oracle-r2.json npx vitest run
  <copy of results/hidden-r2.test.ts>` gives 47/47.

## Step 18: Published (public repository and PR), the agent drawer closed by default, the user-report judge merged

The branch is public at https://github.com/wesen/re-workbench, with PR #1 to `main`
(https://github.com/wesen/re-workbench/pull/1).
- Before pushing:
  - a secret scan of the tracked files;
  - a top-level README;
  - a production build checked in a browser after the merges.
- The agent drawer now starts closed.
- The blind judge of the user reports finished, and its diary, probes and verdict are in the ticket.

### Prompt Context
**User prompt (verbatim):**
- "close the agent tab per default, it aso makes sthe screenshots hard to read".
- The publishing requests are quoted in Step 16 ("… create public repo and push to github." / "and create PR to main
  (with the whole implementation, that way we get a codex review").

**Assistant interpretation:**
- Publish the branch with a PR.
- Make the agent drawer closed unless the user opened it.
- Fold in the last judge.

**Inferred user intent:** An external review of the whole port, and a page whose screenshots show the tiles.
**Commit (code):**
- 268170d — README
- a810560 — agent drawer closed by default
- 8836ef6 — merge judge-u

### What I did
- **Secret scan.** `git grep` for API keys, tokens, private keys and the user's address found nothing, including in
  `imports/`.
- **`pnpm build`.** It builds. `vite preview` with Playwright: a new workspace over `demo:proto` computes
  `bin.sections` and `rows.where/first` live, and an eval answers with `workspace.name()`, `workspace.script()` and
  `workspace.tiles()`. `files` stays live, with no tile errors.
- **README.md.** What the port is, its status as measured (the 9 live presets come from `live.test.ts`'s assertion),
  how to run it, and where the documentation is.
- **Publishing.** `gh repo create wesen/re-workbench --public`, then push `main` and `rewb-001/standalone-port`, then
  `gh pr create`. The cosplay branches are not pushed.
- **`pageSlice.ts: agentOn`.**
  - It was `localStorage.getItem('ninq.agent') !== 'off'`, the original's default (open, `app.js:1366`).
  - It is now `=== 'on'`, so the drawer is closed unless opened.
  - Checked in a headless Chromium of my own (a playwright-core script, not the shared MCP browser): closed on first
    load; opened, it stays open across a reload; closed, it stays closed.
  - `tsc` clean, 220/220.
- **judge-u.** Merged its diary (18) and probes with `git checkout judge-u -- <added ticket files>`, without
  `user-base`'s fixture. Its verdict, rubric and key are in `scripts/08-cosplay-u/judge/`. Two new tasks: overflowing
  tab strips, and the decode handle's methods in `agent.md`.

### Why
- I scanned and added a README because a public repository is read by people with no context.
- I checked the merged build in a browser because the tests run in Node, not in a bundled worker.

### What worked
- The production build after both merges. The Rust ELF reader and `workspace.*` work in the browser.

### What didn't work
- **My first browser check reached the judge's dev server.**
  - `npx vite preview --port 5321 --strictPort` failed, because judge-u's `vite --port 5321` already held
    127.0.0.1:5321. I did not read the log first.
  - My navigation to `http://localhost:5321/#files` therefore reached the judge's dev server, at `user-base`.
  - There, the merged features failed: `'bin.sections' is not in the browser version yet`, `'rows.first' is not in
    the browser version yet`.
  - The resource list showed `/src/worker/*.ts`, a dev server, with the old 9.8 kB `engine.ts`. `ss -ltnp` named the
    owner: `/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees/judge-u/web`.
  - I reran on 127.0.0.1:5391, my own preview.
- **I disturbed the judge's work.** The browser is shared between agents. My navigations and my `browser_close`
  (22:56–22:58 UTC) hit the judge while it was using the browser.
  - I sent it a message naming the window.
  - It discarded what it saw then and redid those checks in its own contexts (its diary, Step 4).
- **A wrong snippet of mine.** `workspace.read()` gave `not a function`: the original has no `workspace.read`; the
  call is `workspace.script()`.

### What I learned
- **Before using a port or the browser, check who holds them.** Read-isolation does not cover ports or a shared
  browser.
- **A `--strictPort` server that fails leaves the old server answering, and nothing says so.** I would have seen it
  in the log.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The PR's description of fragile spots, which comes from the cells' reports and is not all re-verified by me.
  - Checked: the Script drawer (`ScriptPanel.tsx:9`).
  - Not checked: D's `runForEval` context and `runMainNow`.

### What should be done in the future
- The vault report.
- Read Codex's review on PR #1.

### Code review instructions
- `web/src/app/pageSlice.ts:8-11`.
- `README.md`.

### Technical details
- judge-u's scores (valid/invalid/unverified, usefulness):
  - A: 8/1/1, 21;
  - B: 6/2/0, 9;
  - D: 13/0/0, 26;
  - C: 8/0/0, 17.

## Step 19: The vault report, with screenshots

I wrote the project report for the vault and pushed the vault (`go-go-parc` `4b37fde`):
`Projects/2026/12/05/PROJECT REPORT - re-workbench - Porting a Reverse-Engineering Workbench to the Browser and
Testing the Port with Low-Cost Agents - A Technical Deep Dive.md`, about 7,500 words. It has 13 figures in
`_assets/rewb-*.png`. While taking the screenshots I saw two things on the page, now tasks j7ld and kvr0.

### Prompt Context
**User prompt (verbatim):** "add screenshots" (sent while the report was being written; the report request is quoted
in Step 16).
**Assistant interpretation:** Illustrate the report with the app as it is, not only the agents' screenshots.
**Inferred user intent:** A report a reader can follow by looking at the bench.
**Commit (code):** 9db03b7 — the two observations as tasks (code unchanged).

### What I did
- **The text.** Textbook style, no analogies:
  - the original's design (scripts, plans, the door);
  - D12, D11 and D15;
  - the port's architecture: the routes over `postMessage`, release-sync QuickJS and its measured stack limit, D3 and
    the C ABI, replay;
  - conformance, including the `PyFloat` hash case;
  - the three experiments with their numbers;
  - what is merged, lessons, and next steps.
  - Mermaid diagrams for both architectures and the round-2 protocol.
- **Screenshots.**
  - Taken with a headless Chromium of my own (a playwright-core script, dev server on 127.0.0.1:5393, stopped by PID
    afterwards), a fresh context each, so the agent drawer is closed.
  - From the page: `navigate` (replayed, banner), `unknown`, `firmware`, `escpr`, `traffic`, the History, Store and
    New dialogs, and the Script drawer.
  - From before: the ELF sections smoke workspace (cropped).
  - From the agents: C's `logo-chunks`, and D's stuck producer, cropped to remove the agent drawer.
- **Checks on what the figures show.**
  - `escpr`'s "undefined TI" is in the original's recording (`grep -c 'undefined TI' golden/ws/escpr.json` → 14),
    and the caption says so.
- **Corrections on rereading.** "Twelve implementation cells" became ten (2 in round 1, 8 in round 2). "Two" merged
  features became three (`eval()`, sections, `workspace.*`). "About 6,000 lines" became "over 6,000" (the libraries
  that run unchanged add up to about 6,300).
- **Vault commit.** Only the note and the 13 `rewb-*` files were staged; the untracked `Research/2026/11/26/` files
  were left alone.

### Why
- I retook the History figure through the page's inputs because the first version would have shown a state the page
  did not display consistently (below).

### What worked
- Every capture loaded without page errors (console errors other than the favicon were collected and empty).

### What didn't work
- **The first History capture.** I dispatched two `params/set` actions with a second client id (`client: 'shot'`).
  The tiles updated ("Rename preset 12 to"), but the controls kept showing "Graduation" and 7.
  - Retaken through the page's own inputs (fill + Enter, slider ArrowRight ×5), the controls show "Matinee" and 12,
    with six history entries.
  - Whether the original page's controls follow another client's changes is not checked: task j7ld.
- **A drawing defect.** In `unknown`, one row of the grammar tree is drawn over its hex column. The widget is the
  original's (behind the legacy bridge); task kvr0.
- **A failed edit.** My first set of corrections failed (`AssertionError: Twelve implementation cells passed their
  hidden acceptance suites`): the anchors crossed line breaks. Redone with regular expressions.

### What I learned
- Screenshots are a test of their own: two of the observations above came from looking at figures, not from any check.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The report's summary of each experiment against `reference/01` and `reference/02` (numbers copied from them).

### What should be done in the future
- Codex's review on PR #1.
- Tasks j7ld and kvr0.

### Code review instructions
- N/A (no code changed).

### Technical details
- Capture script: a playwright-core `index.mjs` from the npx cache, `chromium.launch()`, viewport 1440×900, waiting
  for `#title` to leave '…' plus 3.5 s.

## Step 20: A Go bench server with goja (go-go-goja): three probes

The user asked whether the server's role could move to Go with goja through go-go-goja, then how best to link the
Rust crate into Go, and whether WebAssembly is the best way. I answered with probes instead of from reading:
the original's script libraries run unchanged in the goja version go-go-goja pins, the browser's `.wasm` runs
unchanged in Go through wazero, and the same crate also links natively with cgo. Nothing in the app changed; the
probes are in `scripts/09-goja-probe/` with a README holding the commands and the measured output.

The answer, in short: goja can run the bench's JavaScript (46 of 46 recorded tile values equal, 40 of 40 rewrites
identical to V8), at roughly 2 to 7 times the original's native QuickJS time on the heavy presets. A Go server fits
D15 (the optional local runner), not the browser's place (D12). For the Rust parts, the browser's own `.wasm` in
wazero is the recommended link: within ~20 % of a native cgo build, with no cgo, the same artifact as the browser,
and a Rust panic stays a trap instead of ending the process.

> **Correction (Claude, Step 21):** "within ~20 %" was wrong. It came from a mean of 5 runs on a busy machine.
> Measured again (fastest and median of 25 runs, Step 21), wazero's code takes ~1.8× the native time on both
> workloads. The recommendation stands; the reason "almost as fast" does not.

### Prompt Context
**User prompt (verbatim):** "Can we port the backend to go, and use goja go-go-goja ? See ../go-go-golems/go-go-goja ? How and what would this add? What would need to be done?"
Then, while I worked: "are there better ways to expose the rust functoinality to the goja VM / link it to the go?"
and "or is wasm the best way do you think". (The user also rejected the probe's first run once, "[Request
interrupted by user for tool use]", then wrote "continue"; I reran the same command.)
**Assistant interpretation:** Assess a Go/goja port of the server's role: feasibility, gains, the work; then compare
ways to call the Rust crate from Go.
**Inferred user intent:** Decide whether a Go backend (their go-go-goja stack) is worth building next to or instead
of the worker, and how the Rust analysis would be shared with it.
**Commit (code):** see the next step (probes and this entry in one commit).

### What I did
- Read go-go-goja (README, `engine`, `modules/`, `pkg/`, go.mod pins), the worker's `host.ts` (`context`, `execute`,
  the door's `do_*` handlers), `runner.ts` (`__ninq_build`), `codec.ts`, `vfs.ts`, the crate's C ABI, and counted the
  JS features the original's libraries use (BigInt, async/await, `??`, Proxy, classes, `**`, flat/flatMap, `.at`).
- `main.go`: for every `golden/ws/*.json`, a fresh goja runtime does what `BenchHost.context()/execute()` does
  (prelude, `delete globalThis.__live`, acorn, rewrite, ninq, fmt, fmt_formats, fmt_tools, ui; `__ninq_rewrite`;
  the async wrapper after 100,000 newlines), then builds each builder tile with `__ninq_build(id)` and compares
  values with the recording. The door answers the `ui_*` registrations, state, params, fixtures, `fmt_read`,
  `fmt_glob` (from `golden/bundle`), zlib/deflate/gzip/bz2 decoding and `require`; anything else is refused by name.
- `rewrite-node.mjs`: the same acorn + rewrite.js in Node's `vm`, compared with goja's rewrites.
- `wazero/main.go`: the browser's `rewb_wasm.wasm` in wazero: version, `rewb_elf_open`, `rewb_elf_sections` on
  `demo:proto`, compared with `debug/elf`.
- `rustlink/main.go`: the crate built natively (`cargo rustc --offline --release --lib --crate-type staticlib`,
  target dir in the scratchpad) and linked with cgo, against wazero (compiler and interpreter) and the standard
  library, on a 4.4 MB bz2 decode and an ELF open + sections.
- For a QuickJS-WASM reference: `pnpm vitest run --reporter=verbose` (220 passed); the no-op dispatch test, which
  runs a bench and answers one dispatch, takes 665 ms for scan, 534 ms dsp, 655 ms state.

### Why
- The policy from the briefs: before relying on a language, library or loader feature not yet seen working here,
  probe it. goja is ES5.1+ with partial ES2015+ support historically; whether this pin runs these libraries was
  unknown.

### What worked
- All ten libraries compile in goja (`prelude.js` … `shapes.js`, plus `store.js` and `shapes.js` of the tools
  context).
- 26 of 40 presets finish with the recorded title and tile ids; the other 14 stop at the probe's door (engine `run`
  ×9, `types_declare` ×3, `debug_start`, `/bin/ls`), not in goja.
- Tile values: 46 equal to the recording, 0 different, 95 plans (they need the engine), 1 refused (`ui_tile_value`).
  The 9 live presets: every value tile equal. Builders (25 built) decode through ninq/fmt, so BigInt, Proxy and
  async paths of fmt.js ran.
- `rewrites identical in goja and V8: 40; different: 0`.
- wazero: `rewb_version: 0.2.0`, `rewb_elf_open rc 0: {"file":1,"arch":"x86_64"}`, 26 sections equal to debug/elf's.
- rustlink: all three paths give the same bz2 output and 26 allocated sections; per call, bz2 4 MB: cgo 142 ms,
  wazero compiler 174 ms, wazero interpreter 6.47 s, Go stdlib 105 ms; ELF sections: 30.4 µs, 35.3 µs, 1.36 ms, 6.3 µs.

### What didn't work
- `GOFLAGS=-mod=mod GOPROXY=off GOSUMDB=off go mod tidy` with the system Go 1.25.5 and GOTOOLCHAIN=auto:
  `go: golang.org/toolchain@v0.0.1-go1.26.0.linux-amd64: verifying module: checksum database disabled by GOSUMDB=off`.
  Calling the cached toolchain's `bin/go` directly then failed with
  `compile: version "go1.25.5" does not match go tool version "go1.26.0"` (it used the system GOROOT). Fixed with
  `GOROOT=<cached toolchain> GOTOOLCHAIN=local`.
- The first goja run took ~140 ms per preset to set up a runtime: it recompiled acorn and fmt_tools each time.
  Compiling each library once to a `goja.Program` and `RunProgram` in each runtime: 13.6 ms.

### What I learned
- goja runs the original's libraries unchanged, including the BigInt, Proxy, Symbol and async code in fmt.js and
  ui.js. No polyfill was needed.
- goja is the slowest of the three engines here: scan (script + builds) 1.2 s in goja, 110 ms recorded for the
  original (native QuickJS, engine included). dsp 397 vs 106, unknown 475 vs 158, state 453 vs 61. The light
  presets take 10–40 ms in goja.
- The crate's C ABI is wasm-shaped: the answer in a thread-local `OUT`, the open files in a thread-local `FILES`.
  Under cgo a goroutine can change OS threads between `rewb_codec` and `rewb_out_ptr`; the probe needed
  `runtime.LockOSThread()`. A native link would want an ABI that returns (ptr, len) and takes an explicit context.
- The release profile has `panic = "abort"`: in a native link any Rust panic aborts the Go process; in wazero it is
  an `unreachable` trap returned as an error.
- Go's own `compress/bzip2` and `debug/elf` were the fastest here (decode only; no lzma/xz in the standard library).

### What was tricky to build
- Matching the worker's paths: recordings write `<state>` for the state folder; the probe maps it to
  `/ninq-state` and that to `golden/bundle/state`, and `demo:NAME` to `demos/*/NAME`.
- The probe's door must refuse what it does not do by name, so a stop at the door is not read as a goja failure.

### What warrants a second pair of eyes
- The timing comparisons are across different things: the recording's `ms` includes the original's engine; the
  vitest 665 ms includes a dispatch. Read them as orders of magnitude, not ratios.
- The 95 plan tiles are untested in Go: they need the engine (engine.ts and the Python ops), which the probe does not
  port.

### What should be done in the future
- If the Go server is wanted: decide its role first (D15 runner that also serves the static app and can run benches,
  versus a second full server), then port `app.ts`/`runner.ts`/`host.ts`/`engine.ts`/`pyjson.ts`
  (~3,500 lines of TypeScript) and run the same `golden/` conformance in Go.
- Keep the libraries behind the `__host` door; do not expose go-go-goja's `fs`/`exec`/`fetch` modules to scripts.
- Untried: a Go-hosted QuickJS (modernc.org/quickjs, or QuickJS-in-wazero) would keep the original's engine and its
  memory limit; not in the module cache, not probed.

### Code review instructions
- Start at `scripts/09-goja-probe/README.md`, then `main.go` (`runPreset`, `door.answer`), `rustlink/main.go`.
- Reproduce with the README's commands (needs the cached Go 1.26.0 toolchain and the crate's crates offline).

### Technical details
- goja pin `v0.0.0-20261103151521-97b96e1e55f5` (go 1.26.0); go-go-goja's go.mod `go 1.26.1`; wazero v1.9.0.
- Probe outputs (not committed): `/tmp/claude-1000/s/010408090922/scratchpad/goja-out/goja-results.json`,
  `goja-rewrites.json`.

## Step 21: What wazero's compiler is, and the corrected native comparison

The user asked what wazero's compiler is and why it is almost as fast as native. I read wazero v1.9.0's source in
the module cache to answer, and measured again before explaining a number I had reported. The new measurement
corrects Step 20: in wazero the crate's code takes ~1.8× the native time, not ~1.2×. The cost of calling into the
module is small (67 ns per call against cgo's 40 ns), so the difference is in the compiled code itself.

### Prompt Context
**User prompt (verbatim):** "what's wazero compiler? why is compiler wzero so fast almost native?"
**Assistant interpretation:** Explain wazero's compiling engine, and why its speed is close to native code.
**Inferred user intent:** Understand whether the wasm route's cost is structural or incidental before choosing it.
**Commit (code):** see the next step.

### What I did
- Read wazero v1.9.0: `config.go` (`NewRuntimeConfigCompiler`: AOT at `CompileModule`), `internal/engine/wazevo/`
  (`frontend/lower.go`: Wasm to SSA; `ssa/pass.go`: the passes; `backend/isa/amd64`, `arm64`: lowering and register
  allocation; `backend/isa/amd64/abi_entry_amd64.s`: the entry trampoline), `internal/platform/mmap_unix.go` and
  `mprotect_syscall.go` (code pages mapped writable, then read + execute).
- Built the crate at `opt-level = 3` too, natively and for wasm32 (`--config 'profile.release.opt-level=3'`, target
  dirs in the scratchpad), and gave `rustlink` an optional `.wasm` argument.
- Changed `rustlink`'s timing to the fastest and the median of 25 runs, added an empty-call measurement
  (`rewb_out_len` 100,000 times), made the interpreter row optional (`INTERP=1`).

### Why
- Step 20's numbers came from a mean of 5 runs. The first rerun disagreed (wazero 2× native), so a number I had
  already given the user was not reliable.

### What worked
- Four runs of 25 samples agree: bz2 4 MB fastest native 91–101 ms, wazero 166–186 ms; ELF sections native
  21.7–24.3 µs, wazero 41.1–49.2 µs. `opt-level = 3` against `"s"` changes little on either side.
- Empty call, fastest: cgo 40 ns, wazero 67 ns.

### What didn't work
- Step 20's first comparison (cgo 142 ms, wazero 174 ms; mean of 5) understated wazero's cost. The machine's load
  average was 3.4–5.6 during these runs (`uptime`), with a browser and another process at 130 % CPU.

### What I learned
- wazero's compiler (`wazevo`) is an optimizing AOT compiler written in Go: Wasm → SSA → passes → amd64/arm64
  machine code → register allocation, bytes in an `mmap`ed page made executable, entered through a Go-assembly
  trampoline (`entrypoint`: pointers into registers, `JMP`). No cgo.
- Linear-memory accesses get explicit bounds checks (`memOpSetup`: compare memory length with address + offset +
  size, exit with `ExitCodeMemoryOutOfBounds`), skipped when a bound is already known safe for that base address.
- Most of the speed was put in before wazero: rustc/LLVM optimized the code when it produced the `.wasm`; wazero
  translates instructions that already map closely onto machine instructions.

### What was tricky to build
- Measuring on a shared, busy machine: the fastest of many runs is the stable number; means of a few runs are not.

### What warrants a second pair of eyes
- The causes of the remaining ~1.8× (bounds checks, a lighter optimizer and register allocator than LLVM's, no
  SIMD in the wasm build) are read from the source and the build settings, not measured one by one.

### What should be done in the future
- If the Go server is built and a Rust op is hot there: profile it before choosing a native link.

### Code review instructions
- `scripts/09-goja-probe/rustlink/main.go` (`timeIt`, the empty-call lines); README "Results".

### Technical details
- Builds: `CARGO_TARGET_DIR=<scratch>/rewb-native-o3 cargo rustc --offline --release --lib --crate-type staticlib
  --config 'profile.release.opt-level=3'`; `CARGO_TARGET_DIR=<scratch>/rewb-wasm-o3 cargo build --offline --release
  --target wasm32-unknown-unknown --config 'profile.release.opt-level=3'`. The checkout's `rust/` was not changed.

## Step 22: What producers and disassembly/lifting/flow are, and what blocks the replayed presets

The user asked for an explanation of producers and of disassembly, lifting and flow, and whether the port does not
already have disassembly. It does not: the listings visible in replayed presets (for example `navigate`'s `asm` tile,
`mov eax, dword ptr [rip + 0x2ca2]`) are the original's recorded answers. No code changed; one scratch vitest file
listed the ops each replayed preset stops at and was deleted after the run.

### Prompt Context
**User prompt (verbatim):** "explain producers, disassembly/lifting/flow (don't we have disassembly?)"
(The message before it, "ok what's netx?", I read as "what's next": nothing named netx exists in the repository,
go-go-goja or the module cache. Answered in chat with the next steps, including Codex's two open findings on PR #1.)
**Assistant interpretation:** Explain the two unported features from the original's code, and check the claim.
**Inferred user intent:** Understand what the remaining work is before choosing it.
**Commit (code):** N/A (diary only).

### What I did
- Read the original: `ninqlib/js/ui.js:431-466` (`ui.feed`, `ui.producer`, `__ninq_produce`), `ninqlib/bench.py:760`
  (`produce`), `ninqlib/ops.py:341-361` (`listing_of`, `fn.il`), `ninqlib/ops_ui.py:62-105` (`fn.cfg`, `fn.context`),
  `ninqlib/listing.py` and `binqlib/flow.py`, `lift_x86.py` headers, `ninqlib/binja.py` (optional Binary Ninja ILs).
- Searched the port for any disassembler (`disasm|capstone|iced|yaxpeax|x86asm` in `web/src`, `rust/`): none.
- A scratch test (`web/src/test/zz-scratch-missing.test.ts`, removed after the run) ran all 40 presets through
  `testApp()` and wrote `app.replays`. The first attempt printed through `console.log` and my grep caught nothing;
  the second wrote a file (`OUT=…/missing.json`).

### What I learned
- 31 presets are replayed. `fn.il` and `fn.context` are each among the missing ops of 14 of them; then `bin.fns` 5,
  `graph.edges` 4, `fn.callers`, `fn.info`, `rows.sort`, `bin.compare`, `types.declare` 3 each.
- These lists are lower bounds: `engine.ts:130` throws at the first op it does not have, outer before inner. `cfg`
  lists only `value.rows`, but its script calls `fn.cfg()` underneath.
- `params`, `strings`, `cfg`, `verdicts` stop at row/value ops (`rows.count/limit/sort`, `value.rows`, `value.text`);
  `cfg` will need `fn.cfg` after that.
- Producers: two presets. `stream`'s runs demo:proto under gdb (`debug`), so it needs the local runner (D15).
  `state`'s reads a recorded ESC/P-R job and emits one event per command: plain computation, possible in the
  browser. The port records producers and recognises `feeds/start` (`app.ts:448`), but `emit` throws
  (`app.ts:595-597`).
- The original's analysis behind `fn.il`/`fn.cfg`/`fn.context`: Capstone for decoding, then `lift_x86.py` (387),
  `lift_arm64.py` (491), `state.py` (500), `values.py` (358), `flow.py` (592), `callee.py` (534), `ninqlib/index.py`
  (155), `ninqlib/listing.py` (199): ~3,200 lines of Python.

### What warrants a second pair of eyes
- A producer in the worker: the sync QuickJS call holds the worker until the producer returns, so a `feeds/stop`
  request cannot be handled while it runs. Not tested; follows from the worker running one task at a time.

### Technical details
- Missing ops per replayed preset (lower bounds), from the scratch run:
  agent: bin.fns fn.context fn.il · annotations: bin.stringRefs · callgraph: bin.fns fn.callers fn.context graph.edges
  graph.paths · cfg: value.rows · copies: bin.calls · crash, file-format, protocol: types.declare · debugger: debug ·
  describe, frames, stream: fn.context fn.il · first-bench: bin.fns fn.callees fn.callers fn.context fn.il ·
  il-levels: fn.context fn.il fn.info · imports: bin.importCalls · layout: file:/bin/ls · navigate: fn.cfg fn.context
  fn.il fn.info graph.edges · params: rows.count rows.limit rows.sort · patch-diff: bin.calls bin.compare
  compare.counts compare.fn · patch-verify: fn.context fn.il patch value.choose value.includes · project: graph.paths
  project.binaries project.links · sections: file:/usr/bin/ls · shared-cursor: fn.context fn.il graph.edges ·
  side-by-side: bin.fns fn.context fn.il fn.info · spreadsheet: bin.fns fn.context fn.il graph.edges · strings:
  rows.sort · stripped: bin.compare · struct: fn.il · tour: bin.info fn.callees fn.callers fn.cfg fn.context fn.il
  fn.strings rows.sort · verdicts: value.text · versions: bin.compare compare.fn fn.context fn.il rows.concat
  summary.over
