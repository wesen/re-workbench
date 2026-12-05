// Patch the crash away only if the evidence says it's the CopyMode read, then check the copy.
const { epson } = require('./lib/epson')
const tool = bin('epson:rastertoescpII').use(epson)
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
const crash = evidence.ips('crash.ips').bind(tool)

const isCopyMode = crash.frame(2).match(code.call('CCFDictionary::GetValue', v.any, $.key, v.any)).key === 'CopyMode'
const canBeNull = crash.frame(1).arg(0).canBe(0)

report(patch(tool)
  .at(skip).ret(0)
  .verify(p => p.fn('CRasterToESCP::InitializeSkipPageSettings()').never(code.call('CFDictionaryGetValue'), { through: true }))
  .requires(isCopyMode)
  .requires(canBeNull, { atLeast: 'static' })
  .write('build/rastertoescpII.no-skip-pages'))
