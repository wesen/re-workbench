// The cache helpers inside Immer recipes, as RTK Query's updateQueryData runs them.
import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { acceptInto, mergeTiles, showInto } from '../app/bench'
import { testApp } from './live-helpers'

const entry = () => ({ rev: 1, state: { a: 1 }, history: { undo: 1, redo: 0 }, tiles: { x: { id: 'x', value: 1 }, y: { id: 'y', value: 2 } } })

describe('accept / show / merge in a recipe', () => {
  it('takes a newer state and tiles', () => {
    const out = produce(entry(), d => acceptInto(d, { rev: 2, state: { a: 2 }, history: { undo: 2, redo: 0 }, tiles: { x: { id: 'x', value: 9 } }, gen: 1 }))
    expect(out.state).toEqual({ a: 2 })
    expect(out.rev).toBe(2)
    expect(out.tiles.x.value).toBe(9)
    expect(out.history.undo).toBe(2)
  })
  it('keeps a newer state over an older answer', () => {
    const out = produce(entry(), d => acceptInto(d, { rev: 0, state: { a: 0 } }))
    expect(out.state).toEqual({ a: 1 })
  })
  it('replaces the entry with a new run, keeping its history counts', () => {
    const out: any = produce(entry(), d => acceptInto(d, { rev: 3, history: { undo: 5, redo: 0 }, bench: { rev: 3, state: { a: 3 }, tiles: { x: { id: 'x', value: 3 } } } }))
    expect(out.state).toEqual({ a: 3 })
    expect(out.history.undo).toBe(5)
  })
  it('keeps late tiles that are newer than the run', () => {
    const d0: any = entry()
    mergeTiles(d0, { y: { id: 'y', value: 'late' } }, 5)
    const out: any = produce(d0, (d: any) => showInto(d, { gen: 4, rev: 2, state: {}, tiles: { x: { id: 'x' }, y: { id: 'y', value: 'run' } } }))
    expect(out.tiles.y.value).toBe('late')
    const older: any = produce(d0, (d: any) => showInto(d, { gen: 6, rev: 2, state: {}, tiles: { x: { id: 'x' }, y: { id: 'y', value: 'run' } } }))
    expect(older.tiles.y.value).toBe('run')
  })
})

// A dispatch that changes nothing changes nothing, except where the original's store.js normalize() is not
// idempotent: it rounds split sizes to 2 decimals, so sizes that sum to 99.99 are scaled again (54.9 -> 54.91).
// Checked against the Python App on 2026-12-05: escpr and firmware answer changed ['layout.children'] there too.
// An upstream bug; fix it on purpose (in both, or as a recorded divergence), not by accident.
const NOT_IDEMPOTENT = ['escpr', 'firmware']
describe('a no-op dispatch answers as the original', () => {
  const names = readdirSync(fileURLToPath(new URL('../../../golden/ws/', import.meta.url))).map(f => f.replace(/\.json$/, ''))
  for (const name of names) {
    it(name, async () => {
      const app = testApp()
      await app.run(name)
      const out: any = await app.dispatch(name, [{ type: 'selection/set', id: '__none__', value: null }])
      expect(out.changed).toEqual(NOT_IDEMPOTENT.includes(name) ? ['layout.children'] : [])
    })
  }
})
