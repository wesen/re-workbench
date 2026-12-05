---
Title: 'Diary: user-A (cosplay: use the workbench as a user)'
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
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T17:12:03.948236898-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: user-A — using the workbench to describe an undocumented format

Role: subagent `user-A`, a **user** of the REWB workbench, not a developer of it. The task is to work out an
undocumented data-logger format (`ui/fixtures/formats/logger-dump.bin`) with the workbench's own tools and write a
workspace that describes it, then report answers, friction and bugs.

## Step 1: Orientation — the rules, the bench docs and how to run a workspace headless

Read `AGENTS.md` (diary rules, frontend-only app, `imports/` read-only), then the user documentation
`imports/epson-driver-2026-12-05/tools/ninqlib/ui/agent.md` (how a bench script is written: `ui.bench`, tiles,
widgets, `ninq/fmt`, state), the presets that are worked examples of format describing
(`d-file-format.js`, `i-describe.js`, `i-unknown.js`, `i-scan.js`), and the head of `js/fmt_tools.js`
(`explore`, `explore.checksum`, `explore.align`, `frames`, `session`) and of `js/fmt.js` (checksum algorithms).

### Prompt Context
**User prompt (verbatim):** "Your task: use the workbench (REWB) … The task: describe a format nobody has described
A memory dump was pulled off a data logger that nobody documented: `ui/fixtures/formats/logger-dump.bin` in the
workbench's file system … Work out the format with the workbench, and write a workspace that describes it."
(with the full brief quoted in the report; the short form is enough here since the brief is the whole ticket)
**Assistant interpretation:** Act as a user of the app: inspect a binary with the workbench's analysis tools
(`explore()`, `explore.checksum`, `explore.align`, `frames`, grammars, `decode`), deliver a workspace script plus a
report, and log friction and bugs. Do not change the app.
**Inferred user intent:** Find out whether a newcomer *user* can actually describe an unknown binary with this
workbench, and what gets in the way.
**Commit (code):** n/a (orientation)

### What I did
- `ls`/`git log` in the worktree; read the ticket `index.md`.
- Read `ui/agent.md` in full (235 lines), the four format presets, the head of `fmt_tools.js` and the checksum
  section of `fmt.js`.
- Looked at how the tests run a workspace headless: `web/src/test/live-helpers.ts` (`testApp()`, `app.create`,
  `app.run`), `web/src/test/live.test.ts` (which presets live in the worker), `web/src/worker/app.ts`
  (`run`, `create`, `eval`).
- `cd web && pnpm install --frozen-lockfile --offline` → "Done in 305ms using pnpm v10.13.1".
- Created this diary with `docmgr doc add --ticket REWB-001 --doc-type diary --title "Diary: user-A (cosplay: use the
  workbench as a user)"` (it came out as `04-diary-user-a-cosplay-use-the-workbench-as-a-user.md`) and renamed it to
  `14-diary-user-A.md` as the brief says.
- Wrote a temporary probe runner `web/src/test/user-a-probe.test.ts` that reads `PROBE_SCRIPT`, creates and runs the
  workspace in the worker, and prints `out.problem`, logs and every tile (value/error/evidence); optional
  `PROBE_EVAL` runs one eval afterwards.

### Why
The brief allows this runner but requires it to be removed from `web/src/test/` before committing; a copy stays in
the ticket's `scripts/`.

### What worked
`pnpm install --frozen-lockfile --offline` worked from the existing pnpm store.

### What didn't work
Nothing yet.

### What I learned
`ui/agent.md` documents the *bench* (tiles, widgets, `ninq/fmt` grammar DSL, checksums, `session`) well enough to
start; the presets `i-describe.js` and `d-file-format.js` are the closest worked examples for "describe a format".

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
`golden/bundle/state/ui/fixtures/formats/logger-dump.bin` is 1587 bytes. First bytes: `57 58 4c 37 03 00 20 00 …`
(`WXL7`). I will not read the producer's source: `xxd` is allowed only to glance.

## Step 2: Working out the format with the workbench's tools, and writing `logger-dump.js`

Short form of a long afternoon: four headless probe runs (`explore()`, `explore.align`, `explore.checksum`, a bit
census over the records) settled the layout, the two checksums, the faulty records and the damaged one; a fifth
probe showed the file in the browser (New → Blank → Script → paste → Save) with no tile errors.

### Prompt Context
**User prompt (verbatim):** see Step 1 (the brief), plus its tool paragraphs: "**Use the workbench's tools for the
analysis** (`explore()`, `explore.checksum`, `explore.align`, `frames`, grammars and `decode`): they are what this
test is about. You may glance at bytes with `xxd`, but every answer must come from a tile of your workspace."
**Assistant interpretation:** Find the structure with the tooling, then write the grammar and the tiles; the tiles
must show each answer.
**Inferred user intent:** Test whether the workbench's own tools are enough to describe an unknown binary.
**Commit (code):** see Step 3 (this step's work is committed there).

### What I did
- Probe 1 (`explore(file).strides()/counts()/strings()/entropy()`): stride 10 over the whole file, and the strings
  found at 1503–1587 — "Air temperature", "Relative humidity", "Pressure (QFE)", "Wind speed", "degC", "%", "hPa",
  "m/s", "WEND". So there is a string table at the end and records of 10 bytes.
- Probe 2 (`explore.align` on 12 record slices, `explore.checksum` on the header and on the directory entries):
  align's last row said `{'at': -1, 'guess': 'checksum', 'as': 'u8.check(sum8())', 'why': 'sum8 of every byte before
  it, in all 12'}` — the record's checksum, found. `explore.checksum([header], { at: 0x1e, size: 2 })` gave exactly
  one hit: `crc16/ccitt-false`, `from: 0`, `to: 30`, `endian: 'le'`.
- Probe 3/4: `explore.checksum(records, { at: -1, size: 1 })` over **all 144** records returned `[]` while the same
  call over 4 records returned `[{ algo: 'sum8', from: 0 … }]`. That turned out to be the answer to one question:
  one record's sum is wrong, and the tool says nothing about which sample failed. (Record 97.)
- Probe 5/6: one record (`02 61 00 ff 7f 82 27 00 00 8a`, #40) differed in three bytes from every other record.
- Probe 7: a bit census over the 144 records. Bits set *only* in records 40, 41, 42: byte 0 bit 1 (`0x02`), byte 3
  bit 7 (`0x80`), byte 4 bits 0–6 (`0x7f`). Byte 8 is `0x00` in all 144. The header's crc16 was confirmed over
  0x00–0x1d only; the u32 at 0x08 (40417) is not a checksum of any region the region/algorithm sweep tried.
- The workspace: grammar `LoggerDump` = header / channel entries / records / string block / footer, every part with
  a `.doc()`, both checksums as `.check()` (so the faults and the damage arrive as `.issues()`), plus tiles:
  `summary`, `hex`, `tree`, `header`, `layout`, `recordLayout`, `channels`, `records`, `problems`, `sums`,
  `headerCrc`, `faults`, `extrema`, `tools`, `docs`, `deps`.
- In the browser: `pnpm dev`, then New → Blank → Script → paste `logger-dump.js` → Save; 16 tiles, `problem: null`,
  no tile error, screenshots in `various/user-A/shots/`.

### Why
The brief asks for the workbench's tools to be the means, and for each answer to be citable to a tile.

### What worked
`explore.align` read the record layout off 12 records almost as a table (constant / a few values / varies / a
checksum at -1 with the algorithm), and `explore.checksum` found the header's crc16 in one call. `.check(sum8())`
with no `.over()` (it covers the bytes of the record before the field) is exactly the record's rule, and `.issues()`
then lists the faults and the damage in one place.

### What didn't work
- **A wrong first reading of the record.** I read the ten bytes as four big-endian u16 + a status byte + a sum,
  which made the third value 11.0–13.0 (so "wind") and the fourth 998.4–1005.1 hPa (pressure) — i.e. it put
  pressure in the slot the channel table calls wind. Everything else in the file is little-endian (header u16s, the
  crc16, the directory offsets), and once read as **flags, then four little-endian u16**, the four values are
  8.9 °C / 70 % / 1009.4 hPa / 3.1 m/s, in the channel table's own order, and the 3 odd records show
  `humidity = 0x7fff` — a "no reading" sentinel — under a flag of `0x02`. The endianness of the file was the clue;
  the tooling never told me I had it wrong.
- `explore.checksum` over all 144 records: `[]`, with no hint that one sample disagreed. A user who trusts the tool
  concludes "no checksum here".
- `explore.checksum(samples, { at: -2, size: 2 })` finds nothing even when the last two bytes *are* the checksum:
  with a sample I built myself (`01 02 03 04 05 06 1c d7`, crc16 of the first six = 0xd71c), `at: 6, size: 2`
  returns `crc16/ccitt-false from 0 to 6` and `at: -2, size: 2` returns `[]`.

### What I learned
The file is little-endian everywhere; a record is `flags: u8`, `u16 le × 4` (temperature ×0.1 °C, humidity %,
pressure ×0.1 hPa, wind ×0.1 m/s), `sum8: u8`. The header ends with crc16/ccitt-false over its first 30 bytes.

### What was tricky to build
`.of(<function>)` is not lazy: `ui.table().of(() => …)` becomes a tile value holding a function and fails at
"problem: A plain function can't go here." Tiles have to be builders (`id: s => tile`) when they read the file.

### What warrants a second pair of eyes
The header fields at 0x08 (40417) and 0x13 (1) and 0x1c (0) are guesses; the docs say so. Whether `WXL7` is the
magic or the station name is undecidable from one file.

### What should be done in the future
`explore.checksum` should say "3 of 144 samples did not match" instead of returning `[]`; and negative offsets with
`size > 1` should count from the end properly.

### Code review instructions
Read `various/user-A/logger-dump.js` top to bottom (the grammar, then the tiles) and run it with the probe in
Step 4; check the `problems`, `sums` and `faults` tiles against the bytes.

### Technical details
Tools used: `explore().strides/counts/strings/entropy`, `explore.align(...).suggest()`, `explore.checksum`, a
hand-written bit census, and the grammar's own `.check()`. Every command was `PROBE_SCRIPT=… pnpm vitest run
src/test/user-a-probe.test.ts --silent=false --reporter=verbose` in `web/`.

## Step 3: The report, the fields drawn from the grammar, and the browser check

Short form. The tiles that list fields are now built from the grammar itself (`decode(...).leaves()` and
`.tree()`), the report is written with a tile behind every answer, and the workspace was checked once more in the
page (17 tiles, `problem: null`, ~270 ms, no tile error).

### Evidence and commits
- `logger-dump.js`: `header`, `layout` and `recordLayout` no longer carry hand-written offset tables; they read
  `leaves()` (path/name/start/end/kind/value/doc/issue/check) and `tree()` (the parts with their spans), so the
  tables cannot drift from the decoder. New tile `damaged` (records 95–99 side by side) so answer 6 has a tile.
- `report.md`: the seven answers, each naming the tile that shows it; the friction log (nine entries); five bugs
  with steps, expected, happened, exact output and a classification (tool bug / doc gap / not in the browser yet);
  and a "what one more file would settle" section.
- Browser: `pnpm dev`, New → Blank → Script → paste → Save works; screenshots in `various/user-A/shots/`
  (`saved.jpg`, `x-problems.jpg`, `x-faults.jpg`, `x-hex.jpg`, `y-header.jpg`). The only console error in the page
  is a 404 for a favicon.
- The probe runner is removed from `web/src/test/` and kept at `scripts/06-user-A-probe/` (`user-a-probe.test.ts`,
  `probe-8-negative-at.js` for bug 1, a `README.md`); `git status` in the worktree shows nothing under `web/`.
- Commit: this step's commit (see `git log` for the hash on this branch).

### Noteworthy decisions or failures
- `leaves()` prints the `doc` line as the grammar wrote it (including the `— (units)` suffix), which is what I
  wanted; a hand-written table would have been a second source of truth.
- `explore.checksum` is kept in the `tools` tile on purpose, run on the 143 records whose sums agree: on all 144 it
  answers `[]` (bug 2 in the report). The tile's doc says so.
- One thing I did *not* find: what the u32 at 0x08 (40417) and the bytes at 0x13 (1) and 0x1c (0) mean. The grammar
  says so in their docs rather than inventing a meaning.

### Remaining requirements and next action
All deliverables are in place; the last action is the final commit (Step 4).

## Step 4: Final pass — corrections to the report, the workspace run once more, the commit

Short form. Re-read the report against what the tiles actually show, corrected two claims I could not stand
behind, ran the workspace once more headless (17 tiles, `problem: null`), removed the probe from `web/src/test/`,
and committed.

### Evidence and commits
- Corrections: the string block's extent is stated by the channel table's offsets (the first unit at 60, the block
  75 bytes long), not by a sum of them; the claim about where a record could keep a status byte now says what the
  bytes at `+2`, `+4`, `+8` really are (the high halves of the three values that fit in a byte); friction item 9 no
  longer claims something about the `Look`/`Store` menus that I had not checked (they are colours and the action
  log — I checked `web/src/ui/Menus.tsx`).
- Last headless run: `PROBE_SCRIPT=…/various/user-A/logger-dump.js … pnpm vitest run src/test/user-a-probe.test.ts`
  → `problem: null`, 17 tiles. The probe file was then deleted from `web/src/test/`; `git status` shows nothing
  under `web/`.
- Commit: this step's commit (the hash is the last `REWB-001 user-A:` entry on this branch).

### Noteworthy decisions or failures
- I left one plausible-but-unproven thing in the grammar's docs rather than inventing a meaning: `recordFormat`
  (`0x13` = 1) and `reserved` (`0x1c` = 0), and `station` (0x08 = 40417). The report lists them under "what I could
  not settle".
- Nothing in `web/src/`, `rust/`, `imports/` or `golden/` was changed by me (`git status` is clean apart from my
  own folder, diary and scripts).

### Remaining requirements and next action
Nothing left for user-A. The next agent (a judge, or a reader) can open `various/user-A/logger-dump.js` in the app
(New → Blank → Script → paste → Save) or run it with `scripts/06-user-A-probe/`, and read
`various/user-A/report.md`.
