// cosplay-D: what eval() answers in the worker (copy to web/src/test/probe.test.ts to run it; see README.md).
import { describe, expect, it } from 'vitest'
import { testApp } from './live-helpers'

describe('probe: eval()', () => {
  it('plain values, names in scope, logs, a tile', async () => {
    const app = testApp()
    for (const [w, code] of [
      ['files', '1 + 2'],
      ['files', 'which.value'],
      ['files', 'typeof file'],
      ['files', "log('one'); log(2 + 3); 'done'"],
      ['files', 'file().chunks.count()'],
      ['files', "file().as(ui.hex({ title: 'bytes' }))"],
      ['state', "pixelsOf('logo.png', true).width"],
      ['firmware', 'at.value'],
      ['scan', 'found.select(p => p.kind)'],
    ]) console.log(w, code, '=>', JSON.stringify(await app.eval(w, code)).slice(0, 300))
  }, 60000)

  it('errors, and a script that fails first', async () => {
    const app = testApp()
    console.log('err =>', JSON.stringify(await app.eval('files', "log('before'); throw new Error('boom')")))
    console.log('ws  =>', JSON.stringify(await app.eval('files', "workspace.addTile('x', '1')")))
    console.log('bare handle =>', JSON.stringify(await app.eval('files', 'file()')).slice(0, 400))
    await app.create('broken', null, "import { ui } from 'ninq/ui'\nconst x = notDefined\nexport default ui.bench('broken', {})\n")
    console.log('note =>', JSON.stringify(await app.eval('broken', '1 + 1')))
    console.log('both =>', JSON.stringify(await app.eval('broken', "throw new Error('inner')")))
    await expect(app.eval('files', '1 +')).rejects.toThrow(/The code does not parse/)
  }, 60000)

  it('reuses the host for two evals', async () => {
    const app = testApp()
    console.log('run 1 =>', JSON.stringify(await app.eval('scan', 'found.run().length')))
    console.log('run 2 =>', JSON.stringify(await app.eval('scan', 'found.run().length')))
  }, 60000)
})
