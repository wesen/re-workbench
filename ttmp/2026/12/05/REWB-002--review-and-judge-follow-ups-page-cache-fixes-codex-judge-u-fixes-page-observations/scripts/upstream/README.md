# Patches for the original (ninq, `imports/epson-driver-2026-12-05/`)

Changes the port made to the imported original, written as patches against the original's own tree, so they can
be applied upstream (`git apply` from the original's root). Each one is also committed in this repository's
`imports/` in a commit that says why (AGENTS.md: `imports/` is read-only except in such a commit).

| Patch | What | Why |
|---|---|---|
| `0001-explore-checksum-near-misses-and-agent-md-decode-handle.patch` | `explore.checksum` reports near misses when nothing holds in every sample (`samples`, `of`, `misses`); its comment says a negative `at` names the checksum's last byte; `explore.align` asks for full matches only (`near: false`). `ui/agent.md`: a section on the handle `decode` returns, on settling the byte order first, and on `explore.checksum`. | The blind judge of the REWB-001 user track (judge fixes 2 and 4): an agent got `[]` from 144 records with one damaged and dropped records by hand; another read little-endian records as big-endian. |

Validation: the port's tests (the `dsp` recording's `checksum` and `align` tiles unchanged; `web/src/test/checksum-near.test.ts`),
and the original's `tests/test_ninq_fmt.py` (38 passed, the same 9 failing with and without the patch: fixtures the
test's temporary state does not have, and PyYAML).
