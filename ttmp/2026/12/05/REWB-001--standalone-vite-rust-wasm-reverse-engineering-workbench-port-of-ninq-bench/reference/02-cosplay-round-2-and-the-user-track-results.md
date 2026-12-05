---
Title: 'Cosplay round 2 and the user track: results'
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
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Round 2 (two porting tasks, 8 Pi cells, design → blind judge and review → implement → hidden acceptance → report) and the user track (4 Pi cells using the workbench as users, headless and through the page): setup, scores, what the harness got wrong, what the users found, and what was merged."
LastUpdated: 2026-12-05T17:52:59.733785821-05:00
WhatFor: ""
WhenToUse: ""
---
# Cosplay round 2 and the user track: results

Round 1 (`reference/01`) showed that cheap agents can port a small piece of the bench when the answer is nearly in
the brief. Round 2 and the user track test the two things round 1 could not.

- **Round 2** asks whether they can do porting work whose answer is *not* in the brief, under the playbook's full
  protocol.
- **The user track** asks whether they can *use* the workbench, as a reverse engineer would.

Every cell is Pi with LunaRoute `deepseek-4.1-flash`, at thinking `low` or `high`, in its own git worktree.

## Round 2: the tasks

| Task | What the cell builds | Fixed surface the hidden suite checks |
|---|---|---|
| S, sections in the browser | ELF parsing in `rust/rewb-wasm`; the ops `bin.open`, `bin.sections`, `bin.bytes`, `rows.where/first/map`, `value.prop/eq/gt` in the worker | `App.run(name)` on workspaces that use them over the demo binaries: every tile's kind, title, value, error, evidence, status and hash equal to the original's |
| W, `workspace.*` in eval and `POST /state` | `do_ws`, `do_wss`, `App.mutate`, the route | `App.eval(name, code)` and `App.mutate(name, body, actor)`: the answer or the error, and the script, state and history left behind, equal to the original's |

The cells had the original available, through a shared read-only folder: the state, the compiler shim and the
Python environment. The brief required tests against answers recorded from it.

The hidden oracle has 11 S workspaces, 30 eval snippets and 6 `/state` bodies, recorded from `server.App`
(`scripts/07-cosplay-r2/scripts/01-record-oracles.py`). Three of these cases are controls that pass on the base.

## Round 2: the protocol and its timing

| Turn | What | Time |
|---|---|---|
| 1 | Design note (≤ 800 words), diary, commit | 16:32–16:44 |
| — | Blind judge (rubric written first) and blind reviewer (protocol written first), Claude subagents, clean checkouts | ~20 min |
| 2 | Each cell gets its own review; revise, implement, test, commit | 17:12–17:40 |
| — | Coordinator: gates and hidden suite | |
| 3 | Report: the cell explains its results and what is still fragile; no code changes | 17:48–17:50 |

The key is in `scripts/07-cosplay-r2/results/r2-config-key.json`:
- S: A and F (high), B and H (low).
- W: C and G (high), D and E (low).

## Round 2: scores

| Cell | Task | Thinking | Design score /25 (judge) | Errors in design | Own suite | Hidden suite |
|---|---|---|---|---|---|---|
| F | S | high | 22 | 1 | 214/214 | 11/11 |
| H | S | low | 22 | 2 | 198/198 | 11/11 |
| A | S | high | 20 | 1 | 202/202 | 11/11 |
| B | S | low | 20 | 0 | 184/184 | 11/11 |
| D | W | low | **23** | 0 | 178/178 | 36/36 |
| E | W | low | 22 | 4 | 243/243 | 36/36 |
| C | W | high | 22 | 0 | 175/175 | 36/36 |
| G | W | high | 19 | 3 | 236/236 | 36/36 |

All eight cells finished with:
- `tsc -b` clean;
- for S, `rust/build.sh --test` passing, with a committed `.wasm` that the build reproduces byte for byte;
- a report turn that changed no code.

### What separated the designs

- **S: the float trap.** The original's entropies are Python floats: `0.0` for `.bss`, `3.0` for `.eh_frame_hdr`,
  and `-0.0` in libtlv. The worker's `pyjson.dumps` writes integral numbers as ints, so without a marker every tile
  holding such a value hashes differently.
  - F measured this in its design probe (`747af4aa4c2bf885` with `0.0`, `5f555e1a705ba116` with `0`).
  - H and B missed it.
  - A and F planned a `Number` subclass. The review showed that `big()` at the door, and vitest's `toEqual`, see
    such an object as `{}` or as unequal. The marker therefore has to be removed after hashing.
- **W: the synchronous door.** A host call from QuickJS is synchronous, while the worker's App methods are async.
  Every design handled that.
  - The trap was re-entering the bench's own runner for `workspace.run()` or `tiles`: that disposes the QuickJS
    context that is running the snippet. G's design did this, and E's did it in one path. The reviewer reproduced
    it as `QuickJSUseAfterFree: Lifetime not alive`.
  - Nobody saw a second point before review: the original's `workspace.run()` empties the eval's logs, changed list
    and evidence (`Runner.reset`, `bench.py:426-431`).

### Low against high

At design time low thinking scored as well as high. In W both low cells scored above both high cells. At
acceptance, every cell passed. The task difficulty that separated the designs was absorbed by the review turn: each
cell's review named its main trap, and each cell fixed it.

### What the harness got wrong (and the corrections)

- **`-0` against `0`, fixed before scoring.** Vitest's `toEqual` tells `-0` from `0`. The harness serialized the
  port's values through `JSON.stringify` (which writes `-0` as `0`), while the oracle kept Python's `-0.0` as `-0`.
  `sections-libtlv` would have failed for every port. Found through a review's remark; fixed before any cell was
  scored.
- **Tiles that name the state folder, fixed after scoring.** All four W cells failed W 11 (`workspace.tile('bytes')`)
  and M 0 (`setParam`), on the `bytes` tile's hash alone. That tile's `stream` names
  `<state>/ui/fixtures/formats/proto.hex`, which the original hashed with its own temporary path. No port can
  reproduce that. As `live.test.ts` does, the expected hash is now the tile's hash computed with the worker's path.
  - The version before the fix is kept: `results/hidden-r2.v2-before-rehash.test.ts`.
  - The first scoring is in `results/score/*-hidden.txt`; the rescoring is in `*-hidden-v3.txt`.
- **Load.** The first gate run, with eight suites in parallel, failed 4–10 tests per cell on vitest's 5 s timeout.
  Run one at a time (`*-suite-seq.txt`), every suite passes.

## Round 2: what was merged

The best-scored design of each task was merged into `rewb-001/standalone-port`. On the branch after both merges:
`tsc -b` clean, 220/220 tests, and the whole hidden suite 47/47.

- **S: F**, merge `67a8133`. It adds:
  - `rust/rewb-wasm/src/elf.rs`, with the `object` crate, `default-features = false`;
  - `web/src/worker/{elf.ts,ops_ui.ts,closest.ts}`, ops in `engine.ts`, and the float marker in `pyjson.ts`;
  - `web/src/test/engine-sections.test.ts`, with `golden/engine-sections.json` recorded from the original.
- **W: D**, merge `7187932`. It adds:
  - the sync cores and async wrappers in `web/src/worker/app.ts`;
  - `BenchHost.adopt` for `workspace.run()`;
  - the route;
  - `web/src/test/ws.test.ts`.

  There was one conflict, in `host.ts`: D's `adopt()` next to F's `dispose()`. Both were kept.

Both reports name what is still fragile (design notes 09 and 07, section "Report").
- **F:**
  - `elf.ts:56` blames every non-ELF on the Mach-O loader;
  - `ops_ui.ts:76` uses `parseInt` where Python uses `int(at, 16)`;
  - no `sha256` in evidence.
- **D:**
  - `runForEval` does not hand over the fresh runner's context, so the next change queues a refresh instead of
    building tiles inline;
  - `runMainNow` cannot fetch a recording.

The other six cells' notes, diaries and probes are in the ticket. Their code stays on their branches
(`cosplay-r2/{a,b,c,e,g,h}`).

## The user track

Four cells, one run each, from branch `user-base`. That branch is `07217bd` plus an invented fixture.

| Cell | Task | Thinking | Time | Answers | Port = original on its workspace |
|---|---|---|---|---|---|
| A | T: describe `logger-dump.bin`, headless | high | 33 min | 7/7 | yes (17 tiles) |
| B | T: describe `logger-dump.bin`, headless | low | 14 min | 3 of 7 fully right | yes (10 tiles) |
| C | P: questions in the page | low | 28 min | all right | yes (3 tiles) |
| D | P: questions in the page | high | 25 min | all right | yes (4 tiles) |

### Task T: an invented format

Every format in the repository is described somewhere; the `.dwx` grammar, for example, ships in
`fmt_formats.js:573-583`. So `scripts/08-cosplay-u/scripts/01-make-logger-dump.py` invents one: a data logger's
dump, with its truth. It has:
- a 32-byte header with a `crc16/ccitt-false` over bytes 0–29;
- a channel table of four entries;
- 144 records of 10 bytes (status, four `i16` values, `sum8`);
- a name table and a trailer.

Two faults are planted: records 40–42 are flagged faulty, and record 97 has a value bit flipped after its checksum.
The workbench's own `explore.checksum` finds the header CRC uniquely.

- **A** got every answer right. It found the three faulty records with their flag `0x02` and `0x7fff` humidity, and
  pinned record 97's damage to the pressure's low byte (`0x2780` against neighbours at `0x2784`).
- **B** got the header, the header CRC, the temperature column and the extremes right, but misaligned the record:
  - it put a "status" byte at +8 (the high byte of wind), concluding that there is no per-record fault flag;
  - it decoded pressure as "1000 + raw × 0.1" from one byte, and wind as 10.015 m/s;
  - it blamed record 97 on the stored checksum byte.

  Its "sum8 of the first 8 bytes" works on this file only because wind's high byte is always zero.

### Task P: the page

The page cells drove the app through an isolated, headless `@playwright/mcp`, by way of Pi's `pi-mcp-adapter`
(`--mcp-config` per cell; the tool allowlist has to name `mcp`). Each made about 90–110 browser calls: clicks,
snapshots, evaluations, typing, screenshots.

Both answered everything as the original does:
- the rename bytes for preset 12 "Matinee", `02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03`;
- `xor8` over the body;
- 26 frames sent by the app, and 168 messages in all (D reconciled the two: 148 frames and 20 ACK runs);
- for `logo.png`: 48×48, color type 6, one IDAT chunk, every CRC right.

### What the users found (checked by the coordinator)

| Finding | Reported by | Checked | Kind |
|---|---|---|---|
| The Script drawer does not show the state that actions write into the script until Run or Save | P (D) | `ScriptPanel.tsx:9` shows the cached run's `script`; the original page not checked | page bug in the port |
| A producer (`state` bench, "Start") hangs at "starting · 0 items" without saying it is not in the browser yet | P (D) | producers are not ported (task rd76) | not computed yet, silent |
| A refused read says "Use --allow-read …", the Python server's advice | P (D) | the worker repeats the original's message | message for the browser |
| Workspaces do not survive a reload | P (C, D) | OPFS persistence not built (task d8s4) | not computed yet |
| `explore.checksum` with a negative `at` and `size > 1` "looks at the wrong bytes" | T (A) | a negative `at` names the checksum's **last** byte (`fmt_tools.js:117`): `at: -1, size: 2` finds it | doc gap, not a code bug |
| One bad sample makes `explore.checksum` answer `[]` with no sign of near misses | T (A, B) | by design (`list.every`) | upstream usability |
| `.of(fn)`, `.as()` on a source, `.issues().as()`, a misspelt field: messages that do not say what to do | T (A, B) | the original gives the same messages (`scripts/08-cosplay-u/bugs/`) | upstream usability |
| The workspace list shows the script's first comment line, not the name | P (C) | as in the original (`Workspaces.list`) | upstream design |

The fidelity check (`scripts/08-cosplay-u/scripts/04-score-u.sh`) runs every delivered workspace in the original and
in the port. All four are equal, hashes included: the port matches the original on scripts that users wrote, not
only on presets.

### An incident: `pkill -f vite`

Cell A ended its run with `pkill -f "vite"`. That killed:
- every process on the machine whose command line contains "vite": the coordinator's three dev servers and a
  scoring loop;
- A's own Pi process, whose prompt contains the ticket path `…standalone-vite-…` (exit 143).

A had committed its work first, so nothing was lost; the loop was rerun. Isolation checks that look at what a cell
*reads* cannot see this. Briefs need a rule about processes: stop only what you started, by PID.

## Process findings

- **Diaries are written at the end when the task is a document.** In round 2's design turn, every cell wrote its
  diary in the last 15–40% of the turn. In the user track the cells that worked in many steps started their diaries
  in the first minute (A, C, D), and B again wrote at the end.
- **No W cell read the guide.** Two of four S cells read parts of it, and none of the user cells did: the
  documentation they used was the libraries' comments and the presets.
- **Reviews carry most of the value.** Every load-bearing review item was right (checked against the original before
  sending). In the two reports read in full (F, D), the item each cell names changed its implementation in a way the
  hidden suite would otherwise have failed (F: the float marker; D: `workspace.run()` emptying the eval's host).

## Files

| What | Where |
|---|---|
| Round 2: prompts, launchers, oracle recorder, hidden suite, keys, scores, transcript metrics | `scripts/07-cosplay-r2/` |
| Round 2: blind verdict and reviews | `scripts/07-cosplay-r2/judge/` |
| Round 2: cells' notes and diaries | `design-doc/04…11-cosplay-*-design.md`, `diary/04…11-diary-cosplay-*.md` |
| Judge and reviewer diaries | `diary/12-diary-judge-r2.md`, `diary/13-diary-review-r2.md` |
| User track: prompts, MCP configs, format generator and truth, scorer, bug reproductions | `scripts/08-cosplay-u/` |
| User track: reports, workspaces, screenshots | `various/user-{A,B,C,D}/`, `diary/14…17-diary-user-*.md` |
