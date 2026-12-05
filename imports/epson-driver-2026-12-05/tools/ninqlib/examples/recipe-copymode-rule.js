// When does the convert manager force CopyMode to 3? Same question, both versions.
const rule = ver => bin(`epson:EPConvertManager@${ver}`)
  .fn('CERCMRasterToESCPFilterConvertManagerSystem::UpdateCopyMode()')
  .summarize(f => f.call('CCFMutableDictionary::SetValue').arg(2), {
    inputs: {
      collate: v.result(code.call('CFDictionaryGetValue', v.any, v.text('com.apple.print.PrintSettings.PMCopyCollate'))),
      hardware: v.result(code.call('CFDictionaryGetValue', v.any, v.text('HardwareOption'))),
    },
  })
  .over({ collate: [0, 1], hardware: [0, 1, 2] })
  .select(live(r => `collate=${r.collate} hardware=${r.hardware} -> ${r.output === 'not reached' ? '(unchanged)' : 'CopyMode ' + r.output}`))

report({ '13.50': rule('13.50'), '13.51': rule('13.51') })
