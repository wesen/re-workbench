// 18 — An agent edits the database
//
// Plans suit questions. An agent working step by step wants to change things
// directly, so edit(binary, {actor, policy}, b => ...) applies each change as
// it is made. A policy (live lambdas) decides per change: written, waiting
// for review (.ninq/review.jsonl), or refused. protect() keeps a person's
// work: here no agent may overwrite a name that wesen gave (11).
// Needs --allow write-db. `ninq serve` offers the same over MCP (ninq_run).
//
// Input
//   $ ninq run 18-agent-edit.js --toy --allow write-db
//   $ ninq layer epson:rastertoescpII --toy

const tool = bin('epson:rastertoescpII')
const policy = {
  protect: c => c.overwrites !== null && c.overwrites.by === 'wesen',
  apply: c => c.confidence >= 0.8,
  review: c => c.confidence >= 0.5,
}

const results = edit(tool, { actor: { id: 'agent-7', kind: 'agent' }, policy }, b => {
  const out = []
  // the agent looks first (plain JavaScript on answers), then decides what to write
  for (const f of b.fns('CESCPRABWPSetting::Set*').select(f => f.name).run()) {
    const key = b.fn(f).calls(code.call('CSettingManager::GetData', v.any, $.key, v.any)).first().key.run()
    out.push(b.fn(f).comment(`Sets ESC/P-R parameter from setting ${key}`, { confidence: 0.9 }))
  }
  out.push(b.fn('CRasterDataManager::FetchSettings()').rename('CRasterDataManager::LoadSettings()', { confidence: 0.95 }))
  out.push(b.fn('CRasterDataManager::AppendPrintSetting()').rename('CRasterDataManager::CopySettings()', { confidence: 0.6 }))
  out.push(b.fn('main').tag('entry', { confidence: 0.2 }))
  return out
})

report(results.map(r => `${r.status}: ${r.change} ${r.name || r.text}`))

/* Output of `ninq run 18-agent-edit.js --toy --allow write-db`
[
  "written: comment Sets ESC/P-R parameter from setting ABWPCircleX",
  "written: comment Sets ESC/P-R parameter from setting ABWPCircleY",
  "written: comment Sets ESC/P-R parameter from setting ABWPGamma",
  "written: comment Sets ESC/P-R parameter from setting ABWPBrightness",
  "written: comment Sets ESC/P-R parameter from setting ABWPContrast",
  "written: comment Sets ESC/P-R parameter from setting ABWPShadowTonality",
  "written: comment Sets ESC/P-R parameter from setting ABWPHighlightTonality",
  "written: comment Sets ESC/P-R parameter from setting ABWPMaxOpticalDensity",
  "written: comment Sets ESC/P-R parameter from setting ABWPHighlightPointShift",
  "written: comment Sets ESC/P-R parameter from setting ObjectDistinction",
  "refused: protected: rename CRasterDataManager::LoadSettings()",
  "waiting for review: rename CRasterDataManager::CopySettings()",
  "refused: tag entry"
]
Evidence:
  report 1: static
*/

/* Output of `ninq layer epson:rastertoescpII --toy`
# ninq annotations  rastertoescpII (x86_64)  sha256=34a23ced757e5aee
      0x12a0  rename        "CRasterDataManager::FetchSettings()"  by=wesen confidence=0.7
      0x1320  tag           "accessor"  by=wesen
      0x1330  comment       "Reads six settings; the first one is CopyMode (13.51)"  by=wesen
      0x1330  rename-value  "(sp - 64) → copyMode"  by=wesen
      0x1383  comment       "First read: crashes when the dictionary is NULL"  by=wesen confidence=0.9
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
