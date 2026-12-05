# user-C report: using the REWB workbench

Worktree: `cosplay-u-c`, app at `http://localhost:5313/`.
Everything below was done through the page with the Playwright MCP browser: the Workspace dropdown, `New`,
the `Script` editor, `Save`, the tiles, the controls, the board and the `History` popover. Where I say "tile data" I
also checked `window.__rewb.store` — that is noted explicitly; no answer comes from that alone.

Screenshots cited are in `screenshots/`.

---

## 1. The `dsp` bench — renaming a preset on an old DSP

**How I got there.** From the landing page (`#agent`) I opened the **Workspace** dropdown and chose
"Renaming a preset on an old DSP" (URL becomes `#dsp`, 15 tiles). The bench opens live (no "Replay" banner —
this bench is one the browser computes).

### 1a. Bytes on the wire to rename preset 12 to "Matinee"

**Answer (copied from the tile):**

```
02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03
```

and the tile's "read back" row says `name of preset 12 = "Matinee"`.

**How.** In the `controls` tile I typed `Matinee` in the **name** box and moved the **preset** slider to **12**
(clicking the slider landed on 8; ArrowRight moved it one step at a time, the box then read 12). The bytes are in
the **Rename preset 12 to "Matinee"** tile, which is a tab behind the `Our "Wedding" = the app's?` badge in the
bottom-right panel; click that tab, then its first row, **on the wire**.
Evidence: `screenshots/dsp-rename-matinee.png`, `screenshots/dsp-bench.png`.

Structure, as the page shows it: `02` STX, then the (escaped) body, then `03` ETX. The body reads
`8e 01 03 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc`: `8e` = setString, `01 03` = node, `05 00 00 01` =
vd 5 / object 1, `0c` = preset 12, `07` = text length, `Matinee`, `dc` = checksum. The `03` inside the body is
escaped as `1b 83` because `03` is the framing byte.

### 1b. Which checksum, and over which bytes

**Answer: XOR8 — the XOR of every body byte before it** (from offset 0x0 up to, but not including, the checksum
byte; i.e. the last byte of the unescaped body is the XOR of all preceding body bytes). The captured renames
("Wedding", "Sunday AM") both satisfy it, and so do all 26 frames the app sent.

**How.** In the middle column I switched from the `Messages starting 8f, lined up` tab to the
**Which checksum? (every body the app sent)** tab. The tile shows `algo xor8`, `from 0x0`, `to the checksum`,
`at -1`, `size 1`, samples 10, and its "why" column says "xor8 of every byte before it, in all 10".
Evidence: `screenshots/dsp-checksum.png`. The `grammar` tab documents the same field as
`sum: u8.hex().check(xor8()) .doc('xor of every byte before it …')`.

### 1c. Frames the control app sent / messages in both directions

**Answer: the app sent 26 frames; there are 168 messages in both directions** (26 from the app, 142 from the DSP).

**How.**
- The **App → DSP, cut at 0x02 … 0x03** tile lists the app's frames with `n = 1 … 26` (I counted the rows of
  that table in the page; the last row is n=26, an `8a` unsubscribe). Evidence: `screenshots/dsp-bench.png`.
- The **Every message, both ways, in time** tab (behind the frames tile in the same panel) lists `n = 1 … 168`
  with `side` app/dsp; the bottom row is n=168. Evidence: `screenshots/dsp-every-message.png`.
- Breakdown: 26 app + 142 dsp. 110 of the DSP messages are the level/meter stream; with **meters** off the
  **Who said what, in time** sequence tile reports "58 messages between 2" (those meter frames filtered out and
  consecutive ACKs drawn as one label). That is the only place the page states a message count in words.

---

## 2. A workspace of my own: `logo-chunks`

**How.** **New** → name `logo-chunks` → **Blank** → **Script** → replaced the script → **Save**
(the header then says "saved and ran"). The final script is `logo-chunks.js` in this folder. URL `#logo-chunks`.

The bench has three tiles:
- `logo.png` — a table: width, height, color type, bit depth, IDAT chunks, chunks in all, every CRC right?
- `Chunks (type, length, CRC)` — one row per PNG chunk with a `crcRight` column (`right`/`wrong`) read from the
  grammar's `crc32().over('type','data')` check.
- `IHDR chunk` — a hex view of chunk 0 with its fields coloured (length, type, IHDR fields, CRC).

**Answers from those tiles** (`screenshots/logo-chunks-final.png`, `screenshots/logo-chunks.png`):

| Question | Answer |
|---|---|
| width | **48** |
| height | **48** |
| color type | **rgba** (code 6) |
| bit depth | **8** |
| number of IDAT chunks | **1** |
| every CRC right? | **yes** (IHDR length 13, IDAT length 1149, IEND length 0 — all `crcRight = right`) |

The IHDR hex tile also shows `length 13`, `type IHDR`, `data.width 48`, `data.height 48`, `data.bitDepth 8`,
`data.colorType rgba`, `data.compression 0`, `data.filter 0`, `data.interlace none`, `crc 0x5702f987`.

Note on how CRC status is obtained (this took reading the library source): the decoded leaves carry the check
result, so the script does
`file.chunks[i].leaves().find(l => l.path.endsWith('.crc')).check.ok`.
The `ninq/fmt` user docs show `.issues()` but not how to read a single field's check, so this is a
documentation gap (see Friction).

---

## 3. The `state` bench: move, undo, redo

**How.** Workspace dropdown → "Widgets over the bench's own state" (`#state`). The board has todo/doing/done,
2 cards each. I dragged the card **"Name the remaining remote commands"** (todo) onto the **done** column, then
pressed the toolbar **↶ Undo**, then **↷ Redo**, opening **History** after each step.

**What the page shows after each step**

1. **Before** — todo 2, doing 2, done 2 (`state-1-before.png`).
2. **After the drag** — todo 1 ("Write the paper size table"), doing 2, done 3 (Decode the ESC/P-R header,
   Check every chunk CRC of logo.png, Name the remaining remote commands). The Undo arrow becomes enabled.
   History popover: **`person  tasks/move`** (`state-2-after-move.png`, `state-2-history.png`).
3. **After Undo** — back to todo 2 / doing 2 / done 2; the card is back in todo. Undo disabled, Redo enabled.
   History popover, newest first: **`person  undo #0`**, then **`person  tasks/move`**
   (`state-3-after-undo.png`, `state-3-history.png`).
4. **After Redo** — todo 1 / doing 2 / done 3 again. History popover, newest first:
   **`person  redo #0`**, **`person  undo #0`**, **`person  tasks/move`**
   (`state-4-after-redo.png`, `state-4-history.png`).

The History popover's own caption: "Changes to this workspace, newest first. ↶ puts the bench back as it was
after that step (you can undo that too)."

---

## Friction log

- **Reaching a known bench.** The landing URL is `#agent`; all benches are behind the **Workspace** dropdown,
  which lists *bench titles* ("Widgets over the bench's own state"), not workspace/preset names. To know that
  title was `j-state` / `i-dsp` I had to read `imports/…/tools/ninqlib/presets/*.js`. A slug or a group heading
  in the dropdown (the presets have groups) would have saved that.
- **Tabs are discoverable but not obvious.** The DSP answers live in tabs: the checksum table is behind
  `Messages starting 8f, lined up`, the wire bytes behind the `Our "Wedding" = the app's?` badge. Tab labels are
  truncated ("Wh…", "Every …"), and the clickable tab is the tile title, not an explicit tab chip with its full
  name. I found them by reading the script, not the screen.
- **The rename tile is findable only via the script.** Nothing on screen says "rename" until that tab is open.
  Showing the produced bytes in the always-visible tile (or naming the tab "rename") would help.
- **No visible counts.** The frames and messages tiles are scroll tables; neither shows "26 rows"/"168 rows".
  I counted `n` down the table (and checked the store to confirm 168). A footer count on tables would make
  "how many" questions answerable at a glance.
- **Workspace names vs titles.** The dropdown label comes from the first comment line of the script, not the
  name typed in New and not the bench title. Two `logo-chunks` entries looked different after I edited the
  leading comment (details under Bugs).
- **Reading per-field check results is undocumented for users.** I needed `leaves()` and `leaf.check.ok` to
  report "CRC right". `agent.md` documents `.issues()` and `.check(...)` on grammars, not how a script asks one
  field whether its check passed. I found it in `fmt.js`.
- **A full reload is destructive.** The first `logo-chunks` (and the Matinee/12 control values and the state
  bench edits) disappeared when the browser page came back as `about:blank`; after navigating back to
  `#logo-chunks` the app fell back to `#agent` and `info.workspaces` had no `logo-chunks`. I recreated it and
  took `logo-chunks-final.png`. This is the known "OPFS later" gap, but it is easy to hit while working.

## Bugs, gaps and not-yet-computed parts

1. **User workspaces do not survive a page reload — browser version does not persist yet.**
   Steps: New → `logo-chunks` → Blank → Script → Save (header "saved and ran"); reload / new page; navigate to
   `#logo-chunks`.
   Expected: the saved workspace is listed and opens.
   Happened: `info.workspaces` contains only the preset workspaces; `#logo-chunks` falls back to `#agent`.
   Cause: `web/src/worker/workspaces.ts` keeps workspaces in a `Map` in the worker ("Kept in memory here;
   `persist` (OPFS, later)"). Category: **a part the browser version does not compute yet**, not a logic bug.
   Evidence: `screenshots/logo-chunks.png` (created and working) vs the post-reload store contents in the diary;
   the bench was re-created to take `screenshots/logo-chunks-final.png`.
2. **The workspace list title is the script's first comment line, not the workspace name.**
   Steps: create `logo-chunks` (first line `// logo-chunks` → dropdown says "logo-chunks"); edit line 1 to
   `// logo-chunks: PNG chunk table and the IHDR chunk of ui/fixtures/formats/logo.png` and Save.
   Expected: dropdown keeps the workspace name (or shows the bench title `logo.png chunks`).
   Happened: dropdown entry became the whole first comment sentence, while the URL/name stayed `logo-chunks`
   (`screenshots/logo-chunks.png` before, `screenshots/logo-chunks-final.png` after making line 1 `// logo-chunks`).
   Cause: `Workspaces.list()` uses `header(source)[0]`. Category: **bug/design quirk** in the workspace list;
   at minimum the docs should say the first comment is the display title.
3. **Message-count wording is ambiguous between two tiles (documentation/UI).**
   "Every message, both ways" has 168 rows, but "Who said what, in time" says "58 messages between 2" because it
   filters the 110 meter frames and merges ACKs. Neither tile explains the difference. Category: **gap in the
   documentation/UI wording**, not a computation bug.
