# cosplay-F: sections, bytes and rows in the worker

Probes and recordings for the cell that makes section benches compute in the worker instead of
being replayed. Design: `../../design-doc/09-cosplay-F-design.md`; diary:
`../../diary/09-diary-cosplay-F.md`.

All of these run the *Python original* in-process on a copy of the state folder (never the shared
one). `04-record-sections.py` is what `web/src/test/engine-sections.test.ts` and
`rust/rewb-wasm/src/elf.rs` compare with: re-run it to change the recordings, and commit the
result with the change that made it differ. Run them with the shared venv and the absolute path to the worktree:

```sh
cp -a /home/manuel/code/wesen/2026-12-05--re-workbench-shared/ninq-state build/ninq-state
chmod -R u+w build/ninq-state
export PY=/home/manuel/code/wesen/2026-12-05--re-workbench-shared/venv/bin/python
export PATH=/home/manuel/code/wesen/2026-12-05--re-workbench-shared/ccshim:$PATH
$PY -I 01-probe-sections.py "$PWD" build/ninq-state
```

| file | what it answers |
|---|---|
| `01-probe-sections.py` | the section list and segments LIEF gives the original, per demo binary, and whether each section sits in a segment (so `Binary.read` cannot fail) |
| `02-probe-lief-sections.py` | LIEF's `(name, address, size)` per demo name as JSON, to compare with the Rust `object` crate (done in a throwaway crate during the design turn) |
| `03-probe-run-sections.py` | a sections bench on `demo:dwx` through `server.App`: each tile's kind, status, hash, evidence and value |
| `04-record-sections.py` | records the conformance answers into `golden/engine-sections.json` |
| `05-probe-bytes-errors.py` | which addresses `bin.bytes` refuses, and with what message (the review's `0x1` claim) |
