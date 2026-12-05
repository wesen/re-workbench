// Maya Okafor, driver maintainer: a setting, from the setters in the driver's
// code to the bytes Epson's driver wrote.
// Needs the toy driver (ninq ui --toy) and lib/epson.js. Run as a bench.
import { ui } from 'ninq/ui'
import { decode, src } from 'ninq/fmt'
import { escpr } from 'ninq/fmt/formats'
const { deriveSetb } = require('./lib/epson')

// setter → key → offset, from the code
const derived = deriveSetb(bin('epson:ESCPLib'))
const label = x =>
  x.cls
    ? `${x.cls} ${x.name}`
    : x.name
      ? `remote ${x.name}`
      : x.mode
        ? `enter ${x.mode}`
        : x.$type || '?'
const job = name => decode(src.file(ui.fixture(`formats/${name}`)), escpr)
const setbOf = j =>
  j.items[j.items.run().findIndex(x => x.cls === 'q' && x.name === 'setb')]
// the record Epson's driver wrote
const wire = setbOf(job('contrast-test.escpr'))
const params = wire.params.run()
const values = Object.fromEntries(
  derived.fields.map(f => [
    f.key,
    params[f.key.slice(4, 5).toLowerCase() + f.key.slice(5)] ?? 0,
  ])
)
// our layout, the same values, header dropped
const ours = derived.codec.encode(values).slice(10)

export default ui.bench('A setting, from code to wire', {
  layout: ui
    .table({ title: 'Layout derived from the setters' })
    .of(derived.fields),
  conflicts: ui
    .table({ title: 'Offsets two setters write' })
    .of(derived.conflicts),
  record: wire.as(
    ui.tree({ title: 'q setb in contrast-test.escpr', open: 3 })
  ),
  same: ui
    .badge({ title: "Our layout = Epson's bytes?" })
    .of(check.same(ours, wire.params.bytes())),
  changes: ui
    .structdiff({ title: 'neutral → contrast-test', key: 'name' })
    .of({
      before: job('neutral-header.escpr')
        .items.select(x => ({ name: label(x), len: x.len ?? null }))
        .run(),
      after: job('contrast-test.escpr')
        .items.select(x => ({ name: label(x), len: x.len ?? null }))
        .run(),
    }),
})
