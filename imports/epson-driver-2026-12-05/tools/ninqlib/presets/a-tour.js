// A tour of a stripped program
// /usr/bin/ls has no symbols. Every tile follows one cursor (ui.nav): click a function, a line, a block or a blue
// call, and the rest follow; Alt+← and Alt+→ go back and forward. Moving inside a function is drawn by the page;
// going to another one runs the script again, which reuses every query that did not change.
import { ui } from 'ninq/ui'

const ls = bin('/usr/bin/ls')
ui.cursor('nav', { fn: 'main' })               // where the cursor starts

// functions found without symbols: main (from _start), call targets, code pointers, the unwind tables
const fns = ls.fns()
  .where(f => f.size >= 16)
  .select(f => ({ name: f.name, address: f.address, size: f.size }))
  .sort(f => -f.size)

// on the server, before the reducers: an address alone goes to its function; a name that isn't one (an import) is ignored
ui.effect('nav/goto', a => {
  if (!a.fn && a.address) return { ...a, fn: ls.at(a.address).name }
  if (a.fn && !ls.fns(a.fn).count().run()) return null
  return a
})

export default ui.bench('A tour of /usr/bin/ls', s => {
  const name = s.nav.fn                    // the script reads nav.fn; the cursor's address is only drawn
  const fn = ls.fn(name)
  return {
    fns: fns.as(ui.table({ title: 'Functions (largest first)', sync: true })),
    code: fn.il('hlil').as(ui.listing({ title: `${name}: pseudo-C`, sync: true })),
    asm: fn.il('asm').as(ui.listing({ title: `${name}: asm`, sync: true })),
    flow: fn.cfg().as(ui.graph({ title: `${name}: control flow`, dir: 'TB', sync: true })),
    callees: fn.callees().as(ui.table({ title: 'Calls out', sync: true })),
    callers: fn.callers().as(ui.table({ title: 'Called from', sync: true })),
    strings: fn.strings().select(t => ({ text: t })).as(ui.table({ title: 'Strings it uses' })),
    file: ls.info().as(ui.json({ title: 'File' })),
  }
}, { look: { names: true } })        // look.names: a function's name has the same color in every tile
  .state({
  layout: {
    split: 'row', sizes: [24, 46, 30],
    children: [
      { split: 'col', sizes: [72, 28], children: [{ tabs: ['fns'], active: 'fns' }, { tabs: ['file'], active: 'file' }] },
      { split: 'col', sizes: [58, 42], children: [{ tabs: ['code', 'flow'], active: 'code' }, { tabs: ['asm'], active: 'asm' }] },
      { split: 'col', sizes: [40, 30, 30], children: [{ tabs: ['callees'], active: 'callees' }, { tabs: ['callers'], active: 'callers' }, { tabs: ['strings'], active: 'strings' }] },
    ],
  },
})
