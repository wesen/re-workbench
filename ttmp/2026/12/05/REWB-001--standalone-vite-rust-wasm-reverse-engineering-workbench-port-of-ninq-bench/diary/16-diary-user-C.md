---
Title: 'Diary: user-C'
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - wasm
    - rust
DocType: diary
Intent: short-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T22:40:00-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: user-C — using the REWB workbench as a user

Role slug: `user-C`. Worktree `cosplay-u-c`, app at `http://localhost:5313/` (already running). I am a user here, not
a developer: I did not change `web/src/`, `rust/`, `imports/` or `golden/`. Deliverables are in
`various/user-C/`.

## Step 1: Orientation, diary, and reaching the `dsp` bench

I read `AGENTS.md`, the user docs (`imports/epson-driver-2026-12-05/tools/ninqlib/ui/agent.md`), the presets and
the `fmt` format definitions, then drove the page with the Playwright MCP browser. I created this diary with docmgr
(it made `04-diary-user-c.md`) and renamed it to `16-diary-user-C.md` as instructed.

### Prompt Context
**User prompt (verbatim):** "You are a coding assistant running inside pi, a coding agent harness. … Today you are a **user** of the workbench, not a developer: you use it to answer questions, and you report what got in your way. … Your git worktree is the current directory, on its own branch. … You are a subagent with the role slug `user-C`."
**Assistant interpretation:** Use the running page as a person would (menus, script editor, tiles, controls), answer the three questions, and write `report.md` + `logo-chunks.js` + `screenshots/`.
**Inferred user intent:** Exercise the workbench end to end and produce evidence-backed answers plus honest friction/bug reporting.
**Commit (code):** none yet.

### What I did
- Read the docs and presets; mapped bench titles to preset files (`Renaming a preset on an old DSP` = `i-dsp.js`, `Widgets over the bench's own state` = `j-state.js`).
- Opened `http://localhost:5313/` (landing `#agent`), opened the **Workspace** dropdown and selected the DSP bench.
- In `controls`: typed `Matinee`, moved the preset slider (click landed on 8, ArrowRight, then `stepUp` in the DOM to 12).

### Why
The task says to answer from what the page shows; I needed to find where each answer lives.

### What worked
The dropdown lists all benches; the DSP bench opened live (no "Replay" banner) with 15 tiles.

### What didn't work
Nothing failed here. The only friction: landing is `#agent`, and the dropdown shows bench titles, not workspace
names/preset ids, so I had to read the presets to know which title was `i-dsp` / `j-state`.

### What I learned
The page's dropdown entries are bench titles; the workspace name (and URL hash) is the preset name without its
group letter.

### What was tricky to build
N/A (no code).

### What warrants a second pair of eyes
N/A.

### What should be done in the future
Show the preset id or group in the Workspace dropdown; make the landing page a list of benches.

### Code review instructions
N/A.

### Technical details
Playwright MCP: `browser_navigate`, `browser_select_option` on the `Workspace` combobox, `browser_click`,
`browser_type`, `browser_evaluate` for the range input value only.

## Step 2: Answer the `dsp` questions

I read the rename bytes from the **Rename preset 12 to "Matinee"** tab, the checksum from the
**Which checksum? (every body the app sent)** tab, and counted the frames/messages from the frames and decoded
tables. I confirmed the counts through `window.__rewb.store` (`bench("dsp").tiles.frames.value` length 26,
`decoded.value` length 168, bySide app 26 / dsp 142) because the tables are scroll tables without a footer count.

### Prompt Context
**User prompt (verbatim):** see Step 1 (task Questions 1a–1c).
**Assistant interpretation:** Answer bytes, checksum and counts from the bench.
**Inferred user intent:** Verify the DSP bench really produces the wire bytes and expose the checksum reasoning.
**Commit (code):** none yet.

### What I did
- Set name/preset, opened the rename tab: `02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03`.
- Opened the checksum tab: `algo xor8`, `from 0x0`, `to the checksum`, `at -1`, `size 1`, "xor8 of every byte before it, in all 10".
- Counted frames (n=1…26) and messages (n=1…168).

### Why
The task asks for the exact wire bytes (not hand-built) and the checksum's range.

### What worked
All three answers are read straight off tiles. The "read back" row confirms the wire bytes decode to `name of preset 12 = "Matinee"`.

### What didn't work
The checksum and rename answers are on hidden tabs (behind `Messages starting 8f, lined up` and the badge), and the
tab labels are truncated; I found them by reading `i-dsp.js`. The tables show no row count.

### What I learned
The checksum is the last unescaped body byte; the `03` in the body is escaped as `1b 83`; ACKs are a separate
"between" stream.

### What was tricky to build
N/A.

### What warrants a second pair of eyes
The discrepancy 168 vs "58 messages between 2": 110 DSP meter frames are filtered in the sequence tile. Worth
making this explicit in the UI/doc.

### What should be done in the future
Add row counts to table footers; name tabs fully (or keep the produced-bytes tile always visible).

### Code review instructions
N/A.

### Technical details
Evidence: `various/user-C/screenshots/dsp-bench.png`, `dsp-rename-matinee.png`, `dsp-checksum.png`,
`dsp-every-message.png`.

## Step 3: The `state` bench (move / undo / redo)

Opened "Widgets over the bench's own state", dragged "Name the remaining remote commands" from todo to done, then
Undo (↶) and Redo (↷), opening History after each action.

### Prompt Context
**User prompt (verbatim):** see Step 1 (task Question 3).
**Assistant interpretation:** Record the board after each step and the History entries.
**Inferred user intent:** Check that the bench's state, undo and history are understandable from the page.
**Commit (code):** none yet.

### What I did
Dragged the card; captured the board; opened History; clicked Undo; captured; opened History; clicked Redo;
captured; opened History.

### Why
The task asks what the page shows and what the bench's history says.

### What worked
Board counts: before 2/2/2 → after move 1/2/3 → undo 2/2/2 → redo 1/2/3. History entries, newest first:
`person tasks/move`; then `person undo #0` above it; then `person redo #0` above both. The History caption says
"Changes to this workspace, newest first. ↶ puts the bench back as it was after that step (you can undo that too)."

### What didn't work
The board's third column is clipped by the neighbouring panel at the default layout, so the moved card is only
partly visible ("Nam rema…"). The History popover closes when you click a toolbar button, so I had to reopen it.

### What I learned
Undo/redo are themselves history entries ("undo #0", "redo #0"), not just a pointer back.

### What was tricky to build
N/A.

### What warrants a second pair of eyes
N/A.

### What should be done in the future
Give the board more width by default, or let the columns wrap.

### Code review instructions
N/A.

### Technical details
Evidence: `state-1-before.png`, `state-2-after-move.png`, `state-2-history.png`, `state-3-after-undo.png`,
`state-3-history.png`, `state-4-after-redo.png`, `state-4-history.png`.

## Step 4: New workspace `logo-chunks`; a reload loses it

Created the workspace with **New** → name `logo-chunks` → **Blank**, then wrote the script in the **Script**
editor and saved it. The first version's leading comment was `// logo-chunks: PNG chunk table and …`; the
Workspace dropdown then showed that whole line as the workspace's title (the list uses `header(source)[0]`), so I
made line 1 `// logo-chunks` with the description on line 2. The bench shows width 48, height 48, color type
`rgba`, bit depth 8, IDAT chunks 1, all three chunk CRCs `right` (IHDR 13, IDAT 1149, IEND 0), and the IHDR hex
tile.

Mid-session the MCP browser page came back as `about:blank`. Navigating back to `#logo-chunks` fell back to
`#agent`, and `info.workspaces` had no `logo-chunks`: user workspaces live only in the worker's memory
(`web/src/worker/workspaces.ts`: "Kept in memory here; `persist` (OPFS, later)"), so a reload/new context drops
them. I recreated the workspace from the saved file and took the final screenshot.

### Prompt Context
**User prompt (verbatim):** see Step 1 (task Question 2 and "Deliverables").
**Assistant interpretation:** Build the bench in the page's editor, save the script as a file, and report answers.
**Inferred user intent:** A realistic self-authored bench over a real fixture, plus evidence the editor works.
**Commit (code):** none yet.

### What I did
- New → `logo-chunks` → Blank → Script → paste → Save ("saved and ran").
- Script decodes `ui/fixture('formats/logo.png')` with `png`, builds a chunk table with `crcRight` from
  `file.chunks[i].leaves()…check.ok`, a summary table, and a hex tile of chunk 0.
- Saved the final text as `various/user-C/logo-chunks.js`.
- Recreated the workspace after the reload and re-took `logo-chunks-final.png`.

### Why
The task requires the script in the page's editor, plus a table (type/length/CRC) and an IHDR hex tile, and the
answers read from those tiles.

### What worked
The script runs in QuickJS in the worker; the summary, chunk table and IHDR hex tile all render; the answers match
the fixture. The workspace title became plain `logo-chunks` once line 1 was the name.

### What didn't work
(1) Reload lost the user workspace and all in-memory state. (2) The dropdown title follows the first comment line,
so editing line 1 renamed the entry in the list. (3) The per-field check result needed `leaves()`/`check.ok`,
which the user docs do not mention (I read `fmt.js`). (4) The chunks table's `crcRight` column was cut off until I
hid the Script panel to widen the tiles.

### What I learned
`crcRight` is available per chunk leaf; the workspace display title is the script's first comment; OPFS
persistence is not built yet.

### What was tricky to build
Getting CRC status per chunk, because `ui.hex` leaves carry `check` but the decoded value (`chunks.run()`) does
not. Reading the leaves per chunk was the way.

### What warrants a second pair of eyes
Whether the workspace title should be the first comment line or the name/bench title. And the persistence gap is
worth stating in the user docs prominently.

### What should be done in the future
Persist user workspaces (OPFS); document `.leaves()`/`check` for users; show non-truncated table columns.

### Code review instructions
N/A.

### Technical details
Evidence: `screenshots/logo-chunks.png` (before the title change), `screenshots/logo-chunks-final.png`.
The final script is `various/user-C/logo-chunks.js`; the report is `various/user-C/report.md`.

## Step 5: Report

Wrote `report.md` with the three answers (each with the tile and control used), the friction log, and three
findings classified as: persistence (not computed yet), workspace-title (bug/quirk), message-count wording
(doc/UI gap). Copied cited screenshots into `screenshots/` and committed.

### Evidence and commits
- Commit: see the last commit on this branch ("REWB-001 user-C: …").
- Files: `various/user-C/report.md`, `various/user-C/logo-chunks.js`, `various/user-C/screenshots/`,
  `diary/16-diary-user-C.md`.

### Noteworthy decisions or failures
- I answered the counts from the page's tables and confirmed them through `window.__rewb.store`; the report says
  where the store was used.
- The MCP browser reset to `about:blank` mid-session; the first `logo-chunks` was lost, which is itself the
  persistence finding.

### Remaining requirements and next action
None from the brief. A follow-up could be to test persistence once OPFS lands, and to re-check whether the
Workspace dropdown should show names or first comments.
