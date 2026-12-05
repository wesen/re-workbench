// 16 — What changed between two versions
//
// bin.compare(other) pairs functions (by name, then by content hash, then by
// similarity of instructions, calls and strings) and says what changed.
// compare.fn(name) is a diff of the two pseudo-C listings.
//
// Input
//   $ ninq run 16-compare-versions.js --toy

const before = bin('epson:rastertoescpII@13.50')
const after = bin('epson:rastertoescpII@13.51')
const diff = before.compare(after)

report({
  counts: diff.counts(),
  changed: diff.where(r => r.status !== 'same').select(r => ({ fn: r.fn, similarity: r.similarity, strings: r.delta.strings })),
  lines: diff.fn('CRasterToESCP::InitializeSkipPageSettings()').pick('diff'),
})

/* Output of `ninq run 16-compare-versions.js --toy`
{
  "counts": {
    "same": 28,
    "changed": 1,
    "added": 0,
    "removed": 0
  },
  "changed": [
    {
      "fn": "CRasterToESCP::InitializeSkipPageSettings()",
      "similarity": 0.94,
      "strings": {
        "added": [
          "CopyMode"
        ],
        "removed": []
      }
    }
  ],
  "lines": [
    "@@ -2,2 +2,4 @@",
    " {",
    "+    CRasterDataManager::GetPrintSetting(load64((arg0 + 40)));",
    "+    CCFDictionary::GetValue(result(CRasterDataManager::GetPrintSetting()), \"CopyMode\", copyMode);",
    "     CRasterDataManager::GetPrintSetting(load64((arg0 + 40)));",
    "@@ -12,4 +14,4 @@",
    "     CCFDictionary::GetValue(result(CRasterDataManager::GetPrintSetting()), \"com.apple.print.PrintSettings.PMCopyCollate\", &var_18);",
    "-    *(int32_t *)(arg0 + 48) = (((out(CCFDictionary::GetValue(\"Collate\"), 2) + out(CCFDictionary::GetValue(\"PageNumber\"), 2)) + out(CCFDictionary::GetValue(\"AutoCut\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopies\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopyCollate\"), 2);",
    "-    return ((((out(CCFDictionary::GetValue(\"Collate\"), 2) + out(CCFDictionary::GetValue(\"PageNumber\"), 2)) + out(CCFDictionary::GetValue(\"AutoCut\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopies\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopyCollate\"), 2));",
    "+    *(int32_t *)(arg0 + 48) = ((((out(CCFDictionary::GetValue(\"PageNumber\"), 2) + out(CCFDictionary::GetValue(\"CopyMode\"), 2)) + out(CCFDictionary::GetValue(\"Collate\"), 2)) + out(CCFDictionary::GetValue(\"AutoCut\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopies\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopyCollate\"), 2);",
    "+    return (((((out(CCFDictionary::GetValue(\"PageNumber\"), 2) + out(CCFDictionary::GetValue(\"CopyMode\"), 2)) + out(CCFDictionary::GetValue(\"Collate\"), 2)) + out(CCFDictionary::GetValue(\"AutoCut\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopies\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopyCollate\"), 2));",
    " }"
  ]
}
Evidence:
  report 1: static · assumes B4 · reads rastertoescpII, rastertoescpII
  B4: The annotations this answer used are true: 5 in rastertoescpII-34a23ced757e5aee-x86_64.json, by wesen
*/
