Answers (all read from the page's tiles; where I also checked `window.__rewb.store` the report says so):

**1. `dsp` bench**
- a. Rename preset 12 → "Matinee", on the wire: `02 8e 01 1b 83 05 00 00 01 00 0c 07 4d 61 74 69 6e 65 65 dc 03` (tile "Rename preset 12 to Matinee" → "on the wire"; "read back" = `name of preset 12 = "Matinee"`).
- b. **XOR8 over every body byte before it** (offset 0 up to the checksum; checksum is the last unescaped body byte) — "Which checksum?" tile: `algo xor8, from 0x0, to the checksum, at -1, size 1`.
- c. Control app sent **26 frames**; **168 messages in both directions** (26 app + 142 dsp; 110 DSP ones are the meter stream, which is why the timeline tile says "58 messages between 2" with meters off).

**2. `logo-chunks` bench** — width **48**, height **48**, color type **rgba**, bit depth 8, **1 IDAT** chunk; chunks IHDR (13), IDAT (1149), IEND (0), and **every CRC is right**. Script saved as `logo-chunks.js`.

**3. `state` bench** — before 2/2/2; after drag 1/2/3 (History: `person tasks/move`); after Undo 2/2/2 (History adds `person undo #0`); after Redo 1/2/3 (History adds `person redo #0`). Details and screenshots in the report.

Key findings: a user workspace **does not survive a page reload** (workspaces are worker-memory only; OPFS "later"), and the Workspace dropdown title is the **script's first comment line**, not the name/bench title.

Report: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/various/user-C/report.md`
Folder also has `logo-chunks.js` and `screenshots/`; diary at `diary/16-diary-user-C.md`.

Last commit: `593783c` — "REWB-001 user-C: answers from the DSP, state and logo-chunks benches, with a friction report"
