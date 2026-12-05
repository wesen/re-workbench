// 20 — Actions, and gates on them
//
// An action is a node that does something: emit a file, patch, install,
// annotate, run an experiment. Scripts are dry runs by default: actions say
// what they would do. --apply does them, within the abilities and folders
// given (--allow, --allow-write). x.requires(answer) holds an action back
// unless the answer is yes; {atLeast: basis} also asks for a strong enough
// basis. A blocked action says why.
//
// Input
//   $ ninq run 20-actions-and-gates.js --toy
//   $ ninq run 20-actions-and-gates.js --toy --apply --allow-write notes

const tool = bin('epson:rastertoescpII')
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
const reads = skip.calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any)).select(m => m.key)

const copyModeFirst = reads.first() === 'CopyMode'                                     // a plain yes/no
const neverWrites = skip.never(code.call('CFDictionarySetValue'), { through: true })    // a verdict with a basis

report([
  emit.markdown('notes/skip-page.md', { function: skip.info(), reads }).requires(copyModeFirst),
  emit.json('notes/read-only.json', neverWrites).requires(neverWrites, { atLeast: 'static' }),
  emit.json('notes/proved.json', neverWrites).requires(neverWrites, { atLeast: 'proved' }),
  emit.text('notes/impossible.txt', 'unreachable').requires(reads.first() === 'PageNumber'),
])

/* Output of `ninq run 20-actions-and-gates.js --toy`
[
  {
    "action": "emit.markdown",
    "path": "notes/skip-page.md",
    "bytes": 300,
    "sha256": "a17e76226f5144b79b260db70dba3f49219fbd083cfe7e0e4c45884fe6632ae3",
    "status": "would write"
  },
  {
    "action": "emit.json",
    "path": "notes/read-only.json",
    "bytes": 71,
    "sha256": "17287e1bb6cc963e675df4b7e9ca01e656b09c389049790332f460d08a1bd461",
    "status": "would write"
  },
  {
    "action": "emit.json",
    "path": "notes/proved.json",
    "status": "blocked",
    "why": "requires: the basis is static, not at least proved"
  },
  {
    "action": "emit.text",
    "path": "notes/impossible.txt",
    "status": "blocked",
    "why": "requires: the answer is no"
  }
]
Evidence:
  report 1: static · assumes B4, A1–A6, A11–A14 · reads rastertoescpII · may differ next run
  B4: The annotations this answer used are true: 15 in rastertoescpII-34a23ced757e5aee-x86_64.json, by agent-7, wesen
Nothing was changed. Run with --apply to do the 2 actions that would happen (2 blocked).
*/

/* Output of `ninq run 20-actions-and-gates.js --toy --apply --allow-write notes`
[
  {
    "action": "emit.markdown",
    "path": "notes/skip-page.md",
    "bytes": 300,
    "sha256": "a17e76226f5144b79b260db70dba3f49219fbd083cfe7e0e4c45884fe6632ae3",
    "status": "written"
  },
  {
    "action": "emit.json",
    "path": "notes/read-only.json",
    "bytes": 71,
    "sha256": "17287e1bb6cc963e675df4b7e9ca01e656b09c389049790332f460d08a1bd461",
    "status": "written"
  },
  {
    "action": "emit.json",
    "path": "notes/proved.json",
    "status": "blocked",
    "why": "requires: the basis is static, not at least proved"
  },
  {
    "action": "emit.text",
    "path": "notes/impossible.txt",
    "status": "blocked",
    "why": "requires: the answer is no"
  }
]
Evidence:
  report 1: static · assumes B4, A1–A6, A11–A14 · reads rastertoescpII · may differ next run
  B4: The annotations this answer used are true: 15 in rastertoescpII-34a23ced757e5aee-x86_64.json, by agent-7, wesen
*/
