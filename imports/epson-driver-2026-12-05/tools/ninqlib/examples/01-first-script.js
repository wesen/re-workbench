// 01 — First script
//
// A ninq script describes a question; nothing is worked out until report().
// Every answer says how sure it is (basis) and what it assumed. These
// examples run on the toy driver (--toy): small Linux programs built from
// tests/fixtures/ninq/toy with the Epson driver's class and function names,
// so `epson:rastertoescpII` means the toy filter. On a Mac with the driver
// installed, drop --toy and the same names mean Epson's files.
//
// Input
//   $ ninq run 01-first-script.js --toy

const tool = bin('epson:rastertoescpII')
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')

report({
  info: skip.info(),
  strings: skip.strings(),
  calls: skip.callees().select(f => f.name).unique(),
  hlil: skip.il('hlil').limit(4).select(r => r.text),
})

/* Output of `ninq run 01-first-script.js --toy`
{
  "info": {
    "name": "CRasterToESCP::InitializeSkipPageSettings()",
    "address": "0x1330",
    "size": 256,
    "blocks": 1,
    "complete": true
  },
  "strings": [
    "CopyMode",
    "PageNumber",
    "Collate",
    "AutoCut",
    "com.apple.print.PrintSettings.PMCopies",
    "com.apple.print.PrintSettings.PMCopyCollate"
  ],
  "calls": [
    "CRasterDataManager::GetPrintSetting()",
    "CCFDictionary::GetValue(void const*, long long*)"
  ],
  "hlil": [
    "CRasterToESCP::InitializeSkipPageSettings()",
    "{",
    "    CRasterDataManager::GetPrintSetting(load64((arg0 + 40)));",
    "    CCFDictionary::GetValue(result(CRasterDataManager::GetPrintSetting()), \"CopyMode\", &var_40);"
  ]
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII
*/
