# Imported sources

## epson-driver-2026-12-05/

A curated, read-only snapshot of the reverse-engineering workbench (`ninq` + `binq`)
taken from `~/Downloads/epson-driver-workspace-2026-12-05.zip` on 2026-12-05.

- Origin repository: `2026-12-01--epson-driver`, HEAD `75ad554` ("ninq: show each
  report's evidence after a run") **plus uncommitted working-tree changes** that were
  present in the zip (e.g. `tools/ninqlib/ui/*`, `tools/ninqlib/js/fmt*.js`).
- Kept: `tools/ninq.py`, `tools/binq.py`, `tools/ninqlib/**`, `tools/binqlib/**`,
  `tools/escprctl.py` (independent ESC/P-R checker used by `tests/test_ninq_fmt.py`),
  `tests/test_ninq*.py`, `tests/test_binq*.py`, `tests/conftest.py`,
  `tests/fixtures/{ninq,binq}`, `pyproject.toml`, `uv.lock`, and
  `scratch/story/` (UI screenshots + `steps.json` captions of the bench in use).
- Left out: the Epson printer tooling, upstream submodules, the Epson ticket
  workspace, research transcripts, the `.git` directory and the other scratch folders.

The snapshot is reference material for ticket REWB-001 (standalone Vite + Rust/WASM
port). Do not edit it in place; new code lives outside `imports/`.
