// 06 — Three kinds of lambda
//
//   recorded   m => m.key.startsWith('com.')     run once, at build time, with
//              a stand-in; becomes part of the plan (can be kept, compared,
//              shown with ninq plan)
//   live       live(m => ...)                     real JavaScript, run by the
//              engine on each item at run time; not kept between runs
//   immediate  .run() then plain JavaScript       the answer now, as data
//
// Input
//   $ ninq run 06-lambda-kinds.js --toy

const tool = bin('epson:rastertoescpII')
const reads = tool.fn('CRasterToESCP::InitializeSkipPageSettings()').calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any))

const recorded = reads.where(m => m.key.startsWith('com.apple')).select(m => m.key)
const viaLive = reads.select(live(m => m.key.split('.').pop().toUpperCase()))
const now = reads.select(m => m.key).run()                    // a plain array
const shortest = now.reduce((a, b) => a.length <= b.length ? a : b)

report({ recorded, live: viaLive, immediate: { count: now.length, shortest } })

/* Output of `ninq run 06-lambda-kinds.js --toy`
{
  "recorded": [
    "com.apple.print.PrintSettings.PMCopies",
    "com.apple.print.PrintSettings.PMCopyCollate"
  ],
  "live": [
    "COPYMODE",
    "PAGENUMBER",
    "COLLATE",
    "AUTOCUT",
    "PMCOPIES",
    "PMCOPYCOLLATE"
  ],
  "immediate": {
    "count": 6,
    "shortest": "Collate"
  }
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII
*/
