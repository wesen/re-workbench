# Tasks

## TODO
- [x] Import the ninq/binq workbench snapshot from the zip into imports/ <!-- t:i0qx -->
- [x] Map the existing system (server, bench runner, host door, engine, analysis core, page) <!-- t:559z -->
- [x] Rust to wasm32 feasibility probe (object + iced-x86) <!-- t:gu5b -->
- [x] Write the intern guide (analysis, design, implementation plan) with a second review pass <!-- t:y0dd -->
- [x] Upload the guide to reMarkable <!-- t:yolz -->
- [x] Decide remaining open questions: must-have presets for a first release, UI framework <!-- t:tdtk -->
- [x] P0: Vite skeleton, page as ES modules, worker replaying golden JSON, build-fixtures.sh <!-- t:vwya -->
- [ ] P1: worker server port, QuickJS host, OPFS/VFS, ninq/fmt presets, Rust codecs <!-- t:fngb -->
- [ ] P2: Rust loader (ELF/Mach-O), disassembly, index, asm listings, cfg; arm64 decoder spike <!-- t:r0x7 -->
- [ ] P3: lifters, expressions, flow, llil/mlil/hlil, matches, summarize; emucheck in Rust <!-- t:9ane -->
- [ ] P4: C types, exhaustive prover, layers, compare, projects, documents <!-- t:mu5y -->
- [ ] P5: agent in the browser, proposals, emit/patch downloads, settings <!-- t:bnzw -->
- [ ] P6: SharedArrayBuffer cancellation, byte transfer, multi-tab, packaging and hosting notes <!-- t:hocd -->
- [x] Write tools/golden/record.py to record golden JSON from the Python original <!-- t:e1ex -->
- [x] Decide: frontend only, no backend or Python companion (D12) <!-- t:1oju -->
- [ ] P3: emulator for the debugger presets (D14): spike interpreter vs Unicorn, libc stubs, debug.ts <!-- t:886j -->
- [ ] P1: record dispatch sequences (cursor moves, selections, undo) from the original into golden/ <!-- t:vd3r -->
- [ ] Convert legacy widgets to React components one at a time, then turn Immer auto-freeze back on <!-- t:9n9h -->
- [x] P1a (done): QuickJS runner, host door, App port, in-memory VFS + bundle.pack; 9 fmt presets live and matching the recordings; replay fallback with reasons <!-- t:kc9g -->
- [ ] P1b: OPFS persistence of workspaces and history (opfs.ts) <!-- t:d8s4 -->
- [x] P1b: rewb-wasm crate (hello world, then lzma/xz/bzip2 for fmt_codec) <!-- t:2ulw -->
- [ ] P1b: producers (ui.producer feeds), eval() with workspace.* (ws, wss, POST /state) <!-- t:rd76 -->
- [ ] D11 on the page: the page reduces in-flight actions with store.js natively (reduceAll in web/src/app/store.ts), so a script's reducer runs as plain page JavaScript; decide whether the page should reduce in QuickJS too (found by cosplay-C) <!-- t:roml -->
- [ ] Cosplay round 2: harder tasks whose answer is not in the brief (workspace.* in eval, OPFS, producers, a first P2 op); the brief assigns each cell its diary number <!-- t:c2gj -->
- [ ] D15: design the local runner (protocol, pairing token + Origin check, allow/read/write config, op routing for debug/oracle/print/install, tests); then build it wrapping debug.py/epson.py <!-- t:8a3o -->
