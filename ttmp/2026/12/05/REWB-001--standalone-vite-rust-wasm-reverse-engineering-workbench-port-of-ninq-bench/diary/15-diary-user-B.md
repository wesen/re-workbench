# Diary — user-B (using the workbench to describe an undocumented logger dump)

This is the diary of the `user-B` subagent. I am a **user** of the workbench, not its developer: I may not change
`web/src/`, `rust/`, `imports/` or `golden/`, and my deliverables go to `various/user-B/`.

## Step 1: Orientation and a way to run the workspace without a browser

I read `AGENTS.md`, the user documentation (`imports/epson-driver-2026-12-05/tools/ninqlib/ui/agent.md`), the
`d-file-format.js` and `i-unknown.js` presets, the format-library source (`js/fmt.js`, `js/fmt_tools.js`) and the
runner used by the tests (`web/src/test/live-helpers.ts`). I installed the web dependencies and wrote a temporary
test runner in `web/src/test/zz-user-b.test.ts` that reads a workspace script from the ticket folder, runs it with
`testApp()`, and prints `out.problem` and every tile's `value`/`error`.

### Prompt Context
**User prompt (verbatim):** "You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code. […] # Your task: use the workbench (REWB) … A memory dump was pulled off a data logger that nobody documented: `ui/fixtures/formats/logger-dump.bin` … Work out the format with the workbench, and write a workspace that describes it." The full brief is in the initial message of this session; I keep it as given and do not paraphrase it here.
**Assistant interpretation:** Use the workbench's own tools (`explore`, `explore.checksum`, `explore.align`, `frames`, grammars, `decode`, `sum8`, `crc16`) to reverse the format, then hand in `logger-dump.js` and `report.md`.
**Inferred user intent:** Test whether a newcomer can actually use the workbench as an analysis tool, and record the friction honestly.
**Commit (code):** (probes not committed yet)

### What I did
- `cd web && pnpm install --frozen-lockfile --offline` (done; `Done in 341ms`).
- Wrote `web/src/test/zz-user-b.test.ts` (temporary; must not be committed) and probe scripts
  `ttmp/.../scripts/06-user-B-probe-explore.js`, `07-user-B-probe-structs.js`, `08-user-B-probe-checksums.js`,
  `09-user-B-probe-stats.js`, `10-user-B-probe-grammar.js`.
- Ran `USER_B_SRC=scripts/NN-...js pnpm vitest run src/test/zz-user-b.test.ts`.

### What worked
- Running a workspace source through `app.create(name, null, source)` + `app.run(name)` works, and tile values come
  back as plain JSON. Vitest swallowed `console.log`, so the runner writes to `process.stdout` instead.
- `explore(file).strings()` found the magic `WXL7` and the trailer strings (`Air temperature`, `Relative humidity`,
  `Pressure (QFE)`, `Wind speed`, units, `WEND`).
- `explore(file).strides()` found a stride of 10 bytes (score 0.44) — the record size.
- `explore.checksum(hdr, {at,size})` found the header checksum: `crc16/ccitt-false` over bytes 0..29, stored as a
  little-endian u16 at 0x1e.
- The record checksum is `sum8` over the first 8 bytes, stored in the last byte (the byte before it is 0). I first
  missed it because `explore.checksum` requires *every* sample to match, and one record is deliberately corrupted;
  reconstructing samples of `first 8 bytes + last byte` and running the check on subsets/using the grammar's
  `.check()` showed it.
- A full grammar (header, channel descriptors with `at(... cstr())` names/units, records, trailer) decodes with
  exactly one issue: `records[97].checksum`, `sum8 … is 0xe9, the data says 0xed`.

### What didn't work
- `src.file(...).as(ui.hex(...))` — a `Source` has no `as`; the error listed the methods it has. Use
  `decode(file, Grammar).as(ui.hex(...))` instead.
- `decode(...).issues().as(...)` — `issues()` returns a plain array; arrays have no `as`. Use
  `ui.table(...).of(decode(...).issues())`.
- My first struct attempt read `0x1c..0x1f` as an `f32` (372.0). That was wrong: it is `u16 reserved = 0` followed
  by the u16 header checksum `0x43ba`. The checksum hit from `explore.checksum` corrected me.
- Mis-assigning record words: a 10-byte record looked like "5 u16"; the sum8-at-byte-9 relation showed it is
  `4 × u16 + status byte + sum8 byte`.

### What I learned
- `explore.checksum` finds an algorithm only if *all* samples agree; for a file with corrupted records, run the
  search on individual records or let the grammar's `.check()` report the bad one.
- `src.slice(off, size)` gives a `Source`, so records can be cut out for `explore.align`/`explore.checksum`.
- Big-endian u16 words in the records, little-endian in the header/descriptors.

### What was tricky to build
- The channel descriptors carry offsets into the trailer (name, unit). Reading them in the grammar needed
  `at(r => r.$root.header.trailerAt + r.nameAt, cstr())`; this works because `at` does not advance the cursor.
- Deciding the physical scales/order of the four sample words (see Step 2 and the report): the file itself only
  gives names and units, not scale factors.

### What warrants a second pair of eyes
- The pressure/wind assignment: which of the two 16-bit words is pressure and which is wind, and the pressure
  bias (I read word 3 as `1000 + raw*0.1 hPa`, word 4 as `raw*0.001 m/s`). The report lists the alternative.
- The exact fault-marking mechanism (see Step 2).

### What should be done in the future
- A user-facing note that `explore.checksum` needs consistent samples; and that `.as()` belongs to decoded
  queries, not to sources or arrays.

### Code review instructions
- Review only `various/user-B/logger-dump.js`, `various/user-B/report.md`, this diary, and the probe scripts
  under `scripts/06..10-user-B-*`. Nothing under `web/src/`, `rust/`, `imports/`, `golden/` is touched.

### Technical details
- Header: `WXL7`, version 3, header size 32, station 40417, start 1782000000 (2026-06-21T00:00:00Z), interval 600 s,
  4 channels, flags 1, 144 records, trailer at 1504, u16 reserved 0, u16 CRC-16/CCITT-FALSE at 0x1e.
- Channel descriptor: `id, kind, exponent, reserved, nameAt(u16 le), unitAt(u16 le)`.
- Record: `temperature, humidity, pressure, wind` (u16 be), status u8, sum8 u8.
- Trailer: four NUL-terminated names, four NUL-terminated units, `WEND`, u32 record count.

## Step 2: What the analysis found

The record words are `[temperature, humidity, pressure, wind]`. Temperature is tenths of °C (`8.9`, `8.6`, …),
humidity is whole percent (`70`, `72`, …). The remaining two words are both 16-bit and need physical reasoning:
word 3 (`0x006e` … `0x0089`) is smooth and drifts over the day; word 4 (`0x2700` … `0x2743`) is noisy around
10000. Pressure should be the smooth one and wind the noisy one, so I read word 3 as pressure `1000 + raw*0.1 hPa`
(1011.0–1013.7 hPa) and word 4 as wind `raw*0.001 m/s` (≈10 m/s). The alternative (word 3 wind at 0.1 m/s, word 4
pressure at 0.1 hPa) is in the report; it makes pressure jump by up to 1 hPa per 10-minute sample, which is not
what a barometer does.

The three faulty records are 40, 41 and 42. No per-record flag byte marks them (byte 8 is 0 in all 144 records);
instead the samples themselves carry the fault codes: temperature words `0x0261/0x0263/0x0267` (high byte `0x02`,
low byte still the last plausible reading), humidity `0x00ff` (255 %, out of range), pressure words
`0x7f82/0x7f82/0x7f83` (high byte `0x7f`). Wind stays valid. Their sum8 checksums match, so the marks are
deliberate, not later corruption.

Record 97 is the one that fails its checksum: stored `0xed`, computed `0xe9`; the two differ by `0x04`, a single
bit, so exactly one bit is wrong. All its samples are in the neighbours' ranges, so the most likely culprit is the
checksum byte itself (or a one-bit data flip; the file cannot tell which).

Air temperature extremes among valid records: minimum `6.2 °C` at record 18 = `2026-06-21 03:00:00Z`; maximum
`21.7 °C` at record 92 = `2026-06-21 15:20:00Z`.

### Evidence and commits
- Probes: `scripts/06..10-user-B-*.js`; runner: `web/src/test/zz-user-b.test.ts` (removed before commit).
- Commit: pending.

### Noteworthy decisions or failures
- `explore.checksum` over all records returned no candidate for the record checksum because one record is
  corrupted; the grammar's `.check()` is what isolated it.
- The channel `exponent` byte (`i8`: `-1` or `0`) is documented as "inferred scale exponent", not as a confirmed
  field name.

### Remaining requirements and next action
- Write `various/user-B/logger-dump.js`, `various/user-B/report.md`, remove the temporary runner, commit.

## Step 3: The final workspace and report, validation, commit

I wrote `various/user-B/logger-dump.js` (grammar with a doc on every part; tiles for the header fields, channel
table, records in physical units with UTC time, faulty records, decode issues, checksums, extrema, trailer, hex and
grammar docs) and `various/user-B/report.md` (answers with the tile that shows each). I ran the workspace through
the temporary runner: `out.problem` is `null`, no tile has an `error`, and the only decode issue is the known
`records[97].checksum`.

### Evidence and commits
- Runner output quoted in the report/this diary; temporary file removed before commit.
- Commit: `34bb103` — "REWB-001 user-B: describe the undocumented logger-dump format from the workbench" (workspace, report, probes and runner copy; the temporary runner was removed from `web/src/test/` before the commit).

### Noteworthy decisions or failures
- `ui.docs().of(Dump)` is the grammar-docs tile; it shows the doc of every field.
- I keep the raw words in the faulty-records tile so the fault codes are visible (`0x0261`, `0x00ff`, `0x7f82`).

### Remaining requirements and next action
- N/A; the work is committed. The report and `logger-dump.js` are final.
