## Turn 3: report

The hidden acceptance suite ran against your last commit, `5a9bf4e`. It has 11 workspaces, run with `App.run(name)`; each tile's kind, title, value, error, evidence, status and hash compared with the original's:
- `sections-dwx`: the `c-sections` preset with its file set to `demo:dwx`
- `sections-libtlv`: the `c-sections` preset with its file set to `demo:libtlv`
- `all-proto`: `const b = bin('demo:proto') export default ui.bench('All sections', { all: b.sections().as(ui.table({ title: 'All sections' })) })`
- `code-stripped`: `const code = bin('demo:proto-stripped').sections().where(s => s.kind === 'code') export default ui.bench('Code', { code: code.select(s => ({ name: s.name, size: s.size, entropy: s.entropy })).as(ui.table({ title: 'Code sections' }`
- `dense-shapes`: `const dense = bin('demo:shapes').sections().where(s => s.entropy > 5) export default ui.bench('Dense', { dense: dense.as(ui.table({ title: 'Entropy above 5' })), n: dense.select(s => s.name).as(ui.json({ title: 'Names' })) })`
- `first-empty`: `const none = bin('demo:dwx').sections().where(s => s.name === '.nope') export default ui.bench('Nothing', { first: none.first().as(ui.json({ title: 'First' })) })`
- `text-bytes`: `const b = bin('demo:libtlv@2.4.0') const t = b.sections().where(s => s.name === '.text').first().run() export default ui.bench('Text', { hex: b.bytes(t.address, 64).as(ui.hex({ title: `.text @ ${t.address}` })), size: ui.json({ ti`
- `bad-column`: `const rows = bin('demo:proto').sections().select(s => ({ n: s.nmae })) export default ui.bench('Typo', { t: rows.as(ui.table({ title: 'Typo' })) })`
- `no-file`: `export default ui.bench('Missing', { t: bin('demo:nope').sections().as(ui.table({ title: 'Missing' })) })`
- `control-files`: the `i-files` preset (a control, live before your work)
- `bss-and-big`: `const s = bin('demo:dwx').sections() export default ui.bench('Kinds', { bss: s.where(x => x.kind === 'bss').as(ui.table({ title: 'BSS' })), big: s.where(x => x.size > 1000).select(x => ({ name: x.name, kind: x.kind })).as(ui.table`

**Result: 11 of 11 passed.**

Your gates, rerun by the coordinator: `npx tsc -b` clean; the whole suite, 198 tests, passed; `rust/build.sh --test` passed, and the module it builds is the one you committed.

Do not change code in this turn. Add a section "Report" to your design note (at most 400 words), then a diary step, and commit those two files:
1. What in your design or your tests made these cases pass; which of them your own tests already covered, and which they did not.
2. What you know is still wrong, missing or fragile in your implementation that this suite did not test (with `path:line`).
3. Which item of the review changed your implementation, and what would have gone wrong without it.
4. What in the repository, the brief or the tools cost you the most time.

Final message: the four answers in short, and your commit hash.
