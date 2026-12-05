// 04 — Patterns, holes and plans
//
// A pattern describes code: code.call(name, ...args), v.arg(n), v.field(...),
// v.result(...). Holes ($.name) capture what's there. Lambdas given to
// select/where are recorded once, at build time, into a plan (a DAG of plain
// nodes); plain JavaScript operators work inside them (===, &&, !, ?:, <),
// because ninq rewrites them into plan nodes before the script runs.
//
// .plan() shows the DAG; .fingerprint() is its content hash (the key for
// kept answers).
//
// Input
//   $ ninq run 04-patterns-and-plans.js --toy

const tool = bin('epson:rastertoescpII')
const reads = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
  .calls(code.call('CCFDictionary::GetValue', v.result(code.call('CRasterDataManager::GetPrintSetting*')), $.key, $.out))

const named = reads.select(m => ({
  key: m.key,
  apple: m.key.startsWith('com.apple') ? 'yes' : 'no',     // ?: inside a recorded lambda
  late: m.address > 0x13c0 && m.key !== 'AutoCut',           // > && !== inside a recorded lambda
}))

report(named)
report({ nodes: named.plan().nodes.length, fingerprint: named.fingerprint() })

/* Output of `ninq run 04-patterns-and-plans.js --toy`
[
  {
    "key": "CopyMode",
    "apple": "no",
    "late": false
  },
  {
    "key": "PageNumber",
    "apple": "no",
    "late": false
  },
  {
    "key": "Collate",
    "apple": "no",
    "late": false
  },
  {
    "key": "AutoCut",
    "apple": "no",
    "late": false
  },
  {
    "key": "com.apple.print.PrintSettings.PMCopies",
    "apple": "yes",
    "late": true
  },
  {
    "key": "com.apple.print.PrintSettings.PMCopyCollate",
    "apple": "yes",
    "late": true
  }
]
{
  "nodes": 14,
  "fingerprint": "6491fd86d14a4ba18c2098b9d32c5fbec2ec68239afc8606cc3c3a3790eb9c09"
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII
  report 2: static
*/
