# Using the workbench: answers, friction, bugs (user-D)

I used the app as a person at the page, at `http://localhost:5314/` (the `pnpm dev` server of this worktree),
driven through the `playwright` MCP server: the workspace combobox in the top bar, the `New` dialog, the
`Script` drawer and its editor, the tiles' controls, the tab titles, the History popover, `Undo`/`Redo`. I did
not change the app. Where I looked at `window.__rewb` to check something I say so.

The three questions and their answers:

1. [The `dsp` bench](#1-the-dsp-bench) — the bytes that rename preset 12 to "Matinee", the checksum, and the counts.
2. [A workspace of my own, `logo-chunks`](#2-a-workspace-of-my-own-logo-chunks) — the PNG chunks, the IHDR, and the
   image's numbers. The script that ran is [`logo-chunks.js`](./logo-chunks.js).
3. [The `state` bench](#3-the-state-bench-move-undo-redo) — what the page shows after a move, an undo and a redo,
   and what the history says.

Then a [friction log](#friction-log) and a [bug list](#bugs).

Screenshots quoted below are in [`screenshots/`](./screenshots/).

---

## 1. The `dsp` bench

*Renaming a preset on an old DSP* (`#dsp`). It runs live in the browser: the status line read
`15 tiles · 165 ms` and there was no *Replay* banner.

The controls are the top-left tile (`ui.controls`): a `name` text box, a `preset` slider (1..16), a `meters`
toggle and a `kind` chooser. I typed `Matinee` into `name`, clicked the `preset` slider and used the arrow keys
to land it on `12` (the number beside the slider reads `12`). The status line then said
`15 tiles · 165 ms · built again: rename (read params.preset)` — the bench re-ran only the tile that reads the
parameter.

### 1a. The bytes that go on the wire

**Tile `rename`** (right column, third group — its title is `Rename preset 12 to "Matinee"`), row `on the wire`:

```
02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03
```

The same tile, row `read back` (the message read by the bench's own grammar), says:

```
name of preset 12 = "Matinee"
```

so the bytes are self-checking: the grammar decodes them back to the rename I asked for.

Reading them as the `Lx48Msg` grammar in that bench does (`grammar` tile, `Lx48Msg: documentation`):
`02` STX, then the body `8e 01 03 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc`, then `03` ETX. The `03` of the
node `0x0103` is the only byte that needed escaping — it went out as `1b 83` (0x1b escape, byte or'd with 0x80).

Field by field (the `grammar` tile's `Lx48Msg: documentation`): `msg` `8e` = `setString`, `node` `01 03`, `address`
`05 00 00 01` (vd 5 = presets, object 1), `param` `00 0c` = preset 12, `data` = `Text { len 07, text "Matinee" }`
(`4d 61 74 69 6e 65 65`), `sum` `dc` = the checksum. The escaped `1b 83` is that node byte, so the body on the wire
is 19 bytes where the body the grammar sees is 18.

Screenshot: [`screenshots/dsp-rename-on-the-wire.png`](./screenshots/dsp-rename-on-the-wire.png).

### 1b. Which checksum, over which bytes

**Tile `checksum`** (`Which checksum? (every body the app sent)`) has exactly one row — every other algorithm
and range it tried fails on some body:

| algo | from | to | at | size | endian | samples |
|---|---|---|---|---|---|---|
| `xor8` | `0x0` | `the checksum` | `-1` | `1` | (empty) | `26` |

That is: an 8-bit XOR of every byte of the message body from offset `0x0` up to (not including) the last byte,
which is the checksum itself; the last byte (`-1`, one byte) is the check. 26 samples, i.e. all 26 bodies the app
sent. The tile `align` (`Messages starting 8f, lined up`) says the same in its `-1` row: `u8.check(xor8())`,
*"xor8 of every byte before it, in all 10"*.

For "Matinee" that is `8e^01^03^05^00^00^01^00^0c^07^4d^61^74^69^6e^65^65 = dc`; I worked that out myself on
paper as a check (not the tool's arithmetic) and it agrees with the `dc` in the wire bytes.

Screenshots: [`screenshots/dsp-checksum-tile.png`](./screenshots/dsp-checksum-tile.png) (the `samples` column is
cut off at the tile's right edge — see friction) and
[`screenshots/dsp-checksum-tile-scrolled.png`](./screenshots/dsp-checksum-tile-scrolled.png) (after scrolling the
tile sideways).

### 1c. How many frames the control app sent, and how many messages both ways

**Tile `frames`** (`App → DSP, cut at 0x02 … 0x03`) lists the app's frames as rows `n` = 1..26, and the tile
**`kinds`** (pivot `Frames by first byte and size`) counts them by first byte:

| side | first | … | total |
|---|---|---|---|
| app | `88` | | 5 |
| app | `89` | | 4 |
| app | `8a` | | 4 |
| app | `8b` | | 1 |
| app | `8e` | | 2 |
| app | `8f` | | 10 |
| dsp | `88` | | 110 |
| dsp | `8e` | | 12 |
| total | | | 148 |

So **the control app sent 26 frames** (5+4+4+1+2+10); the DSP sent 122; 148 frames both ways. The `checksum` tile
agrees with 26 samples.

**Messages in both directions: 168.** The tile `decoded` (`Every message, both ways, in time`) has rows `n` =
1..168: 26 `app`, 142 `dsp`, and 20 of the DSP's rows are `ACK` groups (`what` = `ACK ACK ACK`, the run of `0x06`
between two frames counted as one message). 148 frames + 20 ACK messages = 168. Cross-check: with the `meters`
toggle **on**, the `talk` tile (`Who said what, in time`) is labelled `168 messages between 2`; with it off it says
`58`, because it hides the DSP's 110 metering `set` frames.

So the two numbers differ by what you count: **26 frames from the app** (148 frames both ways) and **168 messages**
both ways, the ACK runs counted as messages.

---

## 2. A workspace of my own: `logo-chunks`

I made it in the page: `New` in the top bar → typed `logo-chunks` into the dialog's `Name` → `Blank`. Then `Script`
in the top bar opened the editor with

```js
// logo-chunks
import { ui } from 'ninq/ui'

const notes = ui.note('Ask the agent, or edit this script.')

export default ui.bench('logo-chunks', { notes })
```

I replaced it with my script (the final text is [`logo-chunks.js`](./logo-chunks.js)) and pressed `Ctrl+S`.
The status line said `4 tiles · 273 ms · saved and ran`.

The bench has four tiles:

- **`logo.png`** (table of facts): file `/ninq-state/ui/fixtures/formats/logo.png`, size `1206 bytes`,
  width `48 pixels`, height `48 pixels`, color type `rgba (bit depth 8)`, chunks `IHDR IDAT IEND`,
  IDAT chunks `1`, CRCs `every one is right`.
- **`PNG chunks (type, length, CRC)`** (table): one row per chunk, with `n`, `at`, `type`, `length`, the `crc`
  the file holds, the `computed` CRC-32 over type+data, and `ok`:

  | n | at | type | length | crc | computed | ok |
  |---|---|---|---|---|---|---|
  | 1 | 0x8 | IHDR | 13 | 0x5702f987 | 0x5702f987 | yes |
  | 2 | 0x21 | IDAT | 1149 | 0x58d9c2ff | 0x58d9c2ff | yes |
  | 3 | 0x4aa | IEND | 0 | 0xae426082 | 0xae426082 | yes |

- **`The IHDR chunk`** (`ui.hex`): the 25 bytes of the IHDR chunk decoded with the library's `PngChunk` grammar, so
  the hex view colours and names every field — `PngChunk.length 13`, `PngChunk.type IHDR`, `data.width 48`,
  `data.height 48`, `data.bitDepth 8`, `data.colorType rgba`, `data.compression 0`, `data.filter 0`,
  `data.interlace none`, `PngChunk.crc 0x5702f987 ✓` (the grammar's own check is `ok`), footer `decoded, no issues`.
- **`Is every chunk CRC right?`** (badge): `yes`, `tested`, `3 chunks`.

### The answers, from those tiles

| question | answer | where |
|---|---|---|
| width | **48 pixels** | `logo.png` table, row `width`; also `data.width 48` in the IHDR tile |
| height | **48 pixels** | `logo.png` table, row `height`; also `data.height 48` |
| color type | **`rgba`** (colour type 6), bit depth 8 | `logo.png` table row `color type`; IHDR tile `data.colorType rgba` (the byte is `06`) |
| IDAT chunks | **1** | `logo.png` table row `IDAT chunks`; the chunks table has one `IDAT` row (1149 bytes) |
| every CRC right | **yes** — all 3 chunks | `logo.png` row `CRCs` (`every one is right`), the chunks table's `ok` column (yes/yes/yes), and the badge |

Screenshot: [`screenshots/logo-chunks-bench.png`](./screenshots/logo-chunks-bench.png).

How the script gets there: `ui.fixture('formats/logo.png')` resolves to the fixture's absolute path in the bundle
(`/ninq-state/ui/fixtures/formats/logo.png`), `src.file(path).data()` gives the bytes, and the script walks them
by hand (signature, then `length`/`type`/`data`/`crc` per chunk, stopping at `IEND`), recomputing each CRC with
`crc32().compute(type ++ data)`. The IHDR tile is `decode(src.bytes(ihdrRaw), PngChunk).as(ui.hex(...))`, and the
badge is `check(...)`. So the numbers come from the file as the page shows it, not from the library's PNG grammar
alone — the two agree (the IHDR decode reports `check: ok` and `decoded, no issues`).

---

## 3. The `state` bench: move, undo, redo

*Widgets over the bench's own state* (`#state`), freshly loaded: status line `8 tiles · 772 ms`, `Undo` and `Redo`
both greyed out, and the board tile `Tasks (drag a card)` with **`todo 2` / `doing 2` / `done 2`**:

- todo: *Name the remaining remote commands* (protocol), *Write the paper size table* (docs)
- doing: *Find the q setb record* (format), *Compare the neutral and contrast jobs* (format)
- done: *Decode the ESC/P-R header* (format), *Check every chunk CRC of logo.png* (files)

Screenshot: [`screenshots/state-0-start.png`](./screenshots/state-0-start.png).

**Step 1 — move.** I dragged the card *Name the remaining remote commands* into the `doing` column.

The page shows **`todo 1` / `doing 3` / `done 2`**, the card now third in `doing`, `Undo` enabled and `Redo`
disabled, and the status line `8 tiles · 772 ms · drawn here: tasks` — the bench was not re-run, the tile bound to
the slice was just drawn again.

The `History` popover says (newest first):

```
Changes to this workspace, newest first. ↺ puts the bench back as it was after that step (you can undo that too).
person   tasks/move   7s   ↺
```

Screenshot: [`screenshots/state-1-moved.png`](./screenshots/state-1-moved.png).

**Step 2 — undo.** I clicked `↶`.

The page shows **`todo 2` / `doing 2` / `done 2`** again, with the card back in `todo` (listed first, as before the
move). `Undo` is now greyed out and `Redo` is enabled. The status line still says
`8 tiles · 772 ms · drawn here: tasks`.

`History` now has two entries:

```
person   undo #0        2s
person   tasks/move               ↺
```

Screenshot: [`screenshots/state-2-undone.png`](./screenshots/state-2-undone.png).

**Step 3 — redo.** I clicked `↷`.

The page shows **`todo 1` / `doing 3` / `done 2`** with the card in `doing` again; `Undo` enabled, `Redo` greyed
out; the status line unchanged.

`History`:

```
person   redo #0        3s
person   undo #0        13s
person   tasks/move     28s   ↺
```

Screenshot: [`screenshots/state-3-redone.png`](./screenshots/state-3-redone.png).

So: the board is the state, undo and redo walk the same action list in both directions, and the history is a log of
the actions taken (`tasks/move`, then the undo and the redo themselves, each attributed to `person`), where the
`↺` button on the `tasks/move` row puts the bench back as it was after that step. Two small oddities: the steps are
numbered from `#0` (`undo #0` means "undo of step 0", and the restore button's label is `Back to step 0`), and the
`History` popover closes every time you press `↶` or `↷`, so you have to reopen it to watch the log grow.

---

## Friction log

In the order I hit it. "Where I looked" is what I tried before I understood.

1. **Tabs are invisible.** The layout groups tiles into tab rows, but the page shows no tab strip: the inactive
   tiles are drawn as if they were separate cards, with their own title bar and their own `×`. I wanted the
   `rename` tile in the `dsp` bench and the `checksum` tile next to it; I looked for a tab bar, then hovered, then
   tried clicking the *title text* — which does switch the group. Nothing tells you that a title bar is the tab,
   and the `×` that closes the tile is right next to it. What would have helped: a visible tab row with the other
   tiles' titles (even truncated), or a hint in the tile header.
2. **Tables are cut off at the tile's edge with no hint.** The `checksum` tile's whole point is its `samples`
   column (26); at the default layout it is clipped (`sampl…`). There is no scrollbar drawn and no ellipsis, so I
   first thought the value was missing. I found it by scrolling the tile sideways with a horizontal wheel
   (`screenshots/dsp-checksum-tile.png` → `screenshots/dsp-checksum-tile-scrolled.png`). Fit-to-width or a visible
   scrollbar would have saved that.
3. **A parameter that is a slider cannot be typed.** The `dsp` bench's `preset` is `param.slider(1..16)`; going
   from the default 7 to 12 was five arrow presses (my first click already moved it to 8). The number beside the
   slider is not editable. For a parameter whose values are that discrete, a number box or a select would be
   quicker.
4. **Nothing in the page teaches bench scripting.** The page's `Agent` panel documents `eval` and says *"The agent
   arrives in phase 5 (it calls the Messages API from the browser)"* — not connected — and the `New` dialog shows
   the presets with one-line descriptions. The manual (`tools/ninqlib/ui/agent.md`) and the library sources are on
   disk only, and `agent.md` is written for an agent driving `eval`, not for a person writing a script in the
   `Script` drawer: I had to read `fmt_formats.js` to learn that `ninq/fmt/formats` exports `PngChunk` and `Ihdr`,
   and `fmt.js` to find that a checksum object has `.compute(bytes)`. A "how to write a bench" panel (or a link to
   `agent.md` and to the current workspace's library list) would have been the single most useful thing.
5. **The error for a plain file path names a server flag that no longer exists.** My first script read
   `src.file('ui/fixtures/formats/logo.png')` — the path the brief names. Saving it gave (banner above the tiles):

   ```
   Reading ui/fixtures/formats/logo.png is not allowed. Use --allow-read ui/fixtures/formats/logo.png at logo-chunks.js:7
   ```

   `--allow-read` is a flag of the *Python* server; this app is frontend-only, so there is no command line to add it
   to, and the file *is* present — as `/ninq-state/ui/fixtures/formats/logo.png`. The working spellings are
   `src.file('/ninq-state/ui/fixtures/formats/logo.png')` or `ui.fixture('formats/logo.png')`. I only learned that
   by reading the worker's source, not from anything on the page.
6. **The `Script` drawer is narrow, fixed and does not wrap.** Reading the script it holds means horizontal
   scrolling even for my 46-line bench; I found no way to widen it from the page (its width is fixed in the CSS at
   `min(560px, 44vw)`, which I read in `app.css` afterwards). (Minor.)
7. **Frames and messages are different units and nothing says so.** The `dsp` bench's `frames`/`kinds` tiles count
   frames (26 from the app), `decoded`/`talk` count messages (168 both ways, the ACK runs included). Answering "how
   many messages" with 148 (frames both ways) is easy to do by accident; a legend in the tile docs would prevent it.
   (`talk`'s count also depends on the `meters` toggle — 58 vs 168 — which is only in that tile's doc string.)
8. **History numbering starts at `#0`.** `undo #0`, `redo #0`, and the restore button's label `Back to step 0`, for
   the first change a person makes. Correct but surprising; `step 1` would read better. The popover also closes on
   every undo/redo, so watching the log while stepping means reopening it each time.
9. **The top bar's workspace name grows after a save.** It started as `logo-chunks`; after saving my script it reads
   `logo-chunks: what is inside a PNG file, chunk by chunk (written in the page Script editor)` — the first comment
   line of the script is being appended to the name. Harmless, but it looks like the name changed.
10. **A producer starts and never does anything, silently.** In the `state` bench, the `run` tile's button
    *▶ Start Read contrast-test.escpr* leaves the tile on `starting · 0 items` indefinitely, the log tile stays at
    `0 lines`, and the status line says `drawn here: running`. No error anywhere. (See bug B2.)
11. **A reload loses everything.** See bug B4 — the workspace I made, the moved card and the undo history all
    vanished on `F5`; the URL fell back to `#agent`. I found out the hard way after taking the answers above.

## Bugs

### B1 — App bug: the `Script` drawer does not follow the bench's `.state()`

The drawer's own hint says *"Every action (moving a tile, selecting, the cursor, a parameter, a slice of your own)
writes into `.state({…})` here"*, and the `Store` popover says the `tasks` slice is *"kept: script"*, with *"last
change: person · redo #0"*. What the page shows does not follow.

Steps (on `#state`, freshly loaded):

1. Drag a card to another column. The board changes (`todo 1 / doing 2 / done 3`), the status line says
   `8 tiles · 1284 ms · drawn here: tasks`.
2. Open `Script`. The editor still shows the script as it was, `id: 6, title: 'Write the paper size table',
   status: 'todo'`, and its `.state({` block contains only `layout: {…}` — no `tasks` key at all.
3. Press `Run`. The editor's text grows (6180 → 6860 characters) and now contains `tasks: [ … ]`.

Expected: the drawer's text follows the actions, as it says it does.
Happened: the drawer keeps the text it had at the last run/save, so the script the person sees is not the whole
story; only `Run` (or a save) brings it up to date.

Evidence: the textarea's value immediately after the move had no `tasks:` key, while the worker's own answer to
`GET ws/state` (which I read through `window.__rewb.client.request('GET', 'ws/state')` — page state, used only to
decide whether the writeback was missing or only the display) already had `tasks: [ { id: 1, …`. Pressing `Run`
made the drawer show it. The discrepancy is on the page side only: the worker's script already had the writeback
while the drawer did not, and the drawer's `script` field is refreshed on save/run but not on the worker's `state`
events. (Switching workspace and back did not refresh it either; the answer stayed cached.)

### B2 — Not computed yet, and it fails silently: producers

Steps: `#state` → the `run` tile (*▶ Start Read contrast-test.escpr*) → click it.
Expected (from the tile and the preset's comment): the log tile `What the producer read` fills, line by line, from
`contrast-test.escpr`.
Happened: the tile shows `starting · 0 items` and stays there (I waited several seconds and re-read the tile), the
log stays at `0 lines`, the status line says `drawn here: running`. Nothing explains that feeds/producers are not
in the browser build yet. Screenshot:
[`screenshots/state-4-producer-stuck.png`](./screenshots/state-4-producer-stuck.png).
This is a part the browser version does not compute yet (the intern guide's P1 list has producers still to do); the
bug is that the page neither does it nor says so — the Replay banner says what a bench is missing, but a producer
that cannot start just hangs.

### B3 — Documentation gap: an error that points at the Python server

The message from friction #5, *"Reading ui/fixtures/formats/logo.png is not allowed. Use --allow-read
ui/fixtures/formats/logo.png at logo-chunks.js:7"*, is the original server's wording. In a frontend-only app there
is no `--allow-read`, and the fixtures are in the bundle under `/ninq-state/ui/fixtures/`. Either the error should
say what is readable (`ui.fixture('…')` and the bundle paths) or the message should be reworded for the browser.
Same family: nothing on the page documents `ui.fixture` or `src.file` at all.

### B4 — Not computed yet: nothing is kept across a reload

Steps: make a workspace in the page (`New` → `logo-chunks` → `Blank`), write and save a script, move a card in
`#state`, then reload the page (`F5`).
Expected: the workspace is still in the list, and the moved card is where I left it.
Happened: after the reload the combobox lists 40 workspaces and `logo-chunks` is not one of them; the `#state`
board is back to `todo 2 / doing 2 / done 2`, `Undo`/`Redo` greyed, and the URL fell back to `#agent`
(`8 tiles · 1284 ms`). `localStorage`, `sessionStorage`, `indexedDB.databases()` and the origin's OPFS listed nothing
at all (I checked with `page.evaluate` after the reload, only to pin down where the loss happens), so a workspace
lives nowhere but in the tab's worker. This is the P1b OPFS work that is not built yet: a
workspace lives only in the tab's worker, and the only durable copy of a bench is its script text, which a person
must copy out by hand. For a user this is the most damaging limitation of the current build; the page does not
warn about it (`#state`'s own comment says a move "is kept in the script").

Side note found while checking B1/B4: my own early "the state survived a reload" reading was wrong —
`page.goto` to the URL the page was already on (only the hash matched) does not reload; a real `page.reload()`
does, and it loses the state. I recorded the mistake here rather than leave the false positive in the answers.

### Small things, recorded but not worth a fix on their own

- The `History` popover closes on `↶`/`↷` (friction #8).
- The workspace name in the top bar grows after a save (friction #9).
- The `dsp` `checksum` tile draws the `endian` column empty rather than hiding it, which reads as a missing value.
