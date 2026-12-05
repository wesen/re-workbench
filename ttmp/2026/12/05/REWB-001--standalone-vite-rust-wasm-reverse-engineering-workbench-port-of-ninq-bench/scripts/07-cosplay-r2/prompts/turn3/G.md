## Turn 3: report

The hidden acceptance suite ran against your last commit, `e655f38`. It has 30 `eval()` snippets (answer, then script, state and history left behind) and 6 `App.mutate` bodies, compared with the original's:
- on `firmware`: `return 6 * 7`
- on `state`: `log('x'); return [1, 2]`
- on `firmware`: `return workspace.name()`
- on `firmware`: `return workspace.script().split('\n')[0]`
- on `firmware`: `return Object.keys(workspace.state()).sort()`
- on `firmware`: `return workspace.layout()`
- on `firmware`: `const r = workspace.setParam('address', 4256) ⏎ return { r, params: workspace.state().params }`
- on `firmware`: `workspace.setParam('address', 4256) ⏎ const u = workspace.undo() ⏎ return { u, params: workspace.state().params ?? null }`
- on `firmware`: `workspace.dispatch({ type: 'params/set', name: 'address', value: 4300 }, { why: 'try a later address' }) ⏎ return workspace.history(3)`
- on `firmware`: `return workspace.redo()`
- on `scan`: `return workspace.tiles()`
- on `firmware`: `return workspace.tile('bytes')`
- on `firmware`: `return workspace.tile('nope')`
- on `files`: `return workspace.run()`
- on `firmware`: `return workspace.docs()`
- on `state`: `const before = workspace.script().split('\n')[0] ⏎ workspace.edit(before, before + ' (edited)') ⏎ return workspace.script().split('\n')[0]`
- on `state`: `return workspace.edit('zzz-not-in-the-script', 'x')`
- on `firmware`: `workspace.addTile('extra', "ui.json({ title: 'Extra' }).of({ a: 1 })") ⏎ return workspace.tiles().tiles.extra ?? null`
- on `firmware`: `workspace.removeTile('bytes') ⏎ return Object.keys(workspace.tiles().tiles)`
- on `firmware`: `workspace.write("import { ui } from 'ninq/ui'\nexport default ui.bench('Written', { a: ui.json({ title: 'A' }).of(1) })\n") ⏎ return workspace.run()`
- on `firmware`: `return workspace.write('this is not javascript (')`
- on `firmware`: `workspace.select('bytes', { start: 4, end: 8 }) ⏎ return workspace.state().selection`
- on `firmware`: `workspace.close('bytes') ⏎ return workspace.layout()`
- on `firmware`: `workspace.setParam('address', 4300) ⏎ workspace.setParam('address', 4400) ⏎ workspace.restore(1) ⏎ return workspace.history(5)`
- on `firmware`: `return workspace.blame()`
- on `firmware`: `return workspaces.list().map(w => w.name)`
- on `firmware`: `return workspaces.presets().length`
- on `firmware`: `const r = workspaces.create('fresh', { preset: 'a-first-bench' }) ⏎ return { r, names: workspaces.list().map(w => w.name).filter(n => n.startsWith('fr')) }`
- on `firmware`: `return workspaces.open('nope')`
- on `firmware`: `return workspaces.open('scan')`

`App.mutate(name, body, 'person')`:
- on `firmware`: `{"op": "setParam", "name": "address", "value": 4256}`
- on `firmware`: `{"op": "select", "id": "bytes", "value": {"start": 1, "end": 2}}`
- on `state`: `{"op": "edit", "old": "zzz-not-there", "new": "x"}` (expects an error)
- on `firmware`: `{"op": "addTile", "id": "note", "expr": "ui.note('hello')"}`
- on `firmware`: `{"op": "title"}` (expects an error)
- on `firmware`: `{"op": "frobnicate"}` (expects an error)

**Result: 36 of 36 passed.**

Your gates, rerun by the coordinator: `npx tsc -b` clean; the whole suite, 236 tests, passed.

Do not change code in this turn. Add a section "Report" to your design note (at most 400 words), then a diary step, and commit those two files:
1. What in your design or your tests made these cases pass; which of them your own tests already covered, and which they did not.
2. What you know is still wrong, missing or fragile in your implementation that this suite did not test (with `path:line`).
3. Which item of the review changed your implementation, and what would have gone wrong without it.
4. What in the repository, the brief or the tools cost you the most time.

Final message: the four answers in short, and your commit hash.
