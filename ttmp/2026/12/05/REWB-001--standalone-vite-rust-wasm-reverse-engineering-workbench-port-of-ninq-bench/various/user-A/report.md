# `logger-dump.bin`: a format nobody documented, described with the workbench

Deliverables in this folder:

- `logger-dump.js` — the workspace: a `ninq/fmt` grammar for the format, a doc on every part, and 17 tiles that
  show the header, the channels, the records in physical units with their times, the problems, and the two
  checksums. It runs in the workbench with no tile error (17 tiles, `problem: null`, 150–350 ms).
- `report.md` — this file: the answers with the tile that shows each one, then the friction and the bugs.
- `shots/` — screenshots of the workspace in the app (`saved.jpg`: the whole bench after pasting the script through
  New → Blank → Script → Save; `x-problems.jpg`, `x-faults.jpg`, `x-hex.jpg`, `y-header.jpg`: four tiles).

**How to open it.** `cd web && pnpm dev`, open `http://localhost:5173`, press **New → Blank**, open the **Script**
drawer, paste `logger-dump.js`, press **Save**. (There is no "open a script from a file" button; see the friction
log. The headless way, which is how I ran it most of the time, is the probe in
`ttmp/…/scripts/06-user-A-probe/` — `PROBE_SCRIPT=<path> pnpm vitest run src/test/user-a-probe.test.ts`.)

Tile names below are the ones the app shows; the workspace ids are in `logger-dump.js` next to them.

---

## 1. The layout

**Tile `The parts of the file`** (read off the grammar's own tree, so it cannot drift from the decoder) and
**tile `The structure`**:

| at | size | part | ends because |
| --- | --- | --- | --- |
| `0x0000` | 32 | header | `headerSize` = 32 in the header itself |
| `0x0020` | 32 | channel table | 4 entries × 8 bytes (`channelCount`) |
| `0x0040` | 1440 | records | 144 × 10 bytes (`recordCount`) |
| `0x05e0` | 75 | channel names (60) and units (15) | `stringsOffset`; the entries name the first unit at 60, and the last unit ends the block at 75 |
| `0x062b` | 4 | `WEND` | the end marker |
| `0x062f` | 4 | record count (`u32` = 144) | the last byte of the file (0x632; the file is 1587 = 0x633 bytes) |

Nothing lies between them: no padding, no alignment, no gaps, and no trailing slack (the last four bytes are the
count). Every integer in the file is **little-endian** — the header's `u16`s, the record's values, the `u16`
checksum, and the channel entries' offsets all are.

**Tile `The header: 32 bytes`** (leaves of the grammar, so offsets, sizes and docs come from the grammar):

| offset | size | type | field | value here | meaning |
| --- | --- | --- | --- | --- | --- |
| `0x00` | 4 | char[4] | `magic` | `WXL7` | the file type — and the only name in the file |
| `0x04` | 2 | u16 | `version` | 3 | format version |
| `0x06` | 2 | u16 | `headerSize` | 32 | length of the header = offset of the channel table |
| `0x08` | 4 | u32 | `station` | 40417 | **not established**; the only unexplained scalar (see §2) |
| `0x0c` | 4 | u32 | `start` | 1782000000 | Unix seconds of record 0 = `2026-06-21T00:00:00Z` |
| `0x10` | 2 | u16 | `interval` | 600 | seconds between records |
| `0x12` | 1 | u8 | `channelCount` | 4 | channels = entries = names = units |
| `0x13` | 1 | u8 | `recordFormat` | 1 | **not established**; most likely the record layout version |
| `0x14` | 4 | u32 | `recordCount` | 144 | records after the channel table |
| `0x18` | 4 | u32 | `stringsOffset` | 0x5e0 | where the names and units are |
| `0x1c` | 2 | u16 | `reserved` | 0 | 0; nothing in the file explains it |
| `0x1e` | 2 | u16 | `crc` | 0x43ba | crc16/ccitt-false of `0x00`–`0x1d`, little-endian |

**Tile `One record: 10 bytes`** (leaves of record 0):

| offset | size | type | field | meaning |
| --- | --- | --- | --- | --- |
| `+0` | 1 | u8 | `flags` | `0x00` ordinary, `0x02` the record is marked faulty |
| `+1` | 2 | u16 le × 0.1 | `temperature` | air temperature, °C |
| `+3` | 2 | u16 le × 1 | `humidity` | relative humidity, % (`0x7fff` = no reading) |
| `+5` | 2 | u16 le × 0.1 | `pressure` | pressure (QFE), hPa |
| `+7` | 2 | u16 le × 0.1 | `wind` | wind speed, m/s |
| `+9` | 1 | u8 | `sum` | sum8 of bytes `+0`…`+8` |

A record stores **no time and no number**: both come from its position (`time = start + n × interval`,
`n` = position after the channel table). The four values are in the channel table's order.

**Between/after, in one sentence each.** Between the header and the records sits the channel table (one 8-byte
entry per channel: `number`, `slot`, `exponent` as a signed byte, a zero pad byte, `nameOffset`, `unitOffset`).
After the records comes the string block (the four names, then their four units, each NUL-terminated, 75 bytes in
all), the four bytes `WEND`, and the record count once more.

## 2. The station, the start time, the interval, the records

**Tiles `What this file says`, `The header: 32 bytes`, `The records, in physical units, with their time`.**

- **Station: `WXL7`** — the four ASCII bytes at `0x00`, the only name or identifier anywhere in the file. Honest
  caveat: those four bytes are also the file's magic, and no document says which of the two they are. The other
  candidate is the `u32` at `0x08`, which is **40417**; nothing in the file refers to it, and it is not a checksum
  of any region (I swept the header, the channel table, the records and the string block with crc16, sum16, sum8,
  crc32 and adler32 — tile `How the checksums were found` documents the checksum tooling; the sweep itself is in
  the diary). So: name → `WXL7`, number → 40417, and the file does not say which is "the station".
- **Start: `2026-06-21T00:00:00Z`** (`u32` at `0x0c` = 1782000000; a round number, which is what a 00:00 start of
  a daily dump looks like).
- **Interval: 600 s = 10 minutes** (`u16` at `0x10`).
- **Records: 144**, the first at 00:00:00Z and the last at `2026-06-21T23:50:00Z` — exactly one day.

## 3. The channels

**Tile `The channels`** — the 8-byte entries at `0x20` joined to the strings they point at (`0x5e0` + the offset):

| # | slot in a record | exponent → scale | name (where) | unit (where) |
| --- | --- | --- | --- | --- |
| 1 | `+1` | −1 → ×0.1 | Air temperature (`0x5e0`) | degC (`0x61c`) |
| 2 | `+3` | 0 → ×1 | Relative humidity (`0x5f0`) | % (`0x621`) |
| 3 | `+5` | −1 → ×0.1 | Pressure (QFE) (`0x602`) | hPa (`0x623`) |
| 4 | `+7` | −1 → ×0.1 | Wind speed (`0x611`) | m/s (`0x627`) |

The exponent is stored as one **signed** byte (`0xff` = −1) followed by a zero pad byte; raw × 10^exponent is the
value in the unit. `slot` equals `number` in every entry, so the entry order and the record order agree.

## 4. The checksums

**Tiles `The header's crc16`, `Every record's sum8, stored and computed`, `The problems in the file`, and
`How the checksums were found (explore.checksum)`.**

- **Header:** `crc16/ccitt-false` (polynomial `0x1021`, init `0xffff`, no final xor — the name the workbench's
  `crc16()` gives it) over the **30 bytes at `0x00`–`0x1d`**, stored as a **little-endian `u16` at `0x1e`**.
  Computed `0x43ba`, stored `0x43ba` → it agrees.
- **Records:** **`sum8`** — the nine bytes of the record added up mod 256 — over `+0`…`+8` (the flag byte
  included), stored in the **last byte, `+9`**. 143 of the 144 records agree; the one that does not is §6.
  That the flag byte is covered is proven by the three faulty records: their flag is `0x02` and their sums only
  work if it is counted.
- **Where the strings are** has no checksum of its own: damage there would go unnoticed, apart from the channel
  table's offsets not landing on a NUL-terminated name.
- **How it was found:** `explore.checksum([header], { at: 0x1e, size: 2 })` returned exactly one row —
  `crc16/ccitt-false`, `from: 0`, `to: 30`, `endian: 'le'` — and `explore.align` on 12 record slices ended with the
  row `{'at': -1, 'guess': 'checksum', 'as': 'u8.check(sum8())', 'why': 'sum8 of every byte before it, in all 12'}`.
  Both tiles keep that provenance.

## 5. The records marked faulty

**Tiles `The records marked faulty` and `The problems in the file`.**

**Records 40, 41 and 42** — `2026-06-21T06:40:00Z`, `06:50:00Z`, `07:00:00Z`, at `0x1d0`, `0x1da`, `0x1e4`.

**How they are marked:** bit 1 (`0x02`) of the record's first byte; the flag byte is `0x00` in all 141 others.
A record has no other place for a status: after the four values only the sum is left (the `0x00` bytes at
`+2`, `+4` and `+8` are the high halves of temperature, humidity and wind, which fit in a byte). The grammar's
`.valid()` on `flags` is what puts these three in the problems tile as
`2: the record is marked faulty: its readings must not be believed`.

That the mark is exactly that bit is not an impression: a bit census over all 144 records (diary, Step 2) lists
the bits that are *not* set in every record, and `byte 0, bit 1` is set in exactly `40,41,42`.

**What is wrong inside them:** the humidity reads `0x7fff` = 32767 % in all three — the classic "sensor had no
reading" sentinel. Everything else in those records is plausible (9.7 / 9.9 / 10.3 °C, 1011.4 hPa). Their `sum8`
values are **correct**, so the file was written that way on purpose: it is a flag, not damage.

## 6. The record that fails its checksum

**Tiles `The record whose sum8 is wrong, and its neighbours`, `Every record's sum8, stored and computed`,
`The problems in the file`.**

**Record 97** — `2026-06-21T16:10:00Z`, at `0x413` — is the only one: its bytes `00 d6 00 31 00 80 27 3b 00 ed`
add up (mod 256) to `0xe9`, and it stores `0xed`. The file's own checksum reports
`sum8 is 0xe9, the data says 0xed`.

**What is probably wrong:** the difference is exactly `4` = one bit (`0x04`), so **one bit was lost (or one byte
came out 4 low)** between the moment the record was summed and the moment it was written. The most likely byte is
the low byte of the pressure: record 97 reads `0x2780` = 1011.2 hPa, while records 96 and 99 both store `0x2784` =
1011.6 hPa (and 98 stores `0x2783`); with `0x2784` the record's sum comes out at `0xed`, i.e. right. The rest of the
record is intact and plausible (21.4 °C, 49 %, 5.9 m/s). The only other byte whose `+4` would also fit the
neighbours is the wind (`0x3b` → `0x3f`, 5.9 → 6.3 m/s), which is why this reads "probably" and not "certainly".

## 7. The air temperature: highest and lowest

**Tile `The air temperature: highest and lowest`** (and the whole series in `The records, in physical units, with
their time`), leaving out the three faulty records and the damaged one:

- **Highest: 21.7 °C at `2026-06-21T15:20:00Z`** (record 92).
- **Lowest: 6.2 °C at `2026-06-21T03:00:00Z`** (record 18).

The curve is the ordinary one — falling to dawn, up to mid-afternoon, down again — which is also what made me
trust the channel assignment: humidity runs the other way (70 % at midnight, 47 % at 14:40).

---

## Friction log

What was hard, where I looked, and what would have helped. (I did not change the app; this is what a user of it
hits.)

1. **Reading a record as the wrong thing was silent.** For a while I read the ten bytes as four **big-endian** u16
   plus a status byte plus a sum. The values then looked sane-ish (a wind of 11.0–13.0 m/s, pressure 998–1005 hPa),
   so nothing complained: `decode` reported no issues, the arrays decoded, the trends were smooth. What eventually
   told me was (a) everything else in the file is little-endian, (b) the channel table names pressure third, and my
   parse put a wind-like series third, (c) the three "odd" records came out as a humidity of `0x7fff` — a sentinel —
   only in the correct parse. **What would have helped:** a line in `ui/agent.md` under `ninq/fmt` saying "settle
   the file's endianness before anything else — `.endian('le')` on the outermost struct, then read the values
   again"; and `explore.align` suggesting *groupings* ("bytes 1–2 read as a u16 le counts up smoothly; bytes 1–2 as
   u16 be does not"), which is exactly the information that would have settled it in one step. Today `align` only
   guesses one byte at a time.
2. **`explore.checksum` over many samples returned `[]` because one sample was bad**, with nothing to say so (bug 2
   below). I first ran it on 4 records (found), then on 12 (found), then on all 144 (`[]`) — and the natural
   conclusion from `[]` is "there is no checksum here". Only `explore.align` kept the answer alive. A user who
   starts with all the records, as one should, would conclude the opposite of the truth.
3. **Finding the file and its fixtures.** The brief gave the path, so this is small, but as a user I had to guess
   that `ui.fixture('formats/logger-dump.bin')` is how a script reads a fixture, and there is no list of them in the
   app; `files.list()` — which would list them — is not in the browser version yet (it says so, see bug 4). The
   examples in `agent.md` (`ui.fixture('dwx/pump-housing.dwx')`) are the only hint about the naming.
4. **Tiles that read the file have to be builders.** `ui.table({…}).of(() => …)` fails the whole bench at load
   ("A plain function can't go here. Use live(fn), or pass the function to a method that records it."), while
   `id: s => ui.table({…}).of(realValue)` is what works. `agent.md` documents `.of(plainValue)` and `s => tile` but
   not this trap; the error does not name the tile either.
5. **`decode(...).run()` gives plain objects**, so a misspelled field is `undefined`: my tile showed
   `ERROR: Tile 'typo' is undefined. Is it declared above the bench?`, which sends you looking for a missing tile
   rather than a misspelled field. The handle itself is much better — `decode(…).temprature` answers
   `F has no field or method temprature. Fields: a, b, recs. Methods: path, run, grammar, span, issues, ok, bytes,
   decode, hex, leaves, tree, docs, is, stats, …`. Which brings me to:
6. **The handle's most useful methods are documented only in an error message.** `leaves()` returns every field
   with `path, name, start, end, kind, value, doc, issue, check` — exactly the rows a "here is the layout" table
   needs, and what this workspace now uses instead of a hand-written table; `tree()` gives the parts with their
   spans; `stats()` gives `{ms, issues, size, read, left}`; `ok()`/`is()` answer "did it decode". I only found them
   by misspelling a field once. **What would have helped:** three lines in `agent.md`'s formats section.
7. **The layout I wrote with `.state({layout})` is cramped for tables with long docs** (screenshot `y-header.jpg`
   in the diary's shots: the `doc` column of `The header: 32 bytes` wraps into a two-word-wide column). A table
   with a doc per row wants most of the window. Nothing broken; a `ui.docs()` tile next to it is the better way to
   read the docs.
8. **No "open script from a file".** My deliverable is a `.js` file; the only way in is New → Blank → Script →
   paste → Save. That works (screenshot `saved.jpg`), and `.state({…})` coming back through the editor means the
   file does not stay as I wrote it. An "import script" and an "export script" button would make a workspace
   shareable as a file, which is what this task asked for.
9. **Small things that cost minutes:** `ui.fixture('…')` gives an object without `.as()` (its error message lists
   what it *does* have, so that was fine); the top menus are `Tiles` (dock/close), `History`, `Look` (colours), and
   `Store` (the action log) — I looked in them for a way to show a tile with another widget, and `agent.md`'s
   `dispatch({ type: 'look/view', … })` has no button anywhere I could find (I did not need it in the end); and a
   click of mine hit a hidden copy of a tab label, which is my Playwright, not the app.

## Bugs

Each entry: the steps, what I expected, what happened, the evidence, and what kind of a problem it is.

### Bug 1 — `explore.checksum` with a negative offset and `size > 1` looks at the wrong bytes

- **Steps.** Make a sample whose last two bytes are a `crc16/ccitt-false` of the six before it:
  `01 02 03 04 05 06 1c d7` (crc16 of the first six = `0xd71c`). Then, in a workspace,
  `explore.checksum([sample], { at: 6, size: 2 })` and `explore.checksum([sample], { at: -2, size: 2 })`.
- **Expected.** Both find `crc16/ccitt-false over bytes 0…6`, because `-2` is that same place counted from the end
  (the tool's own doc: "A negative `at` counts from the end (-1: the last byte)").
- **Happened.** `at: 6` → one hit; `at: -2` → `[]`. The code is
  `const where = d => at0 < 0 ? d.length + at0 - (size - 1) : at0`, so with `size: 2` a `-2` lands on **byte 5**
  instead of byte 6; only `size: 1` (where `size - 1` is 0) is right, which is why this file's 1-byte record sum
  gave me the right answer.
- **Evidence.** The probe output (exact):

  ```
  === tile pos6 [table] at: 6, size: 2 (the checksum is the last two bytes; counted from the start)
  [ { "algo": "crc16/ccitt-false", "from": 0, "to": 6, "at": 6, "size": 2, "endian": "le", "samples": 1 } ]
  === tile neg2 [table] at: -2, size: 2 (the same place, counted from the end)
  []
  ```
  Reproduce with `web/src/test/user-a-probe.test.ts` (kept at `ttmp/…/scripts/06-user-A-probe/`) on the script
  `probe-8-negative-at.js` in the same folder.
- **What kind.** A bug in the workbench's `ninq/fmt` tools (`imports/epson-driver-2026-12-05/tools/ninqlib/js/fmt_tools.js`,
  loaded into the worker as `@ninq/js/fmt_tools.js?raw`). Not a port regression: the browser runs the original's
  own code, so the Python server has it too.

### Bug 2 — one bad sample makes `explore.checksum` answer `[]`, with no sign that a sample failed

- **Steps.** `explore.checksum(records, { at: -1, size: 1 })` on the first 4 record slices, then on all 144.
- **Expected.** A hit plus something like "3 of 144 samples disagreed", or at least the count of samples that
  matched — the tool's answer is a *universal* claim ("in every sample given") and it should show its work.
- **Happened.** 4 records → `[{ algo: 'sum8', from: 0, to: 'the checksum', at: -1, size: 1, samples: 4 }]`;
  all 144 → `[]`. Not a single hint that 143 of 144 agreed, and `samples: 4` is the only place the sample count
  appears at all — in the *successful* answer.
- **Evidence.** The two probe outputs above (probe 3 in the diary), and the tile
  `How the checksums were found (explore.checksum)` in `logger-dump.js`, which now runs the tool on exactly the 143
  records whose sums agree, because on all 144 it returns nothing.
- **What kind.** A gap in the workbench's tools: the negative answer cannot be distinguished from "no checksum".
  Again the original's own code, not the port. (`explore.align` is the tool that behaved well here.)

### Bug 3 — `.of(fn)` fails the whole bench, and the error names neither the tile nor the reason

- **Steps.** In a workspace, write a tile as `n: ui.table({ title: 'x' }).of(() => decode(...).run().records)`.
- **Expected.** Either the function is called when the tile is drawn (a tile may be a builder `s => tile`), or an
  error that says so and points at the tile.
- **Happened.** The whole script fails at load: `problem: A plain function can't go here. Use live(fn), or pass the
  function to a method that records it.` — and no tiles at all, so nothing else in the bench is visible. The same
  happens for any top-level error (`src.file(...).as(ui.hex())`: "The source … has no as. It has: desc, name, …",
  which at least names the object).
- **Evidence.** The headless runner's first run of `logger-dump.js`: `=== problem: A plain function can't go here. Use
  live(fn), or pass the function to a method that records it.` (diary, Step 2/3).
- **What kind.** Mostly a documentation gap in `ui/agent.md` (tiles as builders vs `.of()`); the missing tile id in
  the message is an app-level nicety. Per-tile errors *do* work — a tile that throws shows
  `ERROR: my own mistake` on that tile and the rest of the bench still draws.

### Bug 4 — `files.list` is not in the browser version yet

- **Steps.** `files.list('ui/fixtures/formats/*')` in an eval (the way `agent.md` describes listing files).
- **Expected.** The fixtures under that glob (the agent doc lists `files.list(glob)` as part of the API).
- **Happened.** `'files.list' is not in the browser version yet The bench shows the recorded answer until this part
  of the engine is ported.` — a clear, honest message, and the bench still runs.
- **Evidence.** `PROBE_EVAL='files.list("ui/fixtures/formats/*")'` → the message above.
- **What kind.** A part the browser version does not compute yet (and says so). Related: `bin(...)`, `b.fn(...)` and
  everything else of the engine are in the same boat, which is why this task was doable at all with `ninq/fmt` alone.

### Bug 5 — a misspelt field on a `.run()` result becomes "Tile x is undefined"

- **Steps.** `typo: s => decode(src.fixture('formats/logger-dump.bin'), F).run().temprature` (a misspelt field on a
  `.run()` result).
- **Expected.** A did-you-mean, as the handle gives: `F has no field or method temprature. Fields: …`.
- **Happened.** `typo: null` with `ERROR: Tile 'typo' is undefined. Is it declared above the bench?` — the message
  is about the *tile*, not about the *field*, and sends you looking in the wrong place.
- **Evidence.** Probe 11 output in the diary.
- **What kind.** Documentation gap (the docs say "a misspelled field or method is an error with a suggestion" — true
  for the handle and for recorded lambdas, not for `.run()`'s plain objects) plus a misleading error text.

### Not a bug, but worth saying

The workspace ran in the page with **no tile errors** and 17 tiles at ~150–350 ms, including three that decode the
whole file again (`leaves()`-based). The only console error in the page was a 404 for a favicon. So the app itself
held up: everything that got in my way was a tool's answer, a missing doc line, or the way a script gets into the
app.

## What I could not settle (and would need one more file for)

- Whether `WXL7` is the station name or the file's magic (the `u32` 40417 at `0x08` is the other candidate for
  "station", and nothing in the file points at either).
- The meaning of `0x13` (`1`) and `0x1c` (`0`) in the header. A dump from another logger would probably make both
  obvious in one comparison (`explore.diff(a, b)` exists for exactly that).
- Whether the version field's "3" is checked by any reader: `version` and `magic` are the natural things to check,
  but there is no reader in the file to compare with.
