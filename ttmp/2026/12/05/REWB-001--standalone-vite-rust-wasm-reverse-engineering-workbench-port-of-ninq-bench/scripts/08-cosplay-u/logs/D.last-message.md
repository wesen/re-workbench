Done. Everything is committed and the tree is clean.

## Answers (short)

**1. `dsp` bench** (`#dsp`, live in the browser — `15 tiles · 165 ms`, no Replay banner)
- **a.** With `name` = `Matinee` and the `preset` slider at `12`, the tile **`rename`**, row `on the wire`:
  `02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03`; row `read back`: `name of preset 12 = "Matinee"`.
- **b.** Tile **`checksum`** has one row: `xor8`, from `0x0`, to `the checksum`, at `-1`, size `1`, 26 samples — an
  8-bit XOR of every body byte before the last, which is the checksum itself (the `align` tile says the same:
  `u8.check(xor8())`).
- **c.** Tile **`kinds`**: the app sent **26 frames** (88×5, 89×4, 8a×4, 8b×1, 8e×2, 8f×10); DSP 122; 148 frames both
  ways. Tile **`decoded`**: **168 messages** both ways (26 app + 142 dsp, of which 20 are ACK runs) — `talk` confirms
  `168 messages between 2` with `meters` on (58 with it off).

**2. `logo-chunks`** (made in the page: `New` → name → `Blank`, script written in the `Script` editor, `Ctrl+S`;
`4 tiles · 273 ms · saved and ran`): width **48**, height **48**, color type **`rgba`** (6, bit depth 8), **1 IDAT**
chunk (1149 bytes), and **every chunk CRC is right** (IHDR/IDAT/IEND, crc = recomputed CRC-32; badge `yes / tested`).
Script: `logo-chunks.js`.

**3. `state` bench**: before `todo 2 / doing 2 / done 2`; after the drag `todo 1 / doing 3 / done 2` and history
`person · tasks/move · ↺` (status line: `drawn here: tasks`, no re-run); after undo `2/2/2` and history
`undo #0` + `tasks/move`; after redo `1/3/2` and history `redo #0`, `undo #0`, `tasks/move`.

## Report

`ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/various/user-D/report.md`
(answers with the tile each came from, 11-item friction log, 4 bugs: **B1** the `Script` drawer does not follow the
bench's `.state({…})` though its hint and the Store popover say it does — app bug; **B2** producers stick at
`starting · 0 items` silently — not computed yet; **B3** the read error still says `Use --allow-read …` — doc/UX gap;
**B4** nothing survives a reload, not even a workspace you made — not computed yet).

Diary: `…/diary/17-diary-user-D.md`. Screenshots: `…/various/user-D/screenshots/` (9 files).

**Last commit: `7234528`**.
