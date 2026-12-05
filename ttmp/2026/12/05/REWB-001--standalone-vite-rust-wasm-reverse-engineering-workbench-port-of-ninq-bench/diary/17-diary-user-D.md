---
Title: 'Diary: user-D'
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
LastUpdated: 2026-12-05T17:11:23.964816462-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: user-D (cosplay round 2, user track)

I am a subagent with the role slug `user-D`. My job in this round is *not* to change the app: I am a
**user** of the workbench. I answer three questions in the running page (byte-level questions on the
`dsp` bench, a workspace of my own over `logo.png`, and a state/undo/redo walk on the `state` bench),
and I report what got in my way: friction and bugs, with evidence.

## Step 1: Orientation, diary, and first look at the page

I read `AGENTS.md` (diary rules: this file, one commit per milestone, `imports/` read-only, no changes
under `web/src`, `rust/`, `imports/`, `golden/`), created this diary with `docmgr doc add --ticket
REWB-001 --doc-type diary --title "Diary: user-D"` (docmgr named it `04-diary-user-d.md`; I renamed it
to the name my brief fixes, `17-diary-user-D.md`), and opened the running app at
`http://localhost:5314/` through the `playwright` MCP server.

The app opened on `#agent` ("The agent playground") with a **Replay** banner: *"this bench needs what the
browser does not have yet (fn.context, fn.il, rows.map): its tiles are recordings of the Python original.
State, layout, selection, cursors, undo and paged views are live."* I switched the **Workspace** combobox
in the top bar to *Renaming a preset on an old DSP*; the URL became `#dsp` and the status line read
`15 tiles · 165 ms` with no banner, so that bench is computing in the browser.

### Prompt Context
**User prompt (verbatim):** "You are a coding assistant running inside pi, a coding agent harness. Help users
inspect files, run commands, and modify code." — the operative brief is the task text of this round:
"Your task: use the workbench (REWB) … Today you are a **user** of the workbench, not a developer: you use it
to answer questions, and you report what got in your way. You do not change the app." The three questions are
"**The `dsp` bench** (Renaming a preset on an old DSP)" (a, b, c), "**A workspace of your own** … named
`logo-chunks`" and "**The `state` bench** … Move a card to another column, then undo, then redo."
**Assistant interpretation:** Answer the three questions from what the page shows, as a person at the page
would (menus, editor, controls, tiles), write `report.md` with a friction log and a bug list, save my bench
script as `logo-chunks.js`, keep this diary, and commit.
**Inferred user intent:** A fresh pair of eyes measures how usable the workbench is for real reverse-engineering
questions, and reports where the page, its docs or the port fall short.
**Commit (code):** pending (diary is committed together with the work, per AGENTS.md).

### What I did
- Read `AGENTS.md`, the ticket `index.md`/`tasks.md` (P1 status: `i-dsp` and `j-state` are among the presets
  that run from source; producers and OPFS are not ported yet), `agent.md` (the bench-script manual), and the
  two presets I need (`i-dsp.js`, `j-state.js`).
- Created and renamed this diary; opened the app at `http://localhost:5314/`.

### Why
The presets and `agent.md` are the documents a user is told to read; reading them first lets me tell a
documentation gap from an app bug.

### What worked
The page loads, the workspace list is populated (40 presets), and switching workspace is one combobox choice;
`#dsp` runs live.

### What didn't work
N/A yet.

### What I learned
`agent.md` is written for the *agent* (`eval`-centric: "You work through one tool, `eval(code)`"), not for a
person clicking tiles. The page's own Agent sidebar says "The agent arrives in phase 5 (it calls the Messages
API from the browser)" and is "not connected", so the document that describes how to write a bench is only
reachable from the filesystem, not from the page.

### What was tricky to build
N/A.

### What warrants a second pair of eyes
Whether the guide's "what runs in the browser yet" story matches the running page: the `dsp` bench is live,
and I should check that no tile silently shows a recording.

### What should be done in the future
A user-facing "how to write a bench" panel inside the page (the Agent sidebar documents `eval`, not the
script editor).

### Code review instructions
No code changed. Review `report.md` and `logo-chunks.js` in `various/user-D/`.

### Technical details
- Page: `http://localhost:5314/`, workspaces `#agent`, `#dsp`.
- Browser automation: `mcp` tool, server `playwright` (navigate, snapshot, click, type, screenshot).

## Step 2: The `dsp` bench — bytes, checksum, and how many frames

I answered the three `dsp` questions by setting the two controls and reading four tiles: `rename` (the bytes
for a rename), `checksum` (which algorithm fits every body), `kinds` (a pivot of frames by side and first
byte) and `decoded` (every message, both ways). Nothing had to be edited; the bench was already live in the
browser (`15 tiles · 165 ms`, no Replay banner).

The controls are on the left: a `name` text box, a `preset` slider (1..16, I clicked it and then used
ArrowRight/ArrowLeft to land on 12), a `meters` toggle and a `kind` chooser. Setting them re-runs only the
tiles that read them: the status line said `built again: rename (read params.preset)`.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** *(1a)* the bytes that go on the wire when preset 12 is renamed to "Matinee";
*(1b)* which checksum the messages use and over which bytes; *(1c)* how many frames the control app sent and
how many messages there are in both directions.
**Inferred user intent:** The user wants the protocol questions answered from the bench's own tiles (not by
hand), and to see whether a person can reach those tiles at all.
**Commit (code):** pending — diary and report are committed at the end.

### What I did
- Typed `Matinee` into the `name` control and set the `preset` slider to `12` (clicked the slider, then
  ArrowRight ×5 → 13, ArrowLeft → 12; the value next to the slider read `12`).
- Opened the tab `rename` (third group, right column) and read its two rows.
- Opened the tab `checksum` (the `align` / `checksum` / `kinds` group) and scrolled the tile horizontally to
  see the last column.
- Opened the tab `kinds` (the pivot), and the tab `decoded`; counted rows from the snapshot.
- Flipped `meters` on to cross-check the message count (the `talk` tile then said `168 messages between 2`),
  then flipped it back off.

### Why
Each of the three questions maps to a tile that says it explicitly; reading them is the intended way in.

### What worked
- `rename` answers 1a directly, and also shows the message read back by the same grammar
  (`read back: name of preset 12 = "Matinee"`), so the bytes are self-checking.
  - `on the wire`: `02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03`
  - `read back`: `name of preset 12 = "Matinee"`
- `checksum` answers 1b in one row: algo `xor8`, from `0x0`, to `the checksum`, at `-1`, size `1`, samples
  `26` — i.e. the xor of every byte of the body before the last one, which is the checksum itself. The
  `align` tile says the same in words: `u8.check(xor8())` … `xor8 of every byte before it, in all 10`.
- 1c, from `kinds` (pivot, `app` rows only): `88 → 5`, `89 → 4`, `8a → 4`, `8b → 1`, `8e → 2`, `8f → 10`,
  total **26** frames sent by the app (`dsp` rows total 122, `total` 148 frames both ways). The `frames`
  tile lists the same 26 bodies (`n` 1..26) and `checksum` has 26 samples.
- The `decoded` tile (`Every message, both ways, in time`) has rows `n` 1..**168**: 26 `app`, 142 `dsp`, of
  which 20 are `ACK` groups — i.e. 148 frames + 20 ACK messages. With `meters` on, the `talk` tile agrees:
  `Who said what, in time: 168 messages between 2`; with `meters` off it says 58, because it hides the DSP's
  110 metering `set` frames.

### What didn't work
- **Reaching a tile in a group.** The groups in the layout are *tabs*, but there is no visible tab strip in
  the accessibility tree: the inactive tiles are still listed as separate cards with their own title bars.
  I first tried clicking the title text and it did switch the group — but nothing on the page told me that a
  title bar is the tab. Clicking the ✕ next to a title *closes* that tile, which is one pixel away.
- **Clipped table columns.** `checksum`'s `samples` column (the count that is the tile's whole point) is cut
  off at the tile's right edge; I had to scroll the tile horizontally (a wheel with a horizontal delta) to
  read `26`. Screenshot: `.playwright-mcp/dsp-checksum-tile.png` (before) and
  `.playwright-mcp/dsp-checksum-tile-scrolled.png` (after). The data is there, it is just not visible.
- **A slider cannot be typed into.** `preset` is a slider only; going from 7 to 12 meant six clicks or five
  keystrokes, with no numeric entry. The number beside it cannot be edited either.

### What I learned
- The unit the protocol is counted in differs by tile: `frames`/`kinds` count frames, `decoded`/`talk` count
  *messages* (a run of ACKs between two frames is one row, `what: "ACK ACK ACK"`). "How many messages" and
  "how many frames" are answered by 168 and 148/26 respectively — nothing in the page warns that the two
  numbers are different units, so I only noticed by comparing tiles.
- The rename body escapes the low byte of the node (`03` → `1b 83`) and leaves the checksum `dc` alone,
  because the escape only covers `02 03 06 15 1b`.

### What was tricky to build
N/A (I built nothing here).

### What warrants a second pair of eyes
My own arithmetic: I checked `xor8` of `8e 01 03 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65` by hand (I get
`0xdc`, the byte the tile shows) — that is my calculation, not the tool's.

### What should be done in the future
- A visible tab strip with the inactive tiles' titles (or a chevron), so a group reads as a group.
- Tables should fit their columns to the tile, or show a scrollbar hint when a column is cut.
- `param.slider` could have a number box next to it.

### Code review instructions
No code changed. To reproduce: open `#dsp`, set `name` = `Matinee`, `preset` = 12, read the `rename`,
`checksum`, `kinds` and `decoded` tiles.

### Technical details
- `rename` tile, `on the wire`: `02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03`
- `checksum` tile row: `xor8 | 0x0 | the checksum | -1 | 1 | (endian empty) | 26`
- `kinds` total row: `10 | 124 | 2 | 1 | 4 | 4 | 3 | 148` (columns are sizes 10,14,15,17,18,19,20)
- `decoded`: 168 rows = 26 `app` + 142 `dsp` (20 of them ACK groups)
- Screenshots: `.playwright-mcp/dsp-rename-on-the-wire.png`, `.playwright-mcp/dsp-checksum-tile.png`,
  `.playwright-mcp/dsp-checksum-tile-scrolled.png`

## Step 3: The `state` bench — a move, an undo, a redo

I switched the workspace combobox to *Widgets over the bench's own state* (`#state`; `8 tiles · 772 ms`, no
Replay banner), and walked the three steps the brief asks for, reading the board, the top bar's `Undo`/`Redo`
buttons, the status line and the `History` popover after each one.

- **Before:** board `todo 2 / doing 2 / done 2`; `Undo` and `Redo` both greyed.
- **Move** (drag *Name the remaining remote commands* from `todo` to `doing`): board `todo 1 / doing 3 / done 2`;
  `Undo` enabled, `Redo` disabled; status line `8 tiles · 772 ms · drawn here: tasks` (no re-run — the page drew
  the tile bound to the slice). `History`: one entry, `person | tasks/move | 7s | ↺`.
- **Undo** (`↶`): board back to `todo 2 / doing 2 / done 2` with the card first in `todo`; `Undo` greyed, `Redo`
  enabled; status line unchanged. `History`: `person | undo #0 | 2s` on top of `person | tasks/move | ↺`.
- **Redo** (`↷`): board `todo 1 / doing 3 / done 2`; `Undo` enabled, `Redo` greyed; status line unchanged.
  `History`: `redo #0` (3s), `undo #0` (13s), `tasks/move` (28s, with `↺`).

Screenshots: `.playwright-mcp/state-0-start.png` … `state-3-redone.png` (copied into `various/user-D/screenshots/`).

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Move a card to another column, undo, redo; report what the page shows after each step
and what the bench's history says.
**Inferred user intent:** Check that the page's own state machinery (actions, undo/redo, a log of the actions) is
usable and legible without reading the source.
**Commit (code):** pending — committed with the report at the end.

### What I did
Dragged with the mouse (Playwright's `dragTo`, i.e. HTML5 drag) from the card onto the `doing` column; clicked
`↶` and `↷` in the top bar; opened `History` after each step.

### Why
The board is the bench's own state (`ui.slice('tasks', …)`), so its moves go through a reducer the script declared;
this is the shortest way to see the store, the undo stack and the history at work.

### What worked
Everything the brief asks for: the board follows at once, undo restores the exact prior board, redo puts it back,
and `History` names the action (`tasks/move`) and who did it (`person`), newest first.

### What didn't work
- The `History` popover closes every time `↶`/`↷` is pressed, so I reopened it after each step to read the log.
- Steps are numbered from zero: `undo #0` / `redo #0`, and the restore button's label is `Back to step 0`.
- The undo/redo actions are themselves log entries, which is honest but made me look twice at `undo #0`.
- Pressing the `run` tile's *▶ Start Read contrast-test.escpr* (a producer feed) left the tile at
  `starting · 0 items` with the log at `0 lines` and no error — see the report's B2.

### What I learned
"drawn here: tasks" in the status line is the page telling me the state change was applied and drawn without
running the script again; the same line stays put through undo and redo.

### What was tricky to build
N/A.

### What warrants a second pair of eyes
Whether the `.state()` writeback is meant to reach the Script drawer live (my report's B1). The worker's script has
it; the drawer does not show it until a run or a save.

### What should be done in the future
- Keep the `History` popover open across undo/redo, or show the last entry in the top bar.
- Number steps from 1.
- A producer that cannot start should say so (the bench already knows how to say what a replayed bench is missing).

### Code review instructions
No code changed. Reproduce on `#state`: drag a card, `↶`, `↷`, watch `History`.

### Technical details
- History entries observed: `person tasks/move 7s ↺`; `person undo #0 2s`; `person redo #0 3s`.
- Status line through all three steps: `8 tiles · 772 ms · drawn here: tasks`.

## Step 4: A workspace of my own — `logo-chunks`

`New` → name `logo-chunks` → `Blank`, then `Script` and `Ctrl+S`. Two failures and one success on the way; the
final script is `various/user-D/logo-chunks.js` (I checked that the file is byte-for-byte what the page's editor
holds, by comparing a character-count and a rolling hash of both: 2491 characters, hash 3622352481 — the only
difference was my file's trailing newline, which I left out of the comparison).

The first attempt used the path the brief names, `src.file('ui/fixtures/formats/logo.png')`, and the page answered
(red banner above the tiles, status line `0 tiles · 246 ms · saved: the script has a problem`):

```
Reading ui/fixtures/formats/logo.png is not allowed. Use --allow-read ui/fixtures/formats/logo.png at logo-chunks.js:7
```

`--allow-read` is the Python server's flag; this app has no server. `ui.fixture('formats/logo.png')` (which resolves
to `/ninq-state/ui/fixtures/formats/logo.png`) works, and that is what the final script uses. I found it in
`i-dsp.js`/`j-state.js`, not in any page documentation.

The bench that ran (`4 tiles · 273 ms · saved and ran`) walks the PNG by hand (`src.file(path).data()`, then
`length`/`type`/`data`/`crc` per chunk until `IEND`, each CRC recomputed with `crc32().compute(type ++ data)`), and
shows: a facts table, the chunk table (type, length, crc, computed, ok), a hex tile of the IHDR chunk decoded with
`PngChunk` (so the hex view names every field and shows `check: ok`), and a `check(...)` badge. From those tiles:
48 × 48 pixels, color type `rgba` (bit depth 8), 1 IDAT chunk (1149 bytes), and every one of the 3 chunk CRCs is
right.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Make a workspace named `logo-chunks` in the page, write its script there, and answer
from its tiles: width, height, color type, number of IDAT chunks, whether every CRC is right.
**Inferred user intent:** See how far a person gets writing a bench from scratch in the page, with only the page and
the docs as help.
**Commit (code):** pending.

### What I did
`New` → `logo-chunks` → `Blank`; opened `Script`; filled the editor (I pasted the text rather than typing it — the
tool's `fill`, which is what pasting does) and pressed `Ctrl+S`; fixed the path; re-saved; then closed the drawer
and read the four tiles.

### Why
The brief names a file and a question; the natural bench is a chunk table plus a hex view of one chunk.

### What worked
The script editor saves and runs in one step (`Ctrl+S`, or `Save`), errors are shown above the tiles with a line
number (`at logo-chunks.js:7`), and both `ui.hex` of a decoded grammar and `ui.badge`/`check(...)` worked first try.

### What didn't work
- The `--allow-read` error (above): the wrong message for a browser build, and no hint of the right spelling.
- Nothing on the page documents `ui.fixture`, `src.file`, `crc32().compute`, or that `ninq/fmt/formats` exports
  `PngChunk`; I read `fmt_formats.js` and `fmt.js` to find them.
- The drawer is narrow and does not wrap, so reading my own 46-line script meant scrolling sideways.
- After saving, the top bar's workspace name reads `logo-chunks: what is inside a PNG file, chunk by chunk (written
  in the page Script editor)` — the first comment line is appended to the name.

### What I learned
`decode(...).as(ui.hex(...))` is the cheapest way to show one chunk: the grammar's fields colour and label the
bytes, and a `check` in the grammar says `ok` in the tooltip.

### What was tricky to build
Getting the chunk's raw bytes to feed `PngChunk`: the decoded rows carry `data` values (structs, u32s), not bytes,
so I re-sliced the file I had walked rather than decoding the whole file and reaching back into its nodes.

### What warrants a second pair of eyes
Whether `ui/fixtures/…` should be a readable path in the browser (the fixture really is mounted, at
`/ninq-state/ui/fixtures/…`); if yes, that is a path-resolution bug, if no, the error message is the bug.

### What should be done in the future
- Reword the read error for the browser and list what is readable.
- Put `agent.md` (or an extract) in the page, next to the script editor.

### Code review instructions
Read `various/user-D/logo-chunks.js`; to re-run it, `New` → `logo-chunks` → `Blank`, paste, `Ctrl+S`.

### Technical details
- `ui.fixture('formats/logo.png')` → `/ninq-state/ui/fixtures/formats/logo.png`, 1206 bytes.
- Chunks: IHDR (13, `0x5702f987`), IDAT (1149, `0x58d9c2ff`), IEND (0, `0xae426082`); computed CRCs equal.
- Badge: `yes / tested / 3 chunks`; IHDR tile footer `decoded, no issues`.

## Step 5: Report, screenshots, and what the build does not do yet

I wrote `various/user-D/report.md` (answers with the tile each came from, a friction log of eleven items, and five
bug write-ups), copied the nine screenshots I cite into `various/user-D/screenshots/`, and recorded the two
limitations that are not bugs so much as work not built yet: producers (B2) and persistence (B4).

The persistence one I only found at the end: after `F5` the workspace `logo-chunks` is gone from the combobox (40
workspaces, mine not among them), the `#state` board is back to `todo 2 / doing 2 / done 2`, the undo history is
empty, and the URL falls back to `#agent`. `localStorage`, `sessionStorage`, `indexedDB.databases()` and
`navigator.storage.getDirectory()` all list nothing. On the way there I made a mistake worth recording: `page.goto`
to `http://localhost:5314/#state` while the page was already at that URL does not reload (only the hash matches), so
I briefly believed the state had survived a reload. A real `page.reload()` does not.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Deliver `report.md` with answers, a friction log and bugs; commit at the end.
**Inferred user intent:** A readable account of what a user got from the page and what stood in the way, honest about
what I checked and how.
**Commit (code):** the commit that adds this diary, the report, `logo-chunks.js` and the screenshots.

### What I did
Wrote the report from the snapshots and screenshots I had taken during Steps 2–4; checked the browser's storage APIs
once, after the reload, to pin down where the loss happens; committed.

### Why
The brief asks for evidence per answer and per bug, and says to separate an app bug from a documentation gap from a
part the browser does not compute yet.

### What worked
Every question was answerable from a tile; the two hardest facts (the checksum and the frame/message counts) were
each confirmed by a second tile.

### What didn't work
N/A.

### What I learned
The bench's own state writeback is the strongest part of this design and the weakest part of this build: the worker
writes it faithfully (I could see `tasks: […]` in the worker's script), but the person does not see it in the drawer
and does not keep it across a reload.

### What was tricky to build
N/A.

### What warrants a second pair of eyes
The classification of B2 and B4 as "not computed yet" rests on the intern guide's P1 list; someone who knows the
current state of the worker should confirm they are still open.

### What should be done in the future
Fix B1 (the drawer's stale script) — it is the one place where the page contradicts its own text — and make the
read-error message and `ui.fixture` discoverable.

### Code review instructions
`report.md` first; each answer names the tile it came from, each bug the steps to reproduce.

### Technical details
- Deliverables: `various/user-D/report.md`, `various/user-D/logo-chunks.js`, `various/user-D/screenshots/*.png`,
  this diary.

### Addendum (Step 5): a shell mistake, recorded

Copying the screenshots I wrote `D=ttmp/2026/12/05/REWB-001--*/various/user-D && mkdir -p $D/screenshots && cp … $D/screenshots/`.
The first `git add` of `various/user-D` therefore committed only three files, and `git status` showed the screenshots
as `?? ttmp/2026/12/05/REWB-001--*/various/user-D/screenshots/…` — a directory literally named `REWB-001--*` had
been created beside the real ticket directory, so the unquoted glob matched two paths. `git add` on the real path
said `fatal: pathspec '…/user-D/screenshots' did not match any files`. I moved the nine PNGs into the real
`various/user-D/screenshots/`, removed the stray `ttmp/2026/12/05/REWB-001--*` directory, and committed them in a
second commit (`b03e212`). Lesson for me: quote the ticket path once, and check `git status --short
--untracked-files=all` after adding. No file outside my deliverable folder was touched (`git diff --stat` between the
branch point and `HEAD` lists only the diary, `report.md`, `logo-chunks.js` and the screenshots).
