// REWB-002, judge fix 5: in the browser a relative path starts at the bundle, and a refused read says what the
// browser can read (the original's hint, --allow-read PATH, names a flag the page cannot take).
import { describe, expect, it } from 'vitest'
import { READABLE, STATE, Vfs } from '../worker/vfs'
import { testApp } from './live-helpers'

describe('paths in the browser', () => {
  it('a relative path starts at the bundle', () => {
    const v = new Vfs()
    expect(v.resolve('ui/fixtures/formats/logo.png')).toBe(`${STATE}/ui/fixtures/formats/logo.png`)
    expect(v.resolve('./ui/../ui/fixtures')).toBe(`${STATE}/ui/fixtures`)
    expect(v.resolve('/etc/hosts')).toBe('/etc/hosts')
  })
  it('a refused read names what can be read', () => {
    const v = new Vfs()
    let err: any
    try { v.mayRead('/etc/hosts') } catch (e) { err = e }
    expect(err.message).toBe('Reading /etc/hosts is not allowed.')
    expect(err.hint).toBe(READABLE)
    expect(err.hint).not.toContain('--allow-read')
  })
  it("a script reads a fixture by the path the judge's brief named", async () => {
    const app = testApp()
    await app.ready
    const source = `import { ui } from 'ninq/ui'
import { src } from 'ninq/fmt'
export default ui.bench('Relative', { size: ui.note('bytes ' + src.file('ui/fixtures/formats/logo.png').data().length) })
`
    await app.create('rel', null, source)
    const out: any = await app.run('rel')
    expect(out.problem ?? null).toBeNull()
    expect(out.tiles.size.value).toBe('bytes 1206')            // golden/bundle/files.json: logo.png, 1206 bytes
  })
})
