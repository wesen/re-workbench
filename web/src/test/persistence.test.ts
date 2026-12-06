// REWB-003: what outlives a reload. Two Apps on one MemoryDisk are two starts of the worker: the second must find
// the first's workspaces (state written into the script), their history (undo still works), and the project's
// shared slices; seeding must not overwrite what is stored. OPFS itself is checked in the browser
// (ticket script 01-browser-check-reload.mjs).
import { describe, expect, it } from 'vitest'
import { MemoryDisk, ReadOnlyDisk } from '../worker/disk'
import { testApp } from './live-helpers'

const SCRIPT = `import { ui } from 'ninq/ui'
const n = param.slider('n', { value: 1, min: 1, max: 9 })
const marks = ui.slice('marks', { initial: [], reducers: { add: (s, a) => [...s, a.v] }, scope: 'project' })
export default ui.bench('Kept', { said: ui.note('n is ' + n.value) })
`

async function firstStart(disk: MemoryDisk) {
  const a = testApp({ disk })
  await a.ready
  await a.create('mine', null, SCRIPT)
  await a.run('mine')
  await a.dispatch('mine', [{ type: 'params/set', name: 'n', value: 5 }], 'person', 'c1')
  await a.dispatch('mine', [{ type: 'marks/add', v: 3 }], 'person', 'c1')
  await a.disk.settled()
  return a
}

describe('persistence (a reload is a second App on the same disk)', () => {
  it('a first start writes the presets; the second finds the workspace with its state', async () => {
    const disk = new MemoryDisk()
    await firstStart(disk)
    expect(disk.files.has('workspaces/dsp.js')).toBe(true)          // seeded, as ninq ui --seed all
    const b = testApp({ disk })
    await b.ready
    expect(b.workspaces.list().map(w => w.name)).toContain('mine')
    expect(b.workspaces.read('mine')).toMatch(/\bn: 5\b/)
    const out: any = await b.run('mine')
    expect(out.tiles.said.value).toBe('n is 5')
    expect(b.info().storage).toEqual({ kind: 'memory' })
  })

  it('keeps the history: the lines, and undo after the reload', async () => {
    const disk = new MemoryDisk()
    const a = await firstStart(disk)
    const before = await a.history('mine')
    const b = testApp({ disk })
    await b.ready
    const after = await b.history('mine')
    expect(after.history.map((l: any) => [l.kind, l.actions?.[0]?.type])).toEqual(before.history.map((l: any) => [l.kind, l.actions?.[0]?.type]))
    expect(after.undo).toBe(before.undo)
    await b.run('mine')
    await b.undo('mine', false)                                       // undoes marks/add
    await b.undo('mine', false)                                       // undoes params/set
    await b.disk.settled()
    const c = testApp({ disk })
    await c.ready
    expect(c.workspaces.read('mine')).not.toMatch(/\bn: 5\b/)
    expect((await c.history('mine')).redo).toBe(2)
  })

  it("keeps the project's shared slices", async () => {
    const disk = new MemoryDisk()
    await firstStart(disk)
    expect(JSON.parse(disk.files.get('workspaces/.project.json')!.text)).toEqual({ marks: [3] })
    const b = testApp({ disk })
    await b.ready
    expect(b.project).toEqual({ marks: [3] })
  })

  it('seeding does not overwrite an edited preset, and a damaged history line is skipped', async () => {
    const disk = new MemoryDisk()
    const a = await firstStart(disk)
    await a.writeScript('dsp', '// mine now\n' + a.workspaces.read('dsp'))
    await a.disk.settled()
    const good = disk.files.get('workspaces/.history/mine.jsonl')!.text.split('\n').filter(Boolean)
    disk.files.set('workspaces/.history/mine.jsonl', { text: [good[0], '{"kind": "do", "by": "pers', ...good.slice(1)].join('\n') + '\n', mtime: 0 })
    const b = testApp({ disk })
    await b.ready
    expect(b.workspaces.read('dsp').startsWith('// mine now\n')).toBe(true)
    expect((await b.history('mine')).history.length).toBe(good.length)
  })

  it('a tab without the lock starts from what is kept, keeps nothing, and cannot start over', async () => {
    const disk = new MemoryDisk()
    await firstStart(disk)
    const second = testApp({ disk: new ReadOnlyDisk(disk, 'Another tab has the workspaces open.') })
    await second.ready
    expect(second.workspaces.read('mine')).toMatch(/\bn: 5\b/)
    await second.run('mine')
    await second.dispatch('mine', [{ type: 'params/set', name: 'n', value: 7 }], 'person', 'c2')
    expect(disk.files.get('workspaces/mine.js')!.text).toMatch(/\bn: 5\b/)
    expect(second.info().storage).toEqual({ kind: 'memory', why: 'Another tab has the workspaces open.' })
    await expect(second.resetStorage()).rejects.toThrow(/cannot start them over/)
  })

  it('start over clears the disk; the next start seeds the presets', async () => {
    const disk = new MemoryDisk()
    const a = await firstStart(disk)
    await a.resetStorage()
    expect(disk.files.size).toBe(0)
    const b = testApp({ disk })
    await b.ready
    expect(b.workspaces.exists('mine')).toBe(false)
    expect(b.workspaces.exists('dsp')).toBe(true)
  })
})
