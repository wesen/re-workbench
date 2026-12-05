## The task: answer questions in the page

The app is already running for you at **http://localhost:5314/** (served from your worktree by `pnpm dev`; do not stop it or start another). Use it through your `mcp` tool's `playwright` server (navigate, snapshot, click, type, press keys, take screenshots), as a person at the page would: menus, the script editor, the controls, the tiles. You may look at the page's state through `window.__rewb` to check something, but answer from what the page shows, and say where you used it. Screenshots are written to `.playwright-mcp/` in your worktree; copy the ones your report cites into your folder's `screenshots/`.

1. **The `dsp` bench** (Renaming a preset on an old DSP).
   a. What bytes go on the wire to rename preset 12 to "Matinee"? Get them from the bench, not by hand.
   b. Which checksum do the messages use, and over which bytes?
   c. How many frames did the control app send to the DSP, and how many messages are there in both directions?
2. **A workspace of your own.** Make a new workspace in the page named `logo-chunks`, and write its script in the page's editor: a bench over the file `ui/fixtures/formats/logo.png` with at least a table of the file's PNG chunks (type, length, whether its CRC is right) and a hex tile of the IHDR chunk. From your tiles: the image's width and height, its color type, the number of IDAT chunks, and whether every CRC is right. Save the final script text as `logo-chunks.js` in your folder.
3. **The `state` bench.** Move a card to another column, then undo, then redo. What does the page show after each step, and what does the bench's history say?

Deliverables in your folder: `report.md`, `logo-chunks.js`, `screenshots/`.

## Your files

- Diary: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/diary/17-diary-user-<ID>.md` (create it with docmgr as AGENTS.md says, then rename it to this name).
- Your folder: `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/various/user-<ID>/`.
