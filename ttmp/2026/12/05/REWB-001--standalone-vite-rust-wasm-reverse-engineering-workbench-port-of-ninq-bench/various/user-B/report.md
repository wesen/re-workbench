# The logger dump, described — user-B

The workspace is `logger-dump.js`. It runs in the worker (`out.problem` is `null`; no tile has an error). Every
answer below names the tile that shows it. I built the workspace with the workbench's tools: `explore().strings()`,
`explore().strides()`, `explore.checksum()`, a `ninq/fmt` grammar, `decode()`, and the grammar's `.check()`.

File: `ui/fixtures/formats/logger-dump.bin` (1587 bytes). Run: `cd web && pnpm vitest run
src/test/zz-user-b.test.ts` with `USER_B_SRC=various/user-B/logger-dump.js` while the temporary runner existed.

---

## 1. The layout

### Header — 32 bytes at 0x00 (tile **header**)

| offset | size | type | field | meaning |
|---|---|---|---|---|
| 0x00 | 4 | `char[4]` | `magic` | `WXL7` |
| 0x04 | 2 | u16 LE | `version` | 3 |
| 0x06 | 2 | u16 LE | `headerSize` | 32 — the channel table follows |
| 0x08 | 4 | u32 LE | `station` | station/logger serial: 40417 |
| 0x0c | 4 | u32 LE | `start` | Unix seconds; 1782000000 = `2026-06-21T00:00:00Z` |
| 0x10 | 2 | u16 LE | `interval` | 600 s between records |
| 0x12 | 1 | u8 | `channelCount` | 4 |
| 0x13 | 1 | u8 | `flags` | 1; the meaning is not documented in the file (bit 0 set) |
| 0x14 | 4 | u32 LE | `recordCount` | 144 |
| 0x18 | 4 | u32 LE | `trailerAt` | 1504 = 0x5e0, where the trailer starts |
| 0x1c | 2 | u16 LE | `reserved` | 0 |
| 0x1e | 2 | u16 LE | `checksum` | 0x43ba — CRC-16/CCITT-FALSE over 0x00..0x1d (see §4) |

### Between the header and the records — the channel table, 0x20..0x3f (tile **channels**)

Four 8-byte descriptors, in channel order:

| offset | size | type | field |
|---|---|---|---|
| +0 | 1 | u8 | `id` (1..4) |
| +1 | 1 | u8 | `kind` (equals `id`) |
| +2 | 1 | i8 | `exponent`: `0xff` = −1 or `0x00` = 0; looks like a scale exponent (0.1 / 1) or a signedness flag |
| +3 | 1 | u8 | `reserved` = 0 |
| +4 | 2 | u16 LE | `nameAt`: offset of the name from the trailer start |
| +6 | 2 | u16 LE | `unitAt`: offset of the unit from the trailer start |

The names/units themselves are not in the descriptor; they are read from the trailer at those offsets (the grammar
does this with `at(r => r.$root.header.trailerAt + r.nameAt, cstr())`). The four descriptors are
`0x20`: `01 01 ff 00 00 00 3c 00`, `0x28`: `02 02 00 00 10 00 41 00`,
`0x30`: `03 03 ff 00 22 00 43 00`, `0x38`: `04 04 ff 00 31 00 47 00`.

### Records — 144 × 10 bytes, 0x40..0x5df (tiles **records**, **faulty**)

| offset | size | type | field | meaning |
|---|---|---|---|---|
| +0 | 2 | u16 **BE** | `temperature` | tenths of °C |
| +2 | 2 | u16 **BE** | `humidity` | whole percent |
| +4 | 2 | u16 **BE** | `pressure` | tenths of a hPa **above 1000 hPa** (see §3) |
| +6 | 2 | u16 **BE** | `wind` | thousandths of a m/s |
| +8 | 1 | u8 | `status` | 0 in all 144 records |
| +9 | 1 | u8 | `checksum` | sum8 of the first 8 bytes (see §4) |

First record (0x40): `00 59 00 46 00 6e 27 1f 00 53` → 8.9 °C, 70 %, 1011.0 hPa, 10.015 m/s, status 0, sum 0x53.
The records are back to back; there is no padding between them.

### After the records — the trailer, 0x5e0..0x632 (tile **trailer**)

83 bytes: `Air temperature\0 Relative humidity\0 Pressure (QFE)\0 Wind speed\0` (four NUL-terminated names),
`degC\0 %\0 hPa\0 m/s\0` (four NUL-terminated units), `WEND`, then a u32 LE = 144 (the record count again).

Nothing else follows: 0x40 + 144 × 10 = 0x5e0, and 0x5e0 + 83 = 1587 = the file size. The spaces between the
header fields and inside the trailer are explained by the table above; there is no hidden padding beyond the
reserved zero fields.

## 2. The station, the start time, the interval, the number of records

From tile **header**:

- station/serial `40417` (0x08),
- start `2026-06-21T00:00:00Z` (0x0c = 1782000000 Unix seconds),
- interval `600 s` = 10 minutes (0x10),
- `144` records (0x14), the last one at `2026-06-21T23:50:00Z` (tile **records**, index 143).

## 3. The channels

Tile **channels** (descriptor bytes and the trailer give the names and units; the scales are inferred from the
record values — see the note):

| id | name | unit | scale (inferred) | raw range (valid records) | physical range |
|---|---|---|---|---|---|
| 1 | Air temperature | degC | raw × 0.1 °C | 62..217 | 6.2..21.7 °C |
| 2 | Relative humidity | % | raw × 1 % | 47..77 | 47..77 % |
| 3 | Pressure (QFE) | hPa | 1000 + raw × 0.1 hPa | 110..137 | 1011.0..1013.7 hPa |
| 4 | Wind speed | m/s | raw × 0.001 m/s | 9984..10051 | 9.984..10.051 m/s |

**Note on the two 16-bit words.** The descriptor carries names, units and one `exponent` byte, but no scale
factor; the file does not record the scales. The ranges and behaviour decide it: word 3 is smooth (drifts from
`0x006e` to `0x0089` over the day), word 4 is noisy around `0x2710` (= 10000). A barometer is the smooth quantity and
wind the noisy one, so word 3 is pressure and word 4 wind. If the two were swapped (word 3 wind at 0.1 m/s = 11.0–
13.7 m/s, word 4 pressure at 0.1 hPa = 998.4–1005.1 hPa) the pressure would jump by up to ~1 hPa between consecutive
10-minute samples, which is not how a barometer behaves. The alternative is shown here so the reader can judge; the
`raw × 0.1`/`raw × 0.001` readings are the ones used in the records tile.

The `exponent` byte is `0xff` (−1) for channels 1, 3, 4 and `0x00` (0) for channel 2; read as a decimal exponent
that would say 0.1/0.1/0.1 vs 1, which agrees with temperature, pressure and wind having a fractional scale and
humidity being whole percent.

## 4. The checksums

Tile **checks** (and the grammar's `.check()` results in tile **problems**):

- **Header:** `crc16/ccitt-false` over the **first 30 bytes**, 0x00..0x1d; stored little-endian as u16 at **0x1e**.
  Stored `0x43ba`, computed `0x43ba` — ok. (Found with
  `explore.checksum([file.slice(0,0x40)], { at: 0x1e, size: 2 })`: the hit is `crc16/ccitt-false`, `from: 0`,
  `to: 30`, `endian: 'le'`.)
- **Records:** `sum8` (the sum of the bytes, mod 256) over the **first 8 bytes** of the record (the four samples);
  stored in the **last byte** (record offset 9). The byte at offset 8 is 0 in every record. 143 of 144 records
  match.

The grammar writes this as `.check(sum8().over('temperature','humidity','pressure','wind'))` on the last byte and
`.check(crc16().over('magic', …, 'reserved'))` on the header's last u16.

## 5. Which records are marked faulty, and how

Tile **faulty**: records **40, 41 and 42** (times `06:40`, `06:50`, `07:00`). There is no per-record fault flag:
the `status` byte at record offset 8 is 0 in all 144 records. The logger marks the failed *samples* instead:

| rec | temperature word | humidity word | pressure word | wind word |
|---|---|---|---|---|
| 40 | `0x0261` | `0x00ff` | `0x7f82` | `0x2700` |
| 41 | `0x0263` | `0x00ff` | `0x7f82` | `0x2711` |
| 42 | `0x0267` | `0x00ff` | `0x7f83` | `0x270a` |

The temperature and pressure words have a fault code in their **high byte** (`0x02` and `0x7f` instead of the usual
`0x00`); their low bytes (`0x61/0x63/0x67`, `0x82/0x82/0x83`) still carry the last plausible reading (9.7/9.9/10.3 °C,
1013.0/1013.0/1013.1 hPa). Humidity is the sentinel `0x00ff` = 255 %, out of range. Wind is unchanged and stays
valid. All three records' `sum8` checksums **match**: these marks were written deliberately, they are not later
corruption. That is why the records tile shows `temp 60.9 °C, humidity 255 %, pressure 4264.2 hPa` for them and
flags them as `fault: yes`.

## 6. Which records fail their checksum, and what is probably wrong

Tile **problems** (the only decode issue) and tile **checks** (third row): record **97**, at `0x413` for its
checksum byte. `sum8` of its first 8 bytes is `0xe9`; the data says `0xed`. The two differ by `0x04`, a **single
bit**. Its samples are all in the range of its neighbours (temperature 21.4 °C, humidity 49 %, pressure 1012.8 hPa,
wind 10.043 m/s), so the bad bit is most likely in the stored checksum byte itself (`0xed` where `0xe9` was
written); a one-bit flip in one of the data bytes would explain the same difference and the file cannot tell the two
apart. Either way: one bit of the record is corrupt, and this is the only record the file's own checksum rejects.

## 7. Highest and lowest air temperature

Tile **extrema** (valid, checksum-ok records only; the fault codes of §5 and broken record 97 are excluded):

- **highest: 21.7 °C** at record 92 = `2026-06-21T15:20:00Z`,
- **lowest: 6.2 °C** at record 18 = `2026-06-21T03:00:00Z`.

---

## Friction log

Where I looked and what would have helped, in the order I hit it.

1. **Showing a file's bytes.** I copied the `d-file-format`/`i-unknown` style and wrote
   `src.file(...).as(ui.hex(...))`. This failed: `"The source … has no as. It has: desc, name, stream, data,
   size, …"`. The rule is that `.as()` belongs to a decoded query, not to a `Source`; `decode(file, SomeGrammar).as(
   ui.hex())` works. The error message is good, but `agent.md`'s "any value can be shown with any widget of its
   shape" made me try it. **A doc line "a source must be decoded first; `.as()` is on the decoded value" would have
   saved a cycle.** (Documentation gap, not an app bug.)
2. **`issues()` and `.as()`.** `decode(file, Dump).issues().as(ui.table())` fails with `not a function`: `issues()`
   returns a plain array, not a query. `agent.md` lists `f.issues()` right beside `f.as(...)`; the shortest fix is
   `ui.table().of(decode(...).issues())`. **Either make `issues()` a query or say in the doc that it is an array**
   (same for `stats()`/`coverage()` if they return arrays). (API/doc rough edge.)
3. **`explore.checksum` is all-or-nothing.** With all 144 records as samples it returned `[]` for the record
   checksum, because record 97 is deliberately corrupt. I only found `sum8` by cutting the record into
   `first 8 bytes + last byte` and reasoning about the last byte, then confirming with the grammar's `.check()`.
   A tool that requires *every* sample to agree cannot find the algorithm of a file that *has* a bad record; a
   near-match report (`n/144 samples match`) or an `allow`/`most` option would turn that from a half-hour of
   guessing into one call. (Tool limitation; the doc says "in every sample given", but the consequence for
   corrupted files is not stated.)
4. **Queries vs plain arrays.** Half the widgets take `.as()` (query) and half `.of()` (plain value), and a wrong
   guess gives `not a function` without naming the right form. A single sentence in `agent.md` — "`query.as(widget)`
   or `ui.widget().of(plainValue)`" — is there, but the error message does not point at it. (Documentation/UX.)
5. **Finding the header checksum.** `explore.checksum` found it in one call once I guessed the right `at`
   (0x1e). Before that, I had read 0x1c..0x1f as an `f32` because `00 00 ba 43` is 372.0 — a good reminder that a
   plausible float can be two small integers plus a checksum. The `counts`/`checksum` tools did their job; the
   friction was mine.
6. **No scale field.** The format stores the unit strings but not the scale factors, and the descriptor's
   `exponent` byte is ambiguous (0xff/0x00). I had to infer the scales and the pressure/wind order from the value
   ranges. That is inherent to the exercise ("nobody described it"), but the report marks every inferred item so
   the reader can disagree.
7. **Running without a browser.** `testApp()` + `app.create(name, null, source)` + `app.run(name)` is exactly
   what the brief said. One small paper cut: vitest swallowed `console.log` from the test, so I had to write to
   `process.stdout`; and the first runner I wrote called its own helper recursively (`const log = (...) => log(...)`)
   — my bug, not the workbench's.
8. **Telling a fault from corruption.** The file has no explicit fault byte; the three faulty records carry
   sentinel/fault-code words and still pass `sum8`, while the corrupt record 97 fails `sum8` but looks otherwise
   normal. Recognising that split took the `stats` probe (ranges of each word) and the `faulty` tile. A useful
   analysis idiom, but not something the app highlights; `explore.align` is the closest tool and I did not find a
   one-call "which records are outliers" helper.

## Bugs

None of these break the app; all are either documentation gaps or tool limitations, and nothing here is a
"browser does not compute it yet" case — the whole format decodes in the worker.

| # | what | steps | expected | happened | kind |
|---|---|---|---|---|---|
| 1 | `.as()` on a `Source` | `src.file(ui.fixture('formats/logger-dump.bin')).as(ui.hex())` in a workspace | a hex tile, or an error that says to decode first | `The source … has no as. It has: desc, name, stream, data, size, from, slice, hex, length, decode, toJSON, toString.` | documentation gap (agent.md's "any value can be shown" reads as if sources are included) |
| 2 | `.issues().as(...)` | `decode(file, Dump).issues().as(ui.table())` | a table of issues | `not a function` (the `.as` on a plain array) | API/doc rough edge; use `ui.table().of(...)` |
| 3 | checksum search over a file with a bad record | `explore.checksum(records, { at: -1, size: 1 })` with all 144 records | the record algorithm (`sum8`) | `[]` — no candidate, because record 97 does not match | tool limitation (all-or-nothing); a near-match count would fix it |
| 4 | scale/order of words 3 and 4 | read tile **records** / **channels** | a scale in the file | only names, units and an ambiguous `exponent` byte; scales inferred from ranges | inherent to the unknown format; documented as inferred, alternative given |

## Tiles of the workspace

- **header** — every header field with offset, size, type, value and meaning.
- **channels** — id, name, unit, scale, descriptor bytes/offsets.
- **records** — all 144 records with index, UTC time, physical values, raw sum and sum8 result.
- **faulty** — the three fault-marked records with their raw words.
- **problems** — the grammar's decode issues (record 97's checksum).
- **checks** — header CRC and record sum8 summary.
- **extrema** — highest and lowest air temperature with record index and UTC time.
- **trailer** — names, units, `WEND`, record count.
- **hex** — the bytes, with the grammar's field spans.
- **grammar** — `ui.docs().of(Dump)`: the doc of every part.
