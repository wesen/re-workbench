// A patch that checks itself
// A fix for the libtlv overflow: make ParseExtRecord return early (ret 0) so it never reaches its memcpy. The patch
// is applied to a copy under .ninq/tmp, then verify() asks questions of the patched copy before anything is written;
// a gate holds it back unless the evidence agrees. Nothing is written without --allow-write and Apply.
import { ui } from 'ninq/ui'

const lib = bin('demo:libtlv@2.4.1')
const ext = lib.fn('ParseExtRecord')
const extCopiesInput = ext.calls(code.call('memcpy', $.d, $.s, $.len)).first().len.text().includes('arg0 + 2')

const fix = patch(lib)
  .at(ext).ret(0)
  .verify(p => p.fn('ParseExtRecord').never(code.call('memcpy'), { through: true }))
  .verify(p => p.fn('DispatchRecord').calls(code.call('ParseExtRecord')).count() === 1)
  .requires(extCopiesInput)
  .write('out/libtlv.ext-off.so.2.4.1')

export default ui.bench('A patch that checks itself: libtlv', {
  before: ext.il('hlil').as(ui.listing({ title: 'ParseExtRecord() before' })),
  copies: ui.badge({ title: 'ParseExtRecord copies a length from the message?' }).of({ answer: extCopiesInput ? 'yes' : 'no', basis: 'static' }),
  patch: ui.tray({ title: 'The patch (Apply writes the file)' }).of(fix),
  verify: ui.json({ title: "What verify() will check on the patched copy" }).of({
    'never reaches memcpy after the patch': 'fn.never(memcpy, through)',
    'still called once by DispatchRecord': 'count === 1',
    'gate: only if it copies input today': extCopiesInput,
  }),
  note: ui.note('Press Apply on the patch tile (server started with --allow-write out) to build the patched copy and run the checks. `ninq rollback` puts back anything install() replaces.', { title: 'How to run it' }),
}).state({
  layout: {
    split: 'row', sizes: [50, 50],
    children: [
      { split: 'col', sizes: [30, 70], children: [{ tabs: ['copies'], active: 'copies' }, { tabs: ['before'], active: 'before' }] },
      { split: 'col', sizes: [35, 40, 25], children: [{ tabs: ['patch'], active: 'patch' }, { tabs: ['verify'], active: 'verify' }, { tabs: ['note'], active: 'note' }] },
    ],
  },
})
