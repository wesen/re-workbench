// What a program asks of its libraries
// Calls from /usr/bin/ls to imported functions, by count. Pick an import for its call sites, and a call site for
// the code around it.
import { ui } from 'ninq/ui'

const ls = bin('/usr/bin/ls')
const imports = ls.importCalls()
const top = imports.limit(30)
const name = ui.selected('bars', imports.run()[0]).name
const sites = ls.calls(code.call(name)).select(m => ({ fn: m.caller.name, at: m.address }))
const site = ui.selected('sites', sites.first().run())

export default ui.bench('Imports of /usr/bin/ls', {
  bars: top.as(ui.bars({ title: 'Calls per import (top 30)', label: 'name', value: 'calls' })),
  imports: imports.as(ui.table({ title: 'Every import', columns: ['name', 'calls', 'callers', 'in'] })),
  sites: sites.as(ui.table({ title: `Calls to ${name}` })),
  code: ls.fn(site.fn).il('hlil').as(ui.listing({ title: `${site.fn}: pseudo-C`, marks: { [site.at]: 'hot' } })),
}).state({
  layout: {
    split: 'row', sizes: [34, 66],
    children: [
      { tabs: ['bars', 'imports'], active: 'bars' },
      { split: 'col', sizes: [30, 70], children: [{ tabs: ['sites'], active: 'sites' }, { tabs: ['code'], active: 'code' }] },
    ],
  },
})
