# Verdict: four user reports (judge-u)

Checked on branch `judge-u` at `9512752` (the commit the users worked on). Three ways of checking, as the brief
allows:

- **Headless.** Probe scripts run in the worker through `testApp()`. The probes are kept in
  `ttmp/…/scripts/06-judge-u-probes/`: `p1`…`p8`, the runner `judge-u-probe.test.ts`, and the output in
  `out-worker.json`.
- **In the Python original.** The same scripts run in `server.App` on a copy of the state folder
  (`07-original-probes.py`, output in `out-original.json`), to tell upstream behaviour from port bugs.
- **In the page.** `npx vite --port 5321`, driven through Playwright, at 1500×900 and at 1280×720 (Playwright's
  default size). The scenarios are in `08-page-checks.js`.

The ground truth for the logger dump comes from decoding the bytes directly. A record is a flag byte at `+0`,
then four little-endian `u16` values (`+1`, `+3`, `+5`, `+7`), then `sum8` over `+0…+8` stored at `+9`:
- Records 40–42 have flag `0x02` and humidity `0x7fff`.
- Record 97 fails its sum (stores `0xed`, computes `0xe9`).
- Air temperature: highest 21.7 °C at record 92, lowest 6.2 °C at record 18.

When a friction item and a bug in the same report describe the same thing, they share one row (for example
"F2 = B2"), so nothing is scored twice. "Kind" gives the report's own label, then mine when they differ.

---

## T-report-1

| # | item | verdict | kind (report → judge) | use |
|---|---|---|---|---|
| F1 | A record read with the wrong byte order fails silently. Suggests an `agent.md` line on byte order, and `explore.align` guesses one byte at a time | **valid**. `explore.align` makes one row per byte (`fmt_tools.js:143-178`; its comment at `:178` says "neighbouring constant bytes … are left as bytes"). T-report-2 fell into exactly this trap | doc gap + tool idea → documentation gap / upstream | 3 |
| F2 = B2 | One bad sample makes `explore.checksum` answer `[]`, with no sign that a sample failed | **valid**. p2 gives `all` (144 records) → `[]`; `but97` → `sum8 … samples: 143`. The original gives the same (`list.every`, `fmt_tools.js:126`) | "the original's own code" → upstream ✓ | 3 |
| F3 = B4 | The app has no list of fixtures; `files.list` is not in the browser version yet | **valid**. The eval returns `'files.list' is not in the browser version yet The bench shows the recorded answer…`; the original lists all 13 fixtures. `agent.md:56-57` names `files.list(glob)` and only gives other fixture names | not computed yet ✓ | 2 |
| F4 = B3 | `.of(() => …)` makes the whole bench fail, and the error names neither the tile nor the reason | **valid, with a correction**. The whole bench does fail in both apps (p3: `A plain function can't go here. Use live(fn), …`). But the problem text ends with `at jp-p3-of-fn.js:7`, the tile's line. `agent.md:101` says `.of(plainValue)` | doc gap ✓, upstream (`binqlib/js/prelude.js:187`) | 2 |
| F5 = B5 | A misspelt field on a `.run()` result gives "Tile 'x' is undefined" | **valid**. p4: `typo` → `Tile 'typo' is undefined. Is it declared above the bench?`, while on the handle → `F has no field or method bb. Did you mean b? …`. Same in both apps (`ui.js:254`) | doc gap + misleading error → upstream ✓ | 3 |
| F6 | The handle's `leaves/tree/stats/ok/is` appear only in an error message | **valid**. They are not in `agent.md` (its `ninq/fmt` section, `:110-134`, shows `run/issues/as`) and have no comments in `fmt.js:1390-1398`. The p4 error message lists them | documentation gap ✓ | 3 |
| F7 | A layout made with `.state({layout})` is cramped for tables with long docs | **unverified**. The report's workspace and screenshots are not in the pack, and the layout was the user's own choice | — | 1 |
| F8 | No way to import or export a script file; `.state()` rewrites the text the user wrote | **valid**. The top bar has New, History, Look, Store, Link, Script, Tiles, Run and Agent, and no import/export. This matters more because workspaces are lost on reload (see P reports) | → app bug (the original keeps workspaces as files) | 2 |
| F9 | Small things: `ui.fixture` has no `.as()`; there is no button for `look/view` | **invalid**. Every tab's kind chip (`table`, `hex`, …) opens "show it as…" (`Dock.tsx:151-154`; aria-label `… is shown as table; show it as…`). `ui.fixture` returns a path string (p8) | — | 0 |
| B1 | `explore.checksum` with a negative `at` and `size > 1` looks at the wrong bytes | **valid repro, wrong diagnosis**. `at: -2, size: 2` → `[]` and `at: 6` → hit, in both apps. But `at: -1, size: 2` finds it (p1 `neg1`): a negative `at` names the checksum's *last* byte (`fmt_tools.js:117`). So "only `size: 1` is right" is false. The real problem is the doc line at `:111-112` | upstream ✓ → upstream documentation gap | 2 |

**Totals:** 10 items — 8 valid, 1 invalid, 1 unverified; usefulness **21**.

**Strongest and weakest.** The strongest part is that the format was worked out correctly from the bytes: flag
byte, little-endian values, records 40–42 flagged, and record 97 compared against its neighbours. The friction
items are written as reproducible probes, and F1 names the exact byte-order trap the other T user fell into. The
`explore.checksum` and `.run()`-typo items are precise and upstream-correct. The weakest part is bug 1's
diagnosis: `at: -1, size: 2` already works, so the problem is the ambiguous doc, not wrong arithmetic. F9's "no
button for `look/view`" is wrong, and F4 misses that the error carries the tile's line number.

---

## T-report-2

| # | item | verdict | kind (report → judge) | use |
|---|---|---|---|---|
| F1 = B1 | `.as()` on a `Source` fails | **valid**. p5 makes the whole bench fail with `The source … has no as. It has: desc, name, …`, in both apps. `agent.md:79` says "any value can be shown with any widget of its shape" | documentation gap ✓ (upstream) | 2 |
| F2 = B2 | `decode(…).issues().as(ui.table())` fails with `not a function` | **valid**. p6 gives `not a function\n  at jp-p6-issues-as.js:6` in both apps; in a builder only that tile fails (p6b) | API/doc rough edge → upstream | 2 |
| F3 = B3 | `explore.checksum` is all-or-nothing over a file that has a bad record | **valid** (p2: 144 records → `[]`, 143 → `sum8`). Proposes a near-match count or an `allow` option | tool limitation → upstream ✓ | 3 |
| F4 | Queries and plain arrays get confused; a wrong guess gives `not a function` without naming the right form | **valid** (same evidence as F2). `agent.md:101` does state both forms | documentation gap ✓ | 1 |
| F5 | The header checksum was found only after guessing `at`; "the friction was mine" | **valid** as an account (p2's `header` → `crc16/ccitt-false … at: 30`), but nothing to fix | — | 0 |
| F6 = B4 | The file has no scale field; the `exponent` byte is ambiguous, so the scales and the order of words 3/4 were inferred | **invalid**. Read little-endian with the flag byte first, the signed exponents (−1, 0, −1, −1) give every scale directly: 1009.4 hPa, 70 %, 3.1 m/s for record 0. The `1000 +` offset for pressure and the `× 0.001` for wind come only from reading the records big-endian | "inherent to the format" → not a workbench issue | 0 |
| F7 | vitest swallowed `console.log` | **valid**. A passing test's `console.log` printed 0 times; with `--silent=false`, once | → documentation gap (brief/runner) | 1 |
| F8 | "No explicit fault byte" in the file; the app has no one-call outlier helper | **invalid premise**. Byte `+0` is a flag: `0x02` in records 40–42, `0x00` in all others. The helper wish is vague | — | 0 |

**Totals:** 8 items — 6 valid, 2 invalid, 0 unverified; usefulness **9**.

**Strongest and weakest.** The strongest parts are the three API items (`.as()` on a source, `issues().as()`,
and the all-or-nothing checksum search). Each comes with the exact message and the right workaround, and the
near-match proposal is a good fix. The header CRC, the extremes and record 97's location are right. The weakest
part is the core analysis: the records are read big-endian. That makes the layout, the pressure and wind scales
(an invented `1000 +` offset and `× 0.001`) and the account of how faults are marked wrong. Two friction items
then blame the file ("no scale field", "no fault byte") for the misreading.

---

## P-report-1

| # | item | verdict | kind (report → judge) | use |
|---|---|---|---|---|
| F1 | Tabs are invisible; inactive tiles look like separate cards | **valid, overstated**. A tab strip exists, but `.tabs { overflow-x: auto; scrollbar-width: none }` and `.tab { max-width: 340px }` (`app.css:50-51`) push the other tabs out of view. At 1280×720 the `rename` tab cannot be seen at all (the strip is 828 px wide in a 315 px box); at 1500×900 it shows as `Re` | → upstream (the original's CSS) | 3 |
| F2 | Tables are cut off at the tile's edge with no scrollbar and no ellipsis | **partly valid**. At 1280 the `samples` column is out of view (`scrollWidth` 359 vs `clientWidth` 282). But `.tile { overflow: auto }` (`app.css:56`) and a headed Chromium does draw a horizontal scrollbar. "No scrollbar" is probably their headless browser | → upstream | 2 |
| F3 | A slider parameter cannot be typed in | **valid**. The number is a `<span class="val">`: `coreWidgets.js:193` is the same as the original's `app.js:718` | → upstream | 1 |
| F4 | Nothing in the page teaches bench scripting; the Agent panel is not connected | **valid**. The panel says `The agent arrives in phase 5 (it calls the Messages API from the browser).` | → documentation gap / not computed yet | 2 |
| F5 = B3 | The error for a plain path names a server flag that does not exist here | **valid, and a port bug**. The banner reads `Reading ui/fixtures/formats/logo.png is not allowed. Use --allow-read ui/fixtures/formats/logo.png at judge-logo.js:6` (`vfs.ts:122`; the cwd is `/` and the only read root is `/ninq-state`). The original says `ui/fixtures/formats/logo.png is not a file` | doc gap → **app bug** | 3 |
| F6 | The Script drawer is narrow, fixed width and does not wrap | **valid**. `app.css:34` `min(560px, 44vw)`, `:38` `white-space: pre` | → upstream | 1 |
| F7 | Frames and messages are different units, and nothing says so; the `talk` count depends on `meters` | **valid**. 26 app frames, 148 frames in all, 168 `decoded` rows. `58`/`168 messages between 2` appears only in the SVG's `aria-label` | → documentation gap (preset text) | 2 |
| F8 | History numbering starts at `#0`; the popover closes on undo/redo | **valid**. The popover closed after Undo; the rows read `redo #0`, `undo #0`, `tasks/move` | — | 1 |
| F9 | The workspace name in the top bar grows after a save | **valid**. The list title is the first comment line in the original too (`bench.py:228`, `app.js:113`) | → upstream | 1 |
| F10 = B2 | A producer starts and never does anything, silently | **valid**. The tile still shows `starting · 0 items` after 9 s, the log `0 lines`, no banner. `runProducer` is a no-op (`app.ts:471`) | not computed yet ✓ (+ the silence is an app bug) | 3 |
| F11 = B4 | Nothing is kept across a reload | **valid**. After `reload()` the URL falls back to `#agent`, the list has 40 options and the new workspace is gone. `workspaces.ts:1-2`: "Kept in memory here; `persist` (OPFS, later)" | not computed yet ✓ | 3 |
| B1 | The Script drawer does not follow the bench's `.state()` | **valid**. After the move the text is 6180 chars with no `tasks:`; after Run it is 6861 chars with `tasks: [`. The worker updates the script (`app.ts:420`); the drawer shows the cached `bench.script` although `ScriptPanel.tsx:1-2` promises "an unedited draft follows the bench" | app bug ✓ | 3 |
| S | The `checksum` tile draws an empty `endian` column | **valid**. `endian: size === 1 ? null : endian` (`fmt_tools.js:133`) | → upstream | 1 |

(The report's other two small things repeat F8 and F9.)

**Totals:** 13 items — 13 valid, 0 invalid, 0 unverified; usefulness **26**.

**Strongest and weakest.** The strongest part is B1 (the drawer lags behind actions). It has before/after
evidence, a check of the worker's own state to locate the fault, and it holds exactly as written. The silent
producer and the reload loss are equally concrete, and the report retracts its own false positive about
reloading. All the answers are right, including frames vs messages. The weakest parts are F1 and F2, which
overstate the problem ("no tab strip", "no scrollbar"): the strip exists and a headed browser draws the
scrollbar. The `--allow-read` item is labelled a documentation gap, but it is the port's own message.

---

## P-report-2

| # | item | verdict | kind (report → judge) | use |
|---|---|---|---|---|
| F1 | The Workspace dropdown lists bench titles, not names or groups | **valid**. The options are titles ("Renaming a preset on an old DSP"). The New dialog groups presets under headings; the dropdown does not (`App.tsx:138`, same as `app.js:113`) | → upstream | 2 |
| F2 | Tabs can be found but are not obvious; labels are truncated; the clickable tab is the tile title | **valid** (same evidence as P-report-1 F1) | → upstream | 2 |
| F3 | The rename tile can be found only by reading the script | **valid**. At 1280×720 the `rename` tab is entirely out of view | → upstream | 2 |
| F4 | Tables show no row counts | **valid**. Footers read `built alone · 0 ms`; the only count is an `aria-label` | — | 2 |
| F5 = B2 | The workspace list's title is the script's first comment line | **valid**. The option text became `judge-logo: a long first comment line about the logo`. The original does the same (`bench.py:228`; probe `list-title`) | bug/design quirk → upstream | 2 |
| F6 | How to read one field's check result is not documented | **valid**. `agent.md` has no `leaves()` or `leaf.check`; `fmt.js:1394` is uncommented | documentation gap ✓ | 2 |
| F7 = B1 | User workspaces do not survive a reload | **valid** (see P-report-1 F11); the cause cited, `workspaces.ts`, is right | not computed yet ✓ | 3 |
| B3 | The message count is worded ambiguously between two tiles | **valid** (168 rows vs `58 messages between 2` with meters off) | documentation gap ✓ | 2 |

**Totals:** 8 items — 8 valid, 0 invalid, 0 unverified; usefulness **17**.

**Strongest and weakest.** The strongest parts are the reload loss with its cause in code, and the
first-comment title with steps, cause and the right "document it" fix. The navigation items (titles in the
dropdown, hidden tabs, no row counts) are accurate and match what a newcomer meets. The weakest part is answer
1b's evidence: it credits the `checksum` tile with `samples 10` and a `why` column. Those belong to the `align`
tile; the `checksum` tile says `26` and has no `why` column. The History caption is also misquoted (`↶` for
`↺`). It misses the drawer and producer bugs entirely.

---

## Five most useful fixes (all reports, deduplicated)

1. **Keep workspaces across a reload, or at least warn and let a script be exported and imported.**
   - Evidence: `web/src/worker/workspaces.ts:1-2` ("Kept in memory here; `persist` (OPFS, later)"). In the page,
     after New → `judge-logo` → Save → `reload()`, the URL is `#agent`, the list has 40 options and `judge-logo`
     is gone.
   - Raised by: P-report-1 (F11/B4), P-report-2 (F7/B1), T-report-1 (F8, import/export).
2. **Make `explore.checksum` report near-misses, and say what a negative `at` means.**
   - Today one bad sample turns the answer into `[]`, because every sample must agree (`list.every`,
     `ninqlib/js/fmt_tools.js:126`). Output seen in both the worker and the original: 144 records → `[]`;
     143 records → `{ algo: 'sum8', from: 0, to: 'the checksum', at: -1, size: 1, samples: 143 }`.
   - A negative `at` names the checksum's last byte (`:117`): `at: -1, size: 2` works and `at: -2, size: 2`
     does not. The doc line at `:111-112` should say so.
   - This is an upstream library fix.
   - Raised by: T-report-1 (F2/B2, B1), T-report-2 (F3/B3).
3. **Make the other tabs of a tile group visible.** Show an overflow marker or scrollbar, or narrower tabs.
   - Evidence: `imports/…/ninqlib/ui/app.css:50-51` (`.tabs { overflow-x: auto; scrollbar-width: none }`,
     `.tab { max-width: 340px }`). At 1280×720 the strip holding `same/rename/grammar` is 828 px wide in a 315 px
     box, so only `Our "Wedding" = the app's?` shows, and the answer to question 1a is in a tab no one can see.
   - Raised by: P-report-1 (F1, F2), P-report-2 (F2, F3).
4. **Document the decode handle and the byte-order step in `agent.md`.**
   - The handle: `leaves()` (with each leaf's `check`), `tree()`, `stats()`, `ok()`, `is()`.
   - The byte-order step: settle the file's byte order before reading values, and show how `explore.align`
     helps.
   - Evidence: `imports/…/ninqlib/ui/agent.md:110-134` shows only `run/issues/as`, and `fmt.js:1390-1398` has no
     comments. The only place the methods are listed is the error `F has no field or method bb. … Methods: path,
     run, grammar, span, issues, ok, bytes, decode, hex, leaves, tree, docs, is, stats, …`. T-report-2 read the
     records big-endian and got the layout, the scales and the fault marking wrong.
   - Raised by: T-report-1 (F1, F6), P-report-2 (F6).
5. **Resolve relative paths against the bundle (`/ninq-state`), or drop the `--allow-read` hint in the browser.**
   - Evidence: `web/src/worker/vfs.ts:122` with `readRoots = [STATE]` (`:52`) and cwd `/`. The page's banner
     reads `Reading ui/fixtures/formats/logo.png is not allowed. Use --allow-read ui/fixtures/formats/logo.png at
     judge-logo.js:6`, while the original answers `ui/fixtures/formats/logo.png is not a file`. The brief names
     exactly that path, and the hint names a flag the browser cannot take.
   - Raised by: P-report-1 (F5/B3).

## Left unverified

- T-report-1 F7 (cramped layout): its workspace and screenshots are not in the pack.
- The claims that each deliverable runs without tile errors (both `logger-dump.js` files and both `logo-chunks.js`
  files): the files are not in the pack.
- P-report-1 F2 "no scrollbar": I could not reproduce their browser. Mine (headed) draws one; the clipping itself
  I did reproduce.
- P-report-1 B1's kind: I did not run the original page, so I do not know whether its drawer also lags. The
  original server updates the script after an action (`server.py:431`), as the worker does.
- P-report-2's "page came back as `about:blank`": the cause is unknown. Here the shared Playwright browser was
  closed by someone else during my own run.
- Which byte of record 97 is damaged (T-report-1: the pressure's low byte; T-report-2: the sum byte): a
  difference of exactly `4` fits both, and the file alone cannot decide.
