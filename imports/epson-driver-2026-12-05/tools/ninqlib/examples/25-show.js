// 25 — Show things to a person
//
// show.highlight / note / table are annotations for people: colors, notes
// and tables kept in the layer next to names and comments, for a UI (or the
// Binary Ninja database, `ninq layer --binja`) to display.
//
// Input
//   $ ninq run 25-show.js --toy --apply --allow write-db
//   $ ninq layer epson:rastertoescpII --toy

const tool = bin('epson:rastertoescpII')
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
const reads = skip.calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any))

report([
  show.highlight(reads.first(), { color: 'red' }),
  show.highlight(reads.where(m => m.key !== 'CopyMode'), { color: 'orange' }),
  show.note(reads.first(), 'The crash report returns here (frame 2, 0x1388)'),
  show.table(skip, 'Settings read here', reads.select(m => ({ key: m.key, at: m.address }))),
])

/* Output of `ninq run 25-show.js --toy --apply --allow write-db`
[
  [
    {
      "change": "highlight",
      "binary": "rastertoescpII",
      "at": "0x1383",
      "color": "red",
      "by": "wesen",
      "status": "written",
      "step": "<time>-12"
    }
  ],
  [
    {
      "change": "highlight",
      "binary": "rastertoescpII",
      "at": "0x139f",
      "color": "orange",
      "by": "wesen",
      "status": "written",
      "step": "<time>-12"
    },
    {
      "change": "highlight",
      "binary": "rastertoescpII",
      "at": "0x13bb",
      "color": "orange",
      "by": "wesen",
      "status": "written",
      "step": "<time>-12"
    },
    {
      "change": "highlight",
      "binary": "rastertoescpII",
      "at": "0x13d7",
      "color": "orange",
      "by": "wesen",
      "status": "written",
      "step": "<time>-12"
    },
    {
      "change": "highlight",
      "binary": "rastertoescpII",
      "at": "0x13f3",
      "color": "orange",
      "by": "wesen",
      "status": "written",
      "step": "<time>-12"
    },
    {
      "change": "highlight",
      "binary": "rastertoescpII",
      "at": "0x140f",
      "color": "orange",
      "by": "wesen",
      "status": "written",
      "step": "<time>-12"
    }
  ],
  [
    {
      "change": "note",
      "binary": "rastertoescpII",
      "at": "0x1383",
      "text": "The crash report returns here (frame 2, 0x1388)",
      "by": "wesen",
      "status": "written",
      "step": "<time>-12"
    }
  ],
… (13 more lines)
Evidence:
  report 1: static · assumes B4, A1–A6, A11–A14 · reads rastertoescpII · may differ next run
  B4: The annotations this answer used are true: 15 in rastertoescpII-34a23ced757e5aee-x86_64.json, by agent-7, wesen
*/

/* Output of `ninq layer epson:rastertoescpII --toy`
# ninq annotations  rastertoescpII (x86_64)  sha256=34a23ced757e5aee
      0x12a0  rename        "CRasterDataManager::FetchSettings()"  by=wesen confidence=0.7
      0x1320  tag           "accessor"  by=wesen
      0x1330  comment       "Reads six settings; the first one is CopyMode (13.51)"  by=wesen
      0x1330  rename-value  "(sp - 64) → copyMode"  by=wesen
      0x1330  table         "Settings read here"  by=wesen
      0x1383  comment       "First read: crashes when the dictionary is NULL"  by=wesen confidence=0.9
      0x1383  highlight     "red"  by=wesen
      0x1383  note          "The crash report returns here (frame 2, 0x1388)"  by=wesen
      0x139f  highlight     "orange"  by=wesen
      0x13bb  highlight     "orange"  by=wesen
      0x13d7  highlight     "orange"  by=wesen
      0x13f3  highlight     "orange"  by=wesen
      0x140f  highlight     "orange"  by=wesen
      0x14e0  comment       "Sets ESC/P-R parameter from setting ABWPCircleX"  by=agent-7 confidence=0.9
      0x1530  comment       "Sets ESC/P-R parameter from setting ABWPCircleY"  by=agent-7 confidence=0.9
      0x1580  comment       "Sets ESC/P-R parameter from setting ABWPGamma"  by=agent-7 confidence=0.9
      0x15d0  comment       "Sets ESC/P-R parameter from setting ABWPBrightness"  by=agent-7 confidence=0.9
      0x1620  comment       "Sets ESC/P-R parameter from setting ABWPContrast"  by=agent-7 confidence=0.9
      0x1670  comment       "Sets ESC/P-R parameter from setting ABWPShadowTonality"  by=agent-7 confidence=0.9
      0x16c0  comment       "Sets ESC/P-R parameter from setting ABWPHighlightTonality"  by=agent-7 confidence=0.9
      0x1710  comment       "Sets ESC/P-R parameter from setting ABWPMaxOpticalDensity"  by=agent-7 confidence=0.9
      0x1760  comment       "Sets ESC/P-R parameter from setting ABWPHighlightPointShift"  by=agent-7 confidence=0.9
      0x17b0  comment       "Sets ESC/P-R parameter from setting ObjectDistinction"  by=agent-7 confidence=0.9
*/
