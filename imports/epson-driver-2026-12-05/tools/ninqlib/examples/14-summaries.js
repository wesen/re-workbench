// 14 — What a function does, for every input
//
// binq's summarize() explores a function with symbolic inputs and lists its
// paths: conditions and outputs. Here: when does the convert manager force
// CopyMode to 3, in each version? Inputs are the two settings it reads.
//
// Input
//   $ ninq run 14-summaries.js --toy

const { entry } = require('./lib/epson')
const force = ver => bin(`epson:EPConvertManager@${ver}`).fn('CERCMRasterToESCPFilterConvertManagerSystem::UpdateCopyMode()')

const rule = ver => force(ver).summarize(f => f.call('CCFMutableDictionary::SetValue').arg(2), {
  inputs: {
    collate: v.result(code.call('CFDictionaryGetValue', v.any, v.text('com.apple.print.PrintSettings.PMCopyCollate'))),
    hardware: v.result(code.call('CFDictionaryGetValue', v.any, v.text('HardwareOption'))),
  },
})

// one line per row, written by a live lambda (plain JavaScript at run time)
const line = live(r => `collate=${r.collate} hardware=${r.hardware} -> ${r.output === 'not reached' ? 'unchanged' : 'CopyMode ' + r.output}`)

report({
  '13.50': rule('13.50').over({ collate: [0, 1], hardware: [0, 1, 2] }).select(line),
  '13.51': rule('13.51').over({ collate: [0, 1], hardware: [0, 1, 2] }).select(line),
})

/* Output of `ninq run 14-summaries.js --toy`
{
  "13.50": [
    "collate=0 hardware=0 -> unchanged",
    "collate=0 hardware=1 -> unchanged",
    "collate=0 hardware=2 -> CopyMode 3",
    "collate=1 hardware=0 -> unchanged",
    "collate=1 hardware=1 -> unchanged",
    "collate=1 hardware=2 -> unchanged"
  ],
  "13.51": [
    "collate=0 hardware=0 -> unchanged",
    "collate=0 hardware=1 -> CopyMode 3",
    "collate=0 hardware=2 -> CopyMode 3",
    "collate=1 hardware=0 -> unchanged",
    "collate=1 hardware=1 -> unchanged",
    "collate=1 hardware=2 -> unchanged"
  ]
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads libEPConvertManager.so, libEPConvertManager.so
*/
