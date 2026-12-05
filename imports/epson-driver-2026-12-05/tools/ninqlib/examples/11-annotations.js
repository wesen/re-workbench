// 11 — Annotations: names, comments, tags, types
//
// rename / comment / tag / retype on functions, matches and values make
// changes to an annotation layer: a JSON file per binary (by SHA-256) under
// .ninq/layers, with who, why, confidence and basis on each change. Without
// --apply nothing is written; with it (and --allow write-db) the run's changes
// become one undo step. Later scripts see the names: in listings, in patterns,
// in fn() lookups, and the answers list assumption B4 (names from the layer).
//
// Input
//   $ ninq run 11-annotations.js --toy
//   $ ninq run 11-annotations.js --toy --apply --allow write-db
//   $ ninq layer epson:rastertoescpII --toy

const tool = bin('epson:rastertoescpII')
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
const first = skip.calls(code.call('CCFDictionary::GetValue', v.any, $.key, $.out)).first()
const who = { by: 'wesen', why: 'toy driver, read in 01 and 04' }

report([
  skip.comment('Reads six settings; the first one is CopyMode (13.51)', who),
  first.comment('First read: crashes when the dictionary is NULL', { ...who, confidence: 0.9 }),
  first.out.rename('copyMode', who),
  tool.fn('CRasterDataManager::GetPrintSetting()').tag('accessor', who),
  tool.fn('CRasterDataManager::CreatePrintSetting()').rename('CRasterDataManager::FetchSettings()', { ...who, confidence: 0.7 }),
])

/* Output of `ninq run 11-annotations.js --toy`
[
  [
    {
      "change": "comment",
      "binary": "rastertoescpII",
      "at": "0x1330",
      "text": "Reads six settings; the first one is CopyMode (13.51)",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "status": "proposed"
    }
  ],
  [
    {
      "change": "comment",
      "binary": "rastertoescpII",
      "at": "0x1383",
      "text": "First read: crashes when the dictionary is NULL",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "confidence": 0.9,
      "status": "proposed"
    }
  ],
  [
    {
      "change": "rename-value",
      "binary": "rastertoescpII",
      "at": "0x1330",
      "name": "copyMode",
      "expr": "(sp - 64)",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "status": "proposed"
    }
  ],
  [
    {
      "change": "tag",
      "binary": "rastertoescpII",
      "at": "0x1320",
      "name": "accessor",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "status": "proposed"
    }
  ],
  [
    {
      "change": "rename",
      "binary": "rastertoescpII",
      "at": "0x12a0",
      "name": "CRasterDataManager::FetchSettings()",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "confidence": 0.7,
      "status": "proposed"
    }
  ]
]
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII · may differ next run
Nothing was changed. Run with --apply to do the 5 actions that would happen.
*/

/* Output of `ninq run 11-annotations.js --toy --apply --allow write-db`
[
  [
    {
      "change": "comment",
      "binary": "rastertoescpII",
      "at": "0x1330",
      "text": "Reads six settings; the first one is CopyMode (13.51)",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "status": "written",
      "step": "<time>-1"
    }
  ],
  [
    {
      "change": "comment",
      "binary": "rastertoescpII",
      "at": "0x1383",
      "text": "First read: crashes when the dictionary is NULL",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "confidence": 0.9,
      "status": "written",
      "step": "<time>-1"
    }
  ],
  [
    {
      "change": "rename-value",
      "binary": "rastertoescpII",
      "at": "0x1330",
      "name": "copyMode",
      "expr": "(sp - 64)",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "status": "written",
      "step": "<time>-1"
    }
  ],
  [
    {
      "change": "tag",
      "binary": "rastertoescpII",
      "at": "0x1320",
      "name": "accessor",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "status": "written",
      "step": "<time>-1"
    }
  ],
  [
    {
      "change": "rename",
      "binary": "rastertoescpII",
      "at": "0x12a0",
      "name": "CRasterDataManager::FetchSettings()",
      "by": "wesen",
      "why": "toy driver, read in 01 and 04",
      "confidence": 0.7,
      "status": "written",
      "step": "<time>-1"
    }
  ]
]
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII · may differ next run
*/

/* Output of `ninq layer epson:rastertoescpII --toy`
# ninq annotations  rastertoescpII (x86_64)  sha256=34a23ced757e5aee
      0x12a0  rename        "CRasterDataManager::FetchSettings()"  by=wesen confidence=0.7
      0x1320  tag           "accessor"  by=wesen
      0x1330  comment       "Reads six settings; the first one is CopyMode (13.51)"  by=wesen
      0x1330  rename-value  "(sp - 64) → copyMode"  by=wesen
      0x1383  comment       "First read: crashes when the dictionary is NULL"  by=wesen confidence=0.9
*/
