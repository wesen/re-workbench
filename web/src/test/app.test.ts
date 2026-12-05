// The worker App (first-bench is replayed: its tiles need engine ops): dispatch, undo/redo, restore, history and blame behave as server.py's.
import { describe, expect, it } from 'vitest'
import { testApp } from './live-helpers'
import { patch } from '../worker/history'

describe('App', () => {
  it('runs a recorded workspace', async () => {
    const app = testApp()
    const b: any = await app.run('first-bench')
    expect(b.title).toMatch(/first bench/i)
    expect(Object.keys(b.tiles)).toContain('fns')
    expect(b.history).toEqual({ undo: 0, redo: 0 })
  })

  it('applies an action, then undoes and redoes it', async () => {
    const app = testApp()
    await app.run('first-bench')
    const row = { address: '0x1240', name: 'crc16', size: 76 }
    const out: any = await app.dispatch('first-bench', [{ type: 'selection/set', id: 'fns', value: row }])
    expect(out.changed).toEqual(['selection.fns'])
    expect(out.state.selection.fns).toEqual(row)
    expect(out.rev).toBe(1)
    expect(out.history).toEqual({ undo: 1, redo: 0 })
    const u: any = await app.undo('first-bench')
    expect(u.state.selection?.fns).toBeUndefined()
    expect(u.history).toEqual({ undo: 0, redo: 1 })
    const r: any = await app.undo('first-bench', true)
    expect(r.state.selection.fns).toEqual(row)
    const h: any = await app.history('first-bench')
    expect(h.history.map((x: any) => x.kind)).toEqual(['redo', 'undo', 'do'])
    const bl: any = await app.blame('first-bench')
    expect(bl['selection.fns'].kind).toBe('redo')
  })

  it('answers nothing changed without a history step', async () => {
    const app = testApp()
    await app.run('first-bench')
    const out: any = await app.dispatch('first-bench', [{ type: 'selection/set', id: 'fns', value: null }])
    expect(out.changed).toEqual([])
    expect(out.history).toEqual({ undo: 0, redo: 0 })
  })

  it('restores a step', async () => {
    const app = testApp()
    await app.run('first-bench')
    await app.dispatch('first-bench', [{ type: 'selection/set', id: 'fns', value: { name: 'a' } }])
    await app.dispatch('first-bench', [{ type: 'selection/set', id: 'fns', value: { name: 'b' } }])
    const out: any = await app.restore('first-bench', 0)
    expect(out.state.selection.fns).toEqual({ name: 'a' })
  })

  it('serves paged queries with shapes.js', async () => {
    const app = testApp()
    await app.run('first-bench')
    const page: any = await app.query('first-bench', 'fns', { from: 2, count: 3 })
    expect(page.items.length).toBe(3)
    expect(page.total).toBeGreaterThan(3)
  })

  it('refuses an unknown workspace', async () => {
    await expect(testApp().run('nope')).rejects.toThrow(/There is no workspace 'nope'/)
  })
})

describe('patch() (undo of one step)', () => {
  it('takes changed paths from the source and removes missing ones', () => {
    const state = { a: { x: 1, y: 2 }, b: 3 }
    expect(patch(state, { a: { x: 9 } }, ['a.x', 'a.y', 'b'])).toEqual({ a: { x: 9 } })
    expect(state).toEqual({ a: { x: 1, y: 2 }, b: 3 })
    expect(patch({}, { s: { t: 1 } }, ['s.t'])).toEqual({ s: { t: 1 } })
  })
})
