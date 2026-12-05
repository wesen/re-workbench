// 23 — Watch for a new version, and act on what changed
//
// `ninq watch` runs a script, notes every file its answers read (with
// SHA-256), and runs it again when one changes (--once: run once and stop).
// report(x, {name, keep: true}) keeps an answer; previous(name) is the kept
// answer from the run before. So a script can decide what a change means.
// Here the first run reads 13.50 (a swap), the second 13.51.
//
// Input
//   $ ninq watch 23-watch.js --toy --once --swap rastertoescpII=epson:rastertoescpII@13.50
//   $ ninq watch 23-watch.js --toy --once --apply --allow-write notes

const tool = bin('epson:rastertoescpII')
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
const reads = skip.calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any)).select(m => m.key)

const now = report({ sha256: tool.sha256(), reads, first: reads.first() }, { name: 'answers', keep: true })
const before = previous('answers')

if (before && before.sha256 !== now.sha256) {
  const changed = Object.keys(now).filter(k => k !== 'sha256' && JSON.stringify(now[k]) !== JSON.stringify(before[k]))
  report(emit.markdown(`notes/driver-update-${now.sha256.slice(0, 8)}.md`, { title: 'rastertoescpII changed', changed, before, now }))
}

/* Output of `ninq watch 23-watch.js --toy --once --swap rastertoescpII=epson:rastertoescpII@13.50`
{
  "sha256": "38e26b3df1caab8b7b9490d9df8d3afd088477bc9b3e0334fd634f99b8a60c4a",
  "reads": [
    "PageNumber",
    "Collate",
    "AutoCut",
    "com.apple.print.PrintSettings.PMCopies",
    "com.apple.print.PrintSettings.PMCopyCollate"
  ],
  "first": "PageNumber"
}
run 1  HH:MM:SS
Evidence:
  report 1 (answers): static · assumes A1–A6, A11–A14 · reads rastertoescpII
watching 1 file: rastertoescpII (38e26b3d)
*/

/* Output of `ninq watch 23-watch.js --toy --once --apply --allow-write notes`
{
  "sha256": "34a23ced757e5aee18175d0e61d84a6e05acf8ac941eaab05faa049a5316b77d",
  "reads": [
    "CopyMode",
    "PageNumber",
    "Collate",
    "AutoCut",
    "com.apple.print.PrintSettings.PMCopies",
    "com.apple.print.PrintSettings.PMCopyCollate"
  ],
  "first": "CopyMode"
}
{
  "action": "emit.markdown",
  "path": "notes/driver-update-34a23ced.md",
  "bytes": 653,
  "sha256": "b7a0677c9d5f4f5efe432632bfd32b08659f7311124d4a6df18b470d85cf04f2",
  "status": "written"
}
run 1  HH:MM:SS
Evidence:
  report 1 (answers): static · assumes B4, A1–A6, A11–A14 · reads rastertoescpII
  report 2: static · may differ next run
  B4: The annotations this answer used are true: 15 in rastertoescpII-34a23ced757e5aee-x86_64.json, by agent-7, wesen
watching 1 file: rastertoescpII (34a23ced)
*/
