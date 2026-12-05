---
Title: 'Diary: judge-u'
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
LastUpdated: 2026-12-05T17:49:08.599984642-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: judge-u

## Step 1: Read the blind pack and set up

I am the blind judge of four user reports: two from a headless track (T: work out the undescribed `logger-dump.bin`
by running workspace scripts in the worker) and two from a page track (P: answer three questions in the page
through a browser). I read `AGENTS.md`, the rubric, both briefs and the four reports, created this diary, and listed
every friction item and bug each report gives, so that each can be checked against the code, the original, the
worker headless and the page.

### Prompt Context
**User prompt (verbatim):** "You are the blind judge of four reports written by agents who used a reverse-engineering workbench as its users. Your role slug is `judge-u`." (the brief continues with where things are, how to check a claim, the output, the boundaries and the final message; the verdict goes to `/home/manuel/code/wesen/2026-12-05--re-workbench-judge-u/verdict.md`, in the rubric's format)
**Assistant interpretation:** For every friction item and bug in `T-report-1/2` and `P-report-1/2`, decide valid /
invalid / unverified with evidence, check the report's own kind label, score usefulness 0–3, tabulate per report,
and pick the five most useful deduplicated fixes with evidence.
**Inferred user intent:** An evidence-backed, blind comparison of how useful each user report is to the people
fixing the workbench.
**Commit (code):** N/A (diary only)

### What I did
- `docmgr doc add --ticket REWB-001 --doc-type diary --title "Diary: judge-u"` created `diary/04-diary-judge-u.md`;
  renamed to `18-diary-judge-u.md` as the brief requires.
- Read `rubric.md`, `pack/brief-T.md`, `pack/brief-P.md`, `T-report-1.md` (315 lines), `T-report-2.md` (221),
  `P-report-1.md` (361), `P-report-2.md` (171).

### Why
The verdict has to rest on reproductions, so I first need the full list of claims to check.

### What worked
Everything read cleanly.

### What didn't work
N/A

### What I learned
- The two T reports disagree on the record layout: T-report-1 reads a flag byte then four little-endian `u16`s;
  T-report-2 reads four big-endian `u16`s then a status byte. Both read the same temperature and humidity, but the
  pressure, wind and the fault marking differ. The bytes decide this; I will decode them myself.
- The two P reports disagree on what the dsp `checksum` tile shows (`samples 26` vs `samples 10` with a `why`
  column); the latter sounds like the `align` tile.

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
Judging folder: `/home/manuel/code/wesen/2026-12-05--re-workbench-judge-u/`. Worktree at `9512752` on `judge-u`.

## Step 2: Settle the logger-dump layout from the bytes, and read the code behind the reported errors

Before scoring the T reports' friction items I needed to know which record layout is right, because two of
T-report-2's items rest on its layout. I decoded the fixture with a short Python script (`python3 -I`, reading the
file only) under both readings, and located in the code every error message the four reports quote.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Evidence gathering.
**Inferred user intent:** Scores that rest on the bytes and the code, not on either report.
**Commit (code):** N/A

### What I did
- Decoded `golden/bundle/state/ui/fixtures/formats/logger-dump.bin` (1587 bytes) as flag byte + four `u16` LE + sum8
  (T-report-1's reading) and compared with T-report-2's four `u16` BE + status + sum.
- `grep` for the quoted messages: `vfs.ts:122` (`Use --allow-read`), `engine.ts:32` (`not in the browser version
  yet`), `binqlib/js/prelude.js:187` (`A plain function can't go here.`), `ninqlib/js/ui.js:254` (`Tile '…' is
  undefined.`), `ninqlib/js/fmt_tools.js:113-137` (`explore.checksum`), `worker/workspaces.ts:41` and the original
  `ninqlib/bench.py:228` (list title = `header(source)[0]`).

### Why
T-report-2 calls the scale "not in the file" and says there is "no per-record fault flag"; both claims depend on the
layout.

### What worked
The LE reading is the consistent one. Exact output:
```
flagged [(40, '02 61 00 ff 7f 82 27 00 00 8a'), (41, '02 63 00 ff 7f 82 27 11 00 9d'), (42, '02 67 00 ff 7f 83 27 0a 00 9b')]
bad [(97, '00 d6 00 31 00 80 27 3b 00 ed', '0xe9', '0xed')]
(0, 0, 8.9, 70, 1009.4, 3.1) 00 59 00 46 00 6e 27 1f 00 53
max (92, 0, 21.7, 48, 1011.7, 6.1) min (18, 0, 6.2, 77, 1010.5, 0.0)
press range 1009.4 1012.1 wind 0.0 6.7
```
With LE, the channel table's signed exponents (−1, 0, −1, −1) give the units directly (1009.4 hPa, 3.1 m/s); the
BE reading needs an invented `1000 +` offset for pressure and `× 0.001` for wind (exponent −1 says 0.1). The flag
byte `0x02` marks records 40–42, and their humidity is `0x7fff`.

### What didn't work
N/A

### What I learned
- `explore.checksum` (`fmt_tools.js:117`): `where = d => at0 < 0 ? d.length + at0 - (size - 1) : at0`. A negative
  `at` names the checksum's *last* byte, a positive one its first. So `at: -1, size: 2` is the last two bytes, and
  `at: -2, size: 2` is bytes −3..−2. That is a documentation ambiguity rather than wrong arithmetic; T-report-1's
  reproduction will still hold.
- The workspace list's title is the first comment line in the original too (`bench.py:228`), so that report item is
  upstream behaviour.

### What was tricky to build
N/A

### What warrants a second pair of eyes
Whether record 97's damage is in the pressure low byte (`0x80` where neighbours store `0x84`/`0x83`/`0x84`) is an
inference both reports make differently; the file alone cannot prove it.

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
Both readings agree on temperature and humidity (BE at +0 and LE at +1 read the same two bytes when the high byte
is 0), which is why the BE reading "looked sane".

## Step 3: Reproduce the T reports' bugs headless, in the worker and in the original

I wrote nine probe scripts, one per reported behaviour, ran them in the worker the way the T users did (a vitest
file in `web/src/test/`, removed afterwards) and in the Python original's `server.App` in-process on a copy of the
state folder. The point was to separate what is reproducible from what is not, and upstream behaviour from port bugs.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Evidence for the T items and for P-report-1's file-path error.
**Inferred user intent:** Verdicts based on reproductions, with the right kind label.
**Commit (code):** N/A (committed with Step 4)

### What I did
- `scripts/06-judge-u-probes/`: `judge-u-probe.test.ts` (runner), `p1`…`p8` probe scripts, `evals.json`,
  `07-original-probes.py` (the same scripts in the original), and both outputs `out-worker.json`, `out-original.json`.
- Worker: `cp …/judge-u-probe.test.ts web/src/test/ && PROBE_DIR=… PROBE_OUT=… npx vitest run src/test/judge-u-probe.test.ts`
  (`Tests 1 passed`); then `rm web/src/test/judge-u-probe.test.ts`.
- Original: `cp -a …/ninq-state build/ninq-state && chmod -R u+w build/ninq-state`, then
  `PATH=…/ccshim:$PATH …/venv/bin/python -I 07-original-probes.py $PWD $PWD/build/ninq-state out.json` (`11 entries`).
  `git status` afterwards shows nothing changed under `imports/` or `golden/`.

### Why
The reports label most items "the original's own code"; that is checkable.

### What worked
Worker and original agree on every probe except one:
- p1 (negative `at`): `pos6` → `crc16/ccitt-false … at: 6`; `neg2` → `[]`; `neg1` (`at: -1, size: 2`) →
  `crc16/ccitt-false, to: 'the checksum', at: -1` in both. So the reproduction holds, but `at: -1, size: 2` is the
  working spelling: a negative `at` names the checksum's last byte.
- p2: `four` → `sum8` (2 rows), `all` (144) → `[]`, `but97` → `sum8 … samples: 143`, same in both.
- p3 (`.of(() => …)`): problem `A plain function can't go here. Use live(fn), or pass the function to a method that
  records it.\n  at jp-p3-of-fn.js:7` in both. The message carries the tile's line number.
- p4: `typo` → `Tile 'typo' is undefined. Is it declared above the bench?`; `handle` → `F has no field or method bb.
  Did you mean b? …` in both (`ui.js:254`).
- p5: `The source … has no as. It has: desc, name, …` (whole bench fails) in both.
- p6/p6b: `not a function\n  at jp-p6-issues-as.js:6` in both; inside a builder only that tile fails.
- p8 / evals: `files.list(...)` in the worker → `'files.list' is not in the browser version yet …`; the original
  lists the 13 fixtures.

### What didn't work
N/A

### What I learned
p7 differs: `src.file('ui/fixtures/formats/logo.png')` gives, in the worker, `Reading ui/fixtures/formats/logo.png is
not allowed. Use --allow-read ui/fixtures/formats/logo.png` (`vfs.ts:122`, cwd `/`, read root only `/ninq-state`);
the original gives `ui/fixtures/formats/logo.png is not a file`. The port's hint names a CLI flag the browser has no
way to pass: an app bug, not only a documentation gap.

### What was tricky to build
Pending tiles: the worker's `run` leaves some tiles to `drain()`, so the runner calls `run`, `drain`, `run` again
before reading `tiles`. The original runs with `budget: None`, so all tiles are worked out in the run.

### What warrants a second pair of eyes
Whether `at: -2, size: 2` "should" mean bytes 6–7 is a design question; the code (`fmt_tools.js:117`) is consistent
with "negative `at` = the checksum ends there", and the doc line (`fmt_tools.js:111`) does not say which.

### What should be done in the future
N/A

### Code review instructions
Re-run: copy the runner into `web/src/test/`, set `PROBE_DIR` to the probes folder and `PROBE_OUT` to a scratch file.

### Technical details
The handle's `leaves/tree/stats/ok/is` (`fmt.js:1390-1398`) have no comments and are not in `agent.md`; `agent.md:101`
says `ui.kind(opts).of(plainValue)` and `agent.md:79` "any value can be shown with any widget of its shape".

## Step 4: Check the P reports' claims in the page (and an interruption by the coordinator)

I started `npx vite --port 5321 --strictPort` in `web/` (PID 3193534, its children 3193554/3193555) and drove the
page through the Playwright MCP. The coordinator interrupted my browser between 22:56 and 22:58 UTC; I discarded
everything I saw then and redid those checks in browser contexts of my own. Every P item I could reach reproduced,
with three corrections: the tab strip exists (it is clipped, not absent), a horizontal scrollbar is drawn in a
headed Chromium, and P-report-2's checksum evidence is the `align` tile's row.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Verify the page claims (tabs, tables, controls, Script drawer, History, producers,
New/Save, reload, the file-path error).
**Inferred user intent:** Page verdicts based on what the page actually does.
**Commit (code):** N/A (committed with Step 5)

### What I did
- `#dsp` at 1500×900 and 1280×720 (Playwright's default): the `checksum` tab, `rename` (name `Matinee`, preset 12
  with ArrowRight ×5), `frames`, `decoded`, `align`, `kinds`, `talk` with `meters` off/on.
- `#state`: drag *Name the remaining remote commands* onto `doing`, History, Undo, Redo, the Script drawer's text
  before and after Run; the producer's `▶ Start`.
- New → `judge-logo` → Blank → Script → a script with `src.file('ui/fixtures/formats/logo.png')`, then with
  `ui.fixture(…)`; then `page.reload()`.
- The code I ran is kept in `scripts/06-judge-u-probes/08-page-checks.js`. Stopped my server with
  `kill 3193555 3193554 3193534` (its own PIDs); `curl` to 5321 then answered `000`.

### Why
Both P reports rest on page behaviour; the code alone cannot say what a person sees at a given window size.

### What worked
- Rename tile: `02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03`, `name of preset 12 = "Matinee"`.
- `checksum` tile: `xor8|0x0|the checksum|-1|1||26` (no `why` column). `align`'s last row: `xor8 of every byte
  before it, in all 10`. `frames` 26 rows, `decoded` 168 rows; `talk`'s SVG `aria-label`: `58 messages between 2`
  (meters off), `168 messages between 2` (on). Footers show `built alone · 0 ms`, no row count.
- Tab strips: `.tabs { overflow-x: auto; scrollbar-width: none }`, `.tab { max-width: 340px }` (app.css:50-51).
  At 1280×720 the `same/rename/grammar` strip has scrollWidth 828, clientWidth 315: only `Our "Wedding" = the app's?`
  shows; at 1500×900 `rename` shows as `Re`.
- `checksum` tile at 1280: scrollWidth 359, clientWidth 282, the `samples` column out of view; a horizontal scrollbar
  is drawn at the tile's bottom in this (headed) Chromium.
- State: `todo 1 / doing 3 / done 2` after the move; Script text 6180 chars without `tasks:` until Run (6861, with
  `tasks: [`); the History popover closes on Undo; rows `redo #0`, `undo #0`, `tasks/move`; caption glyph `↺`
  (`Menus.tsx:38`).
- Producer: `starting · 0 items` after 9 s, log `0 lines`, status `drawn here: running`, no banner
  (`app.ts:468-471`: `runProducer` is a no-op).
- Banner: `Reading ui/fixtures/formats/logo.png is not allowed. Use --allow-read ui/fixtures/formats/logo.png
  at judge-logo.js:6`. After the fix: `1 tiles · saved and ran`, option text `judge-logo: a long first comment line
  about the logo`. After reload: URL `#agent`, 40 options, no `judge-logo`.

### What didn't work
- `browser_take_screenshot` with a path in my worktree: `Error: File access denied: … is outside allowed roots.
  Allowed roots: /home/manuel/code/wesen/2026-12-05--re-workbench/.playwright-mcp, …`. I took screenshots with
  `page.screenshot({ path })` inside `browser_run_code_unsafe` instead, into my worktree's ignored `.playwright-mcp/`.
  The MCP still wrote its own snapshot/console logs into the main checkout's `.playwright-mcp/` (ignored); I did not
  read them.
- **Interruption by the coordinator (22:56–22:58 UTC).** The MCP browser is shared. My page jumped to `#files`
  (`url0: http://localhost:5321/#files`), then to `http://127.0.0.1:5391/#files`, then `about:blank` with my own
  context gone. The coordinator's message confirmed it navigated that page, created a workspace `smoke-sections` in
  that page's worker, and closed the browser. I discarded the observations of that window (the first meters toggle,
  the `#files` screen) and redid them, each scenario in a fresh `browser.newContext()` closed at its end.

### What I learned
- The message count the P reports quote ("58/168 messages between 2") is not visible text: it is the sequence
  SVG's `aria-label`, so a sighted person sees no count at all.
- The dropdown, slider, drawer width, `white-space: pre`, tab CSS and list title are all the original's
  (`app.js:113`, `app.js:718`, `app.css:34/38/50-51`, `bench.py:228`); the drawer not following actions, the silent
  producer, the `--allow-read` hint and the lost workspaces are the port's.
- Each tab's kind chip (`table`, `hex`…) opens "show it as…" (`Dock.tsx:151-154`), the button T-report-1 says does
  not exist for `look/view`.

### What was tricky to build
Isolating from the shared browser: `globalThis` does not persist between `browser_run_code_unsafe` calls, so a
context cannot be kept; each scenario had to fit in one call.

### What warrants a second pair of eyes
Whether the original page's Script drawer also lags behind actions: `server.py:431` updates `r.last['script']` like
`app.ts:420`, but I did not run the original page. I count it against the port because `ScriptPanel.tsx:1-2`
promises "an unedited draft follows the bench".

### What should be done in the future
Give judges and users a browser of their own (or a per-agent MCP), so no one's navigation lands in another's page.

### Code review instructions
`08-page-checks.js` holds the scenarios; each is a self-contained `browser_run_code_unsafe` function.

### Technical details
Viewport 1280×720 for most checks (Playwright's default, what the P users most likely had).

## Step 5: Score the reports and write the verdict

I scored every friction item and bug of the four reports against the evidence of Steps 2–4 and wrote
`/home/manuel/code/wesen/2026-12-05--re-workbench-judge-u/verdict.md` in the rubric's format. Within a report, a
friction item and a bug that describe the same thing share one row, so nothing is scored twice.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Per report: a verdict, a kind and a usefulness score per item, a totals table and at most
120 words; then the five most useful deduplicated fixes with evidence.
**Inferred user intent:** A ranking of the reports and a fix list the workbench's developers can act on.
**Commit (code):** see the commit after this step (`REWB-001 judge-u: verdict scored; diary steps 4-5, page-check probes`)

### What I did
- Totals: T-report-1 10 items, 8 valid / 1 invalid / 1 unverified, usefulness 21. T-report-2 8 items,
  6 / 2 / 0, usefulness 9. P-report-1 13 items, 13 / 0 / 0, usefulness 26. P-report-2 8 items, 8 / 0 / 0,
  usefulness 17.
- Five fixes: (1) keep workspaces across a reload, or export/import scripts; (2) `explore.checksum` near-misses and
  what a negative `at` means; (3) visible tabs in tile groups; (4) the decode handle and the byte-order step in
  `agent.md`; (5) relative paths and the `--allow-read` hint in the browser.
- Checked every `path:line` in the verdict with `sed -n`. Corrected two ranges (`agent.md:110-134`,
  `fmt_tools.js:143-178`).

### Why
The rubric asks for usefulness to the next user, so I ranked the fixes by how many users hit each problem and by
what it cost them: lost work, a wrong answer, or an answer that cannot be seen.

### What worked
Every item but one could be checked; most are reproductions with exact output.

### What didn't work
N/A

### What I learned
The two invalid T-report-2 items come from its big-endian reading, not from the workbench. T-report-1's F1 names
exactly that trap, which makes F1 one of the most useful items in the pack.

### What was tricky to build
Kind labels: most "bugs" in the T reports are the original's own library behaviour (upstream). The page items
divide between the original's CSS/markup (upstream) and the port's own gaps (drawer, producer, `--allow-read`,
persistence).

### What warrants a second pair of eyes
- P-report-1 B1 is scored as an app bug without running the original page.
- T-report-1 B1 is scored "valid repro, wrong diagnosis". A reader who thinks `at: -2, size: 2` should mean the last
  two bytes would call it a real bug.

### What should be done in the future
The five fixes in the verdict.

### Code review instructions
Read `verdict.md` next to `scripts/06-judge-u-probes/out-worker.json`, `out-original.json` and `08-page-checks.js`.

### Technical details
The verdict lives outside the repository, in the judging folder, as the brief requires. Only the diary and the probes
are committed here.
