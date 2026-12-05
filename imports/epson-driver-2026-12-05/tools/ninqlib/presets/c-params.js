// Parameters drive the bench
// Sliders, choices and toggles are declared in the script (param.*). Moving one writes its value into .state() and
// re-runs the script; only the queries that depend on it are worked out again.
import { ui } from 'ninq/ui'

const file = param.choice('file', ['/usr/bin/tar', '/usr/bin/ls', '/usr/bin/gzip', 'demo:shapes'], { value: '/usr/bin/tar' })
const min = param.slider('minSize', { value: 400, min: 0, max: 4000, step: 50, label: 'Smallest function (bytes)' })
const glob = param.text('glob', { value: '*', label: 'Name (glob)' })
const named = param.toggle('named', { value: false, label: 'Only functions with names' })

const b = bin(file.value)
let fns = b.fns(glob.value).where(f => f.size >= min.value)
if (named.value) fns = fns.where(f => !f.name.startsWith('sub_'))
const rows = fns.select(f => ({ name: f.name, address: f.address, size: f.size })).sort(f => -f.size)

export default ui.bench('Parameters', {
  controls: ui.controls({ title: 'Controls' }),
  count: rows.count().as(ui.badge({ title: 'How many' })),
  sizes: rows.limit(40).as(ui.bars({ title: 'Largest functions', label: 'name', value: 'size' })),
  table: rows.as(ui.table({ title: 'Functions' })),
}).state({
  layout: {
    split: 'row', sizes: [26, 74],
    children: [
      { split: 'col', sizes: [70, 30], children: [{ tabs: ['controls'], active: 'controls' }, { tabs: ['count'], active: 'count' }] },
      { tabs: ['sizes', 'table'], active: 'sizes' },
    ],
  },
})
