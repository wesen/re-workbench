// Several files as one program
// project('epson:driver') opens the toy filter and its convert manager together. The filter gets a function by name
// with dlsym and calls it through a member; ninq records that as a link, so the call graph crosses files. Needs --toy.
import { ui } from 'ninq/ui'

const driver = project('epson:driver')
const to = param.choice('to', ['CERCMGetFilterParameter::OnOperation*', 'SendMessageToConvertManager', 'CFDictionaryGetValue'], { value: 'CERCMGetFilterParameter::OnOperation*' })
const paths = driver.callgraph().from('CRasterToESCP::PrintOut()').to(to.value).paths({ max: 4 })

export default ui.bench('One program, two files', {
  binaries: driver.binaries().as(ui.table({ title: 'Files' })),
  links: driver.links().as(ui.table({ title: 'Links found (dlsym → member → call)' })),
  graph: paths.as(ui.graph({ title: `PrintOut() → ${to.value}`, dir: 'LR' })),
  list: paths.as(ui.table({ title: 'Paths' })),
  controls: ui.controls({ title: 'Target' }),
}).state({
  layout: {
    split: 'col', sizes: [55, 45],
    children: [
      { tabs: ['graph', 'list'], active: 'graph' },
      { split: 'row', sizes: [22, 33, 45], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['binaries'], active: 'binaries' }, { tabs: ['links'], active: 'links' }] },
    ],
  },
})
