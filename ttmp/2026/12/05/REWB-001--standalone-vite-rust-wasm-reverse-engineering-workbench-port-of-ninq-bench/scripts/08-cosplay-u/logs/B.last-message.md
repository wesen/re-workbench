Done. The workspace runs in the worker with `out.problem: null` and no tile errors; the temporary runner was removed from `web/src/test/` before committing.

## Answers in short

- **Layout**: 32-byte little-endian header (`WXL7`, version 3, header size 32, station, start, interval, 4 channels, flags, record count, trailer offset, reserved, u16 checksum); then four 8-byte channel descriptors at `0x20` (`id, kind, exponent, reserved, nameAt, unitAt`); then 144 back-to-back 10-byte records at `0x40` (four u16 **big-endian** samples, status byte, sum8 byte); then an 83-byte trailer at `0x5e0` (names, units, `WEND`, repeated record count). File size 1587.
- **Station / start / interval / records**: station `40417`, start `2026-06-21T00:00:00Z`, interval `600 s`, `144` records (last at `23:50:00Z`).
- **Channels**: Air temperature · degC · raw × 0.1; Relative humidity · % · raw × 1; Pressure (QFE) · hPa · 1000 + raw × 0.1; Wind speed · m/s · raw × 0.001. (The file stores names/units but no scale factor; scales inferred from ranges — the report states the alternative reading.)
- **Checksums**: header = CRC-16/CCITT-FALSE over bytes `0x00..0x1d`, stored u16 LE at `0x1e` (`0x43ba`, matches); records = `sum8` of the first 8 bytes, stored in byte 9.
- **Marked faulty**: records **40, 41, 42** — no per-record flag; the samples carry fault codes: temperature words `0x0261/0x0263/0x0267` (high byte `0x02`), humidity `0x00ff`, pressure `0x7f82/0x7f83` (high byte `0x7f`), wind still valid. Their sum8 checksums still match.
- **Checksum failure**: record **97** — stored `0xed`, computed `0xe9`, differing by `0x04` (one bit); all samples look plausible, so most likely the stored checksum byte (or a one-bit data flip).
- **Air temperature**: highest **21.7 °C** at record 92 = `2026-06-21T15:20:00Z`; lowest **6.2 °C** at record 18 = `2026-06-21T03:00:00Z`.

## Delivery

- Report: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/various/user-B/report.md`
- Workspace: `.../various/user-B/logger-dump.js`
- Diary: `.../diary/15-diary-user-B.md`
- Probes + runner copy: `.../scripts/06..11-user-B-*`

Last commit: `c2e2035` (deliverable commit was `34bb103`).
