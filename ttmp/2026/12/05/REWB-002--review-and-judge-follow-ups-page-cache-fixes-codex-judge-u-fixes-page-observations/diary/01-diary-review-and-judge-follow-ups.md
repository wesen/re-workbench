---
Title: 'Diary: review and judge follow-ups'
Ticket: REWB-002
Status: active
Topics:
    - review
    - frontend
    - worker
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T23:14:09.372860631-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: review and judge follow-ups

This diary belongs to the main agent while it works on REWB-002. The work of REWB-002 to REWB-007 started from one
request; the tickets were created for it, and each ticket keeps its own diary (REWB-004's is kept by a subagent).

## Step 1: Tickets, the split of the work, and the design of the REWB-002 fixes

The user asked for the five next steps I had listed (Codex's findings, persistence, the judge's smaller fixes, the
larger features, the Go runner), with tickets and design documents, commits and a detailed diary, and a vault
report after step 4. I created six tickets, delegated the largest piece (disassembly, lifting and flow: REWB-004)
to a subagent in its own git worktree, and wrote the REWB-002 design document after reading the code each fix
touches.

The reading changed the scope of Codex's second finding: the page does not just miss `rerun: 'script'`; its only
event listener ignores five of the worker's seven event types (`script`, `eval`, `open`, `workspaces`, and the
reload case of `state`), which the original's `poll()` handles.

### Prompt Context
**User prompt (verbatim):** "alright, do 1-5. commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill). After 4,  write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a textbook writing style (no analogies, see skill).      
 Commit and push the bsidian vault when done (go-go-parc vault)."
Then, while I started: "Create appropriate docmgr tickets and ddesign docs, if you don't have them already. then , while implememmting, commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill)"
The list "1-5" is from my previous answer (REWB-001 diary, after Step 22): 1. fix Codex's two findings on a fresh
branch with tests and a follow-up PR; 2. persistence (OPFS); 3. the judge's smaller fixes and the page observations
j7ld, kvr0; 4. producers, disassembly/lifting/flow, the in-browser agent; 5. the Go runner (D15).
**Assistant interpretation:** Do all five, with a ticket and a design doc per workstream, diaries, commits; write the
vault report after item 4; push the vault.
**Inferred user intent:** Turn the port's known gaps into finished, reviewed work, documented as the earlier phases were.
**Commit (code):** 579d499 — "REWB-002..007: tickets for the follow-up work (review fixes, persistence, analysis, producers, agent, local runner)"

### What I did
- Branch `rewb-002/follow-ups` from `601cbe9` (the branch after PR #1's merge; `origin/main` is the merge `c8f325e`).
- Topics added to the vocabulary: go, persistence, agent, port, worker, review. Tickets: REWB-002 (review and judge
  follow-ups), REWB-003 (OPFS persistence), REWB-004 (disassembly, lifting, flow), REWB-005 (producers), REWB-006
  (the agent in the browser), REWB-007 (the Go runner).
- REWB-004 delegated to a subagent (general-purpose, git worktree, its own diary and design doc in REWB-004; briefed
  with the goal, the files to read, the missing-ops table, the rule that Capstone's recorded text is the spec, and
  the files I work on so it stays out of them).
- Read for the design: `web/src/app/actions.ts`, `benchApi.ts`, `client.ts`, `store.ts`, `pageSlice.ts`,
  `web/src/ui/ScriptPanel.tsx`, `web/src/worker/router.ts`, `bench.worker.ts`, `vfs.ts`, `test/live-helpers.ts`;
  the original's `ui/app.js` (`show` 128-145, `dispatch` 170-190, `accept` 191-202, `poll` 1297-1330),
  `server.py` (419-440), `js/fmt_tools.js` (100-140), `ui/app.css` (50-51); the judge's verdict (fixes 1-5).
- Read the original agent (`ninqlib/agent.py`): the Messages API over HTTP, one `eval` tool, 16 steps at most, a
  mock provider. Small enough to port myself (REWB-006) rather than delegate.
- Wrote `design-doc/01-review-and-judge-follow-ups-what-each-fix-changes-and-why.md`.

### Why
- One subagent for the one piece that is large and separable (≈3,200 lines of Python analysis); the rest touches
  the page and the worker's App, where parallel agents would collide.

### What worked
- The worker's routes can be called in a test without a Worker: `route(app, request)` and `app.listeners`; with
  `vi.mock('../app/client')` the page's real store can run against an App in the same process.

### What didn't work
- N/A

### What I learned
- The worker emits `eval`, `open`, `script`, `state`, `tiles`, `workspaces` (`app.ts`); the page handles `state` and
  `tiles` only (`benchApi.ts:36-46`).
- The original returns early for an answer of a workspace no longer open (`app.js:187`), harmless there because it
  has no per-workspace cache; RTK Query's cache (60 s after the last subscriber) makes it a defect here.
- The original's Script drawer lags after a state-only action too (`#script-text` is only written in `show()`);
  c1rz is not a porting regression but the port's own hint promises more.

### What was tricky to build
- N/A (design only).

### What warrants a second pair of eyes
- Staging the judge's two library fixes (fmt_tools.js, agent.md) in `imports/`: allowed by AGENTS.md in a commit
  that says why, but it makes the snapshot differ from the original until upstream takes the patch.

### What should be done in the future
- Implement in the design's order (section 4).

### Code review instructions
- The design doc; the tickets' index files.

### Technical details
- `origin/main..HEAD` before this work: 7d495fb, 7cc89dd, 601cbe9 (REWB-001 diary Steps 20-22), not yet in main.

## Step 2: The page follows the worker's events (Codex findings 1 and 2)

Both of Codex's findings are fixed and tested. A dispatch answer now reaches its workspace's cache entry even if
another workspace was opened meanwhile, and an event that means "the script runs again" makes the page fetch the
bench again. While I was there, the page learned the rest of what the original's `poll()` does: `script` events
written by someone else, `eval`, `open` and `workspaces`.

The tests drive the page's real Redux store, RTK Query and thunks against an App in the same process: the worker
client is mocked with `route(app, request)` and `app.listeners`. Three of the four store tests fail when the old
code is put back, so they test the fixes rather than the happy path.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Item 1 of the list: Codex's two findings, with tests.
**Inferred user intent:** The page shows what the worker has, whatever order things happen in.
**Commit (code):** 0d591fd — "REWB-002: the page follows the worker's events as app.js poll() did (Codex findings 1 and 2)"

### What I did
- `web/src/app/events.ts` (new): `entryReaction(e, name, rev, client)` and `pageReaction(e)`, poll()'s decisions
  as pure functions.
- `web/src/app/benchApi.ts`: the bench query provides a `Bench` tag per workspace; its entry listener merges tiles,
  takes newer state and, when the reaction says reload, fetches the bench again once per burst of events
  (`setTimeout(0)` coalescing). For the open workspace through a new `reload` mutation (`GET ws/<name>`, shown with
  `showInto` so tiles that finished late are kept, as Run does); for another workspace by invalidating its tag.
  The status note is set only for the open workspace.
- `web/src/app/follow.ts` (new), installed in `main.tsx`: `open` events open the workspace, `open`/`workspaces`
  refetch the list (`Info` tag).
- `web/src/app/actions.ts`: `sendActions` folds the answer into the workspace's entry whatever is open; only
  `page.answered()`, toasts and the note are guarded. `answer()` (undo/redo/restore) likewise. `settled()` exported
  for tests.
- `web/src/test/page-events.test.ts` (new, 10 tests): the reaction table; then the store against an in-process App
  with two workspaces whose script reads a parameter at script level (`param.slider('n')`, `ui.note('n is ' + n)`).
- Browser check `scripts/01-browser-check-events.mjs` against my own dev server (`vite --port 5402`, PID 844066).

### Why
- RTK Query removes an invalidated entry that has no subscriber and refetches one that has
  (`@reduxjs/toolkit@2.16.0 src/query/core/buildMiddleware/invalidationByTags.ts:177-187`, read before relying on it):
  so a hidden workspace is dropped and fetched fresh when opened, and the open one is reloaded explicitly to keep
  `showInto`'s handling of late tiles.

### What worked
- `pnpm test`: 230 passed (220 before + 10). `pnpm typecheck`: clean.
- With the old early return and with reloads disabled (applied to a copy, then restored): 3 of 4 store tests fail
  ("keeps a workspace's answer…", "reloads the open bench…", "drops the entry…").
- Browser: `opened: n is 1`, `after eval dispatch: n is 6`, `after workspaces.open: dsp #dsp title: Renaming a preset
  on an old DSP`, `console errors: none`. Screenshot `.playwright-mcp/rewb-002-after-eval.png` shows the controls at 6
  and `n is 6`.

### What didn't work
- The last store test first timed out (`Error: timed out waiting for wsa open`): the test had not installed
  `followEvents` (main.tsx does). Then `expected 0 to be greater than 0` for `GET info`: nothing in the test held the
  list, and invalidating a query nobody holds fetches nothing; the test now subscribes to `info` as the page does.
- The newest playwright-core in the npx cache (1.66.0-alpha) wants `chromium_headless_shell-1255`, not installed:
  `browserType.launch: Executable doesn't exist at …/chromium_headless_shell-1255/…`. Used 1.61.1 (revision 1228,
  installed).
- My first browser run read `location.hash` right after `page.name` changed and saw the old workspace; the page
  writes the hash when the bench has loaded. The check now waits for it.

### What I learned
- None of the nine live presets reads state at script level (`reads: []` in every recording), so `rerun: 'script'`
  never happened in them; a workspace of the test's own was needed to exercise it.

### What was tricky to build
- Ordering in `sendActions`: `answered()` must come before `acceptAnswer` for the open workspace, or the in-flight
  actions are applied once more on top of the answered state for a moment (a toggle would flip twice).

### What warrants a second pair of eyes
- The coalescing: a reload is scheduled with `setTimeout(0)` after the first event of a burst; events of one eval
  arrive in one task in the worker, so they land before the timer. If a burst straddles tasks, two reloads happen,
  which is wasteful but correct.

### What should be done in the future
- N/A for this step.

### Code review instructions
- `web/src/app/events.ts`, `benchApi.ts` (the `bench` and `reload` endpoints), `actions.ts` (`sendActions`).
- `cd web && pnpm vitest run src/test/page-events.test.ts`.

### Technical details
- Browser check: `node scripts/01-browser-check-events.mjs ~/.npm/_npx/420ff84f11983ee5/node_modules/playwright-core
  "http://127.0.0.1:5402/#first-bench" $PWD/.playwright-mcp`.

## Step 3: Relative paths start at the bundle; hidden tabs are counted and listed (judge fixes 5 and 3)

Two of the judge's smaller fixes. A script that reads `ui/fixtures/formats/logo.png` now reads the bundle's fixture
instead of being refused with "Use --allow-read …", a flag the browser cannot take. A tab group whose tabs do not fit
now says how many are out of view ("⋯ 2"), lists them, and scrolls the active tab into view.

The tab fix went further than the design doc planned (a thin scrollbar, narrower tabs and a fade). In the browser the
scrollbar alone did not tell anyone that tabs were missing, so the strip now counts the hidden tabs and lists them.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Item 3 of the list: the judge's smaller fixes, here 5 (vfs) and 3 (tabs).
**Inferred user intent:** The defects the blind judge found in the agents' reports are gone from the port.
**Commit (code):** 0f03a3b — "REWB-002: relative paths start at the bundle; refusals say what the browser reads; hidden tabs are counted and listed (judge fixes 5 and 3)"

### What I did
- `web/src/worker/vfs.ts`: `resolve()` normalizes a relative path against `STATE` (`/ninq-state`, where the bundle's
  files are); `mayRead` throws with the hint `READABLE` (exported), which names what the browser reads.
- `web/src/test/vfs-paths.test.ts` (new, 3 tests): resolution, the refusal's message and hint, and a script that
  reads `src.file('ui/fixtures/formats/logo.png')` and gets 1206 bytes (the size in `golden/bundle/files.json`).
- `web/src/ui/Dock.tsx`: `useHiddenTabs(strip, n)` measures which tabs are not wholly inside the strip (on resize
  and scroll, `ResizeObserver`), and scrolls the active tab into view; `MoreTabs` draws "⋯ N" and the list; picking
  one sends `layout/activate`. The tab's title span got the class `name` for the ellipsis.
- `web/src/styles/extra.css`: the strip's scrollbar visible (thin), tabs at most 220 px with an ellipsis, the "⋯ N"
  button sticky at the strip's right end, the list below it.
- `scripts/02-browser-check-tabs.mjs`: `dsp` at 1280×720, lists each group's tabs, opens a list and picks the last
  entry.

### Why
- Relative paths: a script in the browser has one folder of files, the bundle, so a relative path naming a fixture
  should find it. The original resolved against its server's folder.
- Tabs: the original's strip hides its scrollbar (`app.css:50`, `scrollbar-width: none`) and allows 340 px tabs
  (`:51`); at 1280×720 two of `dsp`'s three tabs in one group could not be seen or reached.

### What worked
- `pnpm test`: 233 passed; `pnpm typecheck` clean.
- Browser at 1280×720: three of five multi-tab groups show "⋯ 1"/"⋯ 2" (strips 450/425/375 px, content 624/699/699
  px); the list of the first held `App → DSP, raw`; after picking it: `{"active":"bytes","inView":true,"more":"⋯ 1"}`.
  Screenshots `.playwright-mcp/rewb-002-tabs-{1280,menu,picked}.png`.

### What didn't work
- `pnpm typecheck` after the first edit: `src/ui/Dock.tsx(224,68): error TS2352: Conversion of type 'EventTarget |
  null' to type 'Node' may be a mistake`. The file declares its own `type Node` (a layout node), which shadows the
  DOM's; the cast is now to `Element`.
- My first attempt to edit `vfs.ts` through one Bash call (a `cd` into `web/src/worker`, then a Python heredoc) came
  back with "auto mode reviewed this call without its leading cd"; the same call issued again went through.

### What I learned
- `golden/bundle/files.json` lists `ui/fixtures/formats/logo.png` at 1206 bytes, which gives the test an expected
  value from the recording rather than one I chose.

### What was tricky to build
- The "⋯ N" button sits inside the scrolling strip (`position: sticky; right: 0`) so it stays at the right edge
  without a second layout box; it is not a `.tab`, so `zone()` (drag and drop) and the hidden-tab measurement both
  skip it (`:scope > .tab`).

### What warrants a second pair of eyes
- A refused absolute path outside the roots now gets the browser's hint too, not the original's `--allow-read`
  wording. The design doc said the original's wording would stay "where the original's rule applies"; in the browser
  there is no flag, so I used the browser's hint everywhere. When the local runner (D15) can widen the roots, it may
  want its own hint.

### What should be done in the future
- N/A for this step.

### Code review instructions
- `web/src/worker/vfs.ts` (`resolve`, `READABLE`, `mayRead`), `web/src/ui/Dock.tsx` (`useHiddenTabs`, `MoreTabs`),
  `web/src/styles/extra.css`.
- `cd web && pnpm vitest run src/test/vfs-paths.test.ts`; the browser script with the dev server running.

### Technical details
- `node scripts/02-browser-check-tabs.mjs ~/.npm/_npx/420ff84f11983ee5/node_modules/playwright-core
  "http://127.0.0.1:5402/#dsp" $PWD/.playwright-mcp`.

## Step 4: The Script drawer follows the script that actions rewrite (c1rz)

An action that does not run the script again (moving a slider, for example) rewrites the script's `.state({…})` in
the worker, but the page kept showing the script of the last run until Run or Save. The original does the same
(`#script-text` is set only in `show()`, `app.js:142`). The port's drawer claimed to follow the bench, so I made it
true: while the drawer is open, it fetches the script again whenever the state's `rev` or the run's `gen` changes.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** The page observation c1rz from the user-track reports, part of item 3.
**Inferred user intent:** The drawer shows the script as it is now, so a person editing it does not start from stale
text.
**Commit (code):** 326ffe1 — "REWB-002: the Script drawer follows the script that actions rewrite (c1rz)"

### What I did
- `web/src/worker/router.ts`: `GET ws/<name>/script` → `{ script: app.workspaces.read(name) }`, marked as an
  addition to `server.py`'s routes.
- `web/src/app/benchApi.ts`: a `script` query keyed by `{ name, rev, gen }`, `keepUnusedDataFor: 0`.
- `web/src/ui/ScriptPanel.tsx`: the query runs while the drawer is open; the panel keeps the last text it fetched
  for that workspace while the next one loads, so the text does not flash back to the bench's copy.
- `web/src/test/page-events.test.ts`: one test, the route's script before and after a `params/set` from another
  client (`n: 8` appears).
- `scripts/03-browser-check-script-drawer.mjs`: open `dsp`, open the drawer, two ArrowRight on the preset slider,
  read the drawer.

### Why
- The drawer's comment said "an unedited draft follows the bench"; it did not. Fetching only while the drawer is open
  keeps the cost at zero when it is closed.

### What worked
- 234 tests later in the session (233 + this one); typecheck clean.
- Browser: `drawer before: preset null`, `drawer after two ArrowRight: preset 9 | slider 9`.

### What didn't work
- My first browser loop stopped at the first change it saw and printed `preset 8 | slider 9`: the drawer had caught
  up with the first key press and not yet with the second. The check now waits until the drawer matches the slider.
  The page was right; the check was too eager.

### What I learned
- Keying the query by `gen` as well as `rev` matters: Run and Save change `gen` but not always `rev`.

### What was tricky to build
- RTK Query's `currentData` is undefined while a new key loads; reading it directly made the text fall back to the
  bench's (older) script for a moment. Keeping the last fetched text in component state per workspace fixes that.

### What warrants a second pair of eyes
- The route is the port's own. If the original later grows one, the two should agree.

### What should be done in the future
- N/A.

### Code review instructions
- `web/src/ui/ScriptPanel.tsx` (the top: `useScriptQuery`, `fetched`), the route in `router.ts`.

### Technical details
- `node scripts/03-browser-check-script-drawer.mjs <playwright-core> "http://127.0.0.1:5402/#dsp" $PWD/.playwright-mcp`.

## Step 5: Controls follow params changed elsewhere; tree rows keep their labels (j7ld, kvr0)

Both page observations from REWB-001's screenshots were real, and in both cases the original page has the same
defect, because the port draws with the original's widget code and stylesheet. I fixed them in the port only, not in
`imports/`.

j7ld: after another client set `preset` to 12 and `name` to "Matinee", the cached state had both, but the controls
still showed "Graduation" and 7. kvr0: in `unknown`, the tree row `rest` drew its offset, name and type on top of each
other.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Tasks j7ld and kvr0: establish whether the original differs; fix port defects.
**Inferred user intent:** The page draws what the state says, legibly.
**Commit (code):** 01e7104 — "REWB-002: controls follow params changed elsewhere; tree rows keep their labels (j7ld, kvr0)"

### What I did
- j7ld, cause: `TileBody` draws a tile again only when `drawKey(t)` changes. The key (the original's `refresh()`
  key, `app.js:385`) holds the tile's hash, status, bound value, options, selection, links, sort, palette, kind and
  view, but not the params. `R.controls` draws from `S.local.params`, which changed; the key did not, so nothing was
  drawn. In the original, `poll()` sets `S.state` and calls `paint()` → `refresh()` with the same key: the same
  result.
- j7ld, change: `legacy/bridge.ts` `drawKey` adds `JSON.stringify(local.params)` for a tile shown as `controls`.
  Redrawing replaces the widget's HTML, which would take the focus from an input being typed in, so `draw()` now
  finds the same input afterwards (`data-n` or `id`) and gives back its focus and selection (`focusIn`).
- kvr0, cause: `app.css:6` sets `* { box-sizing: border-box; min-width: 0; }`, and a tree row is `inline-flex`
  (`app.css:254`). With a 3991-byte value, measured in the browser: `.off` 8 px, `.nm` 8 px, `.ty` 10 px, all
  `min-width: 0px`, `flex-shrink: 1`.
- kvr0, change: `extra.css`: `.ftree .row > :not(.val) { flex: none }`, `.val { overflow-wrap: anywhere }`. After:
  29, 29, 36 px; the value wraps.
- `scripts/04-browser-check-other-client.mjs`, `scripts/05-browser-check-tree-row.mjs`.

### Why
- I fixed both in the port rather than staging changes to the original. The defects are in the original too, but the
  port is where the page is used now, and the fix sits in the port's own files (`bridge.ts`, `extra.css`), next to
  the reasons.

### What worked
- j7ld before: `{"name":"Graduation","preset":"7","state":"{\"preset\":12,\"name\":\"Matinee\"}"}`; after:
  `{"name":"Matinee","preset":"12",…}`. Typing on after Enter: `typed after Enter: Evening! | focused: name`.
- kvr0: screenshot `.playwright-mcp/rewb-002-tree-row.png` before (overlap) and after (columns apart, value wrapped).
- `pnpm test`: 234 passed; `pnpm typecheck` clean; check 03 (drawer) still `preset 9 | slider 9`.

### What didn't work
- My first j7ld change kept the focus inside `R.controls` in `legacy/coreWidgets.js`. That file is generated by
  `scripts/extract-legacy.mjs` ("Do not edit"); I reverted it (`git checkout legacy/coreWidgets.js`) and moved the
  focus handling into `draw()` in `bridge.ts`, where every widget gets it.

### What I learned
- The legacy widgets are drawn by replacing `innerHTML`, so any key change costs the focus; one helper in `draw()`
  covers all widgets with named inputs.

### What was tricky to build
- The focus has to be found by a stable name after the redraw: the controls' inputs have `data-n` (the parameter)
  and an `id` built from the tile and the parameter, so either finds the same input.

### What warrants a second pair of eyes
- The controls tile now redraws on every params change, including the page's own. Its HTML is small; the cost is
  not measurable at the presets' sizes.

### What should be done in the future
- Both defects could go upstream as patches to `ninqlib/ui/app.js` (the key) and `app.css` (the rows), like the
  fixes in the next step.

### Code review instructions
- `web/src/legacy/bridge.ts` (`drawKey`, `focusIn`, `draw`), `web/src/styles/extra.css` (last block).

### Technical details
- The browser scripts take `<playwright-core dir> <url> <screenshot dir>`; urls `#dsp` (04) and `#unknown` (05).

## Step 6: explore.checksum near misses and the decode handle in agent.md (judge fixes 2 and 4, in imports/)

The last two judge fixes change the original's script library and its agent guide, which the port runs as they are.
`imports/` is read-only except in a commit that says why, so this is one commit with the reason in its message, plus
the same change as a patch for the original under `scripts/upstream/`.

`explore.checksum` now answers near misses when nothing holds in every sample: a damaged sample shows up by its index
instead of emptying the answer. A full match is answered exactly as before, so the recordings do not change.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Item 3's remaining judge fixes: 2 (`explore.checksum`) and 4 (`agent.md`).
**Inferred user intent:** The next agent that meets a damaged record or an unknown byte order gets told, rather than
finding out by trial.
**Commit (code):** ec5a7b8 — "REWB-002: imports/ changed on purpose: explore.checksum near misses; agent.md documents the decode handle (judge fixes 2 and 4)"

### What I did
- Found every caller first. `explore.checksum` appears in one recording (`dsp`, tile `checksum`, a full match:
  `xor8`, 26 samples), in the original's test (`test_ninq_fmt.py:529`, a full match, `samples: 1`) and inside
  `explore.align` (`fmt_tools.js:152`), which takes "any answer" as "the last byte is a checksum" (`sums.length`).
- `fmt_tools.js`: per combination, count the samples where it fails (stopping once past the allowance); a full match
  is pushed as before (same keys, same order); otherwise a combination failing in at most `max(1, ⌊n/20⌋)` samples
  (only with n ≥ 3) goes to `near` with `samples`, `of` and `misses` (the first 8 indices). The answer is the full
  matches, or else the near misses sorted by the number of misses. `near: false` turns them off; `align` passes it.
  The comment states that a negative `at` names the checksum's last byte.
- `agent.md`: a section "What `decode` gives back" (`run`, `issues`, `ok`, `leaves` with `check`, `tree`, `span`,
  `stats`, `is`, `bytes`/`hex`/`decode`, the `$name` rule), the byte-order step, and a paragraph on
  `explore.checksum`. Fields checked against `fmt.js` (`handle()` 1376-1405, `leavesOf` 1469, `treeOf` 1515, issues
  at 707/734/917).
- `web/src/test/checksum-near.test.ts` (2 tests): 25 messages with a sum8 in the last byte; whole, the full match
  `{…, samples: 25}`; with message 7 damaged, `{…, samples: 24, of: 25, misses: [7]}`.
- `scripts/upstream/0001-…patch` (`git diff --relative=imports/epson-driver-2026-12-05`) and a README;
  `git apply --check -R` from the original's root accepts it.

### Why
- Near misses rather than a looser match: a full match keeps its meaning (it holds everywhere), and the near misses
  appear only when there is nothing better, so nothing that worked before reads differently.
- The allowance (one in twenty, at least one; three samples or more) keeps chance matches out: with two samples, one
  holding means nothing for an 8-bit sum.

### What worked
- `pnpm test`: 236 passed (234 + 2); `pnpm typecheck` clean. The `dsp` conformance test (recorded `checksum` and
  `align` tiles, on the real capture) is among them.
- The original's `tests/test_ninq_fmt.py` with `.venv-golden/bin/python -I -B -m pytest -p no:cacheprovider` (no
  bytecode, no cache written into `imports/`): 38 passed, 9 failed.

### What didn't work
- The 9 failures, grouped by message: `No fixture 'formats/dsp-session.pcap'`, `'formats/loopback.pcap'`,
  `'formats/contrast-test.escpr'` (and the same files "is not a file"), `ModuleNotFoundError: No module named
  'yaml'`, and two `KeyError` (`'same'`, `'value'`) in tests that use those fixtures. To tell them from my change I
  ran the same file against `HEAD`'s unchanged `imports/` (`git archive HEAD … | tar -x` into the scratchpad): the
  same 9 failed, 38 passed. The test's temporary state lacks the fixtures that `tools/golden/prepare.sh` generates
  (pcaps through the AF_PACKET shim) and the venv lacks PyYAML. So the original's tests that run `align` on the dsp
  capture could not run here; the port's conformance test covers that data.

### What I learned
- `explore.align` depends on `explore.checksum` answering nothing when there is no checksum; any change to what an
  empty answer means has to look at it.

### What was tricky to build
- Keeping the full-match object identical (key order included: `algo, from, to, at, size, endian, samples`), so a
  recorded answer compares equal whatever the comparison does.

### What warrants a second pair of eyes
- A near miss is reported only when there is no full match. If one algorithm matches fully over a short range and
  the real checksum is a near miss over the whole message, only the full match is shown. That is the old behaviour
  for that case.

### What should be done in the future
- The patches for j7ld and kvr0 (Step 5) could join `scripts/upstream/` if the original wants them.

### Code review instructions
- `git show ec5a7b8 -- imports/`; `cd web && pnpm vitest run src/test/checksum-near.test.ts`.

### Technical details
- The original's tests: `PATH=$PWD/build/ccshim:$PATH .venv-golden/bin/python -I -B -m pytest -p no:cacheprovider -q
  imports/epson-driver-2026-12-05/tests/test_ninq_fmt.py`.

## Step 7: REWB-004 merged; the part-2 report for the vault, and what checking it found

All five items now have code on branches. The REWB-004 subagent finished its port (x86-64 decoding, lifting, flow and
listings in Rust behind `rewb_ask`; twelve more presets live), and I merged its branch into `rewb-007/runner`. Then
I wrote the report the request asked for "after 4". I checked each of its claims against the code, and the checking
found three defects. One, in the REWB-006 agent, mattered: the system prompt was rebuilt on every call, though the
models' thinking blocks are bound to it.

### Evidence and commits
- `a3187ef`: merge of `worktree-agent-a105c28eb183fed03`. Conflicts only in the REWB-004 `changelog.md` and
  `tasks.md` (add/add against the empty stubs of 579d499; I took the branch's).
  - On the merged tree: `pnpm test` `Tests  285 passed (285)`, typecheck clean, `rust/build.sh --test` `4 passed` /
    `3 passed`, and the rebuilt `rewb_wasm.wasm` byte-identical to the committed one.
- `7ab052d` (REWB-006 diary Step 3): the frozen system prompt. `264d6f7` (REWB-007 diary Step 4): `breakAt()` on a
  function.
- Final tree:
  - `pnpm test`: `Tests  286 passed (286)`, typecheck clean;
  - `go vet ./... && go test ./...` in `runner/`: ok.
- Report:
  - the note is `go-go-parc/Projects/2026/12/06/PROJECT REPORT - re-workbench - Part 2 - Persistence, Producers, an
    Agent and a Local Runner - …md`;
  - six screenshots are in `_assets/rewb2-*.png`.

### Noteworthy decisions or failures
- Claims the report first got wrong, found on the second reading and corrected from the code:
  - the door is `__host`, not `__door`;
  - two excerpts were paraphrased, not copied;
  - REWB-002's table had the wrong defects for the controls, relative paths and the Script drawer;
  - presets were named `state`/`stream` instead of `j-state`/`e-stream`;
  - "the page shows" a disk failure, when nothing reads `OpfsDisk.failure` (REWB-003 task qrcq);
  - a cause was given for the producer's 2.1 s that was never measured (removed);
  - the goja numbers.
- I ran `rust/build.sh --test` concurrently with the web suite before reading that it copies the `.wasm` into
  `web/`. The copy was identical; the two should not run together.

### Remaining requirements and next action
- Commit and push the vault note and its assets (staging only those).
- Not built, and why:
  - REWB-007 steps 4–5 (oracle and printing need a Mac with the Epson software; install, sign, lldb);
  - event patterns (`fn.calls`/`bin.calls`) for e-debugger;
  - C types;
  - a real agent turn (no key on this machine).

## Step 8: The vault report is published

The part-2 report is committed and pushed to the go-go-parc vault. Before committing, I rendered its four mermaid
diagrams with `mmdc` and looked at each one. Two needed fixes: the architecture diagram's dark fills hid three
labels, and the agent's sequence diagram lacked the step that appends the "Now".

### Evidence and commits
- Vault commit `e132da7` on `main`, pushed (`## main...origin/main`); staged only the note and
  `Projects/2026/12/06/_assets/rewb2-*.png` (six figures). `Research/2026/11/26/.mpl/` and `check.png` stay untracked.
- `mmdc -p pp.json` (`{"args":["--no-sandbox"]}`: Chromium's sandbox cannot start here, `No usable sandbox!`) rendered
  all four diagrams; the wikilink to part 1 and all six figures resolve.
- My vite dev server (PID 844066) is stopped.

### Noteworthy decisions or failures
- Labels used `\n` for line breaks; replaced with `<br/>`. Fills changed to light colours with explicit dark text.

### Remaining requirements and next action
- PR #2 is open. `rewb-003`, `-005`, `-006`, `-004/analysis` and `-007` are pushed without PRs, stacked.
