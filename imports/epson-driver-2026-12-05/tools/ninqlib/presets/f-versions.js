// Two versions of a rule
// When does the toy convert manager force CopyMode to 3? summarize() explores UpdateCopyMode() with the two settings
// it reads as symbolic inputs, for 13.50 and 13.51; the heat map shows the output for every input. Needs --toy.
import { ui } from 'ninq/ui'

const force = ver => bin(`epson:EPConvertManager@${ver}`).fn('CERCMRasterToESCPFilterConvertManagerSystem::UpdateCopyMode()')
const rule = ver => force(ver).summarize(f => f.call('CCFMutableDictionary::SetValue').arg(2), {
  inputs: {
    collate: v.result(code.call('CFDictionaryGetValue', v.any, v.text('com.apple.print.PrintSettings.PMCopyCollate'))),
    hardware: v.result(code.call('CFDictionaryGetValue', v.any, v.text('HardwareOption'))),
  },
})
const grid = ver => rule(ver).over({ collate: [0, 1], hardware: [0, 1, 2] })
  .select(r => ({ input: `${ver} · collate=${r.collate}`, hardware: `hardware=${r.hardware}`, copyMode: r.output === 'not reached' ? null : r.output }))
const filters = bin('epson:rastertoescpII@13.50').compare(bin('epson:rastertoescpII@13.51'))

export default ui.bench('13.50 vs 13.51: the CopyMode rule', {
  heat: grid('13.50').concat(grid('13.51')).as(ui.heat({ title: 'CopyMode forced to (empty: unchanged)', rows: 'input', cols: 'hardware', value: 'copyMode' })),
  paths: rule('13.51').over({ collate: [0, 1], hardware: [0, 1, 2] }).as(ui.table({ title: 'Every input → output (13.51)' })),
  code: force('13.51').il('hlil').as(ui.listing({ title: 'UpdateCopyMode() in 13.51' })),
  filter: filters.where(r => r.status !== 'same').select(r => ({ fn: r.fn, similarity: r.similarity, strings: r.delta.strings })).as(ui.table({ title: 'And in the filter' })),
  filterDiff: filters.fn('CRasterToESCP::InitializeSkipPageSettings()').as(ui.diff({ title: 'InitializeSkipPageSettings(): 13.50 ↔ 13.51' })),
}).state({
  layout: {
    split: 'row', sizes: [46, 54],
    children: [
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['heat', 'paths'], active: 'heat' }, { tabs: ['filter'], active: 'filter' }] },
      { tabs: ['code', 'filterDiff'], active: 'code' },
    ],
  },
})
