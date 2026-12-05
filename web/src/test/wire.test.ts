// Conformance: the TypeScript wire() cuts every recorded run exactly as server.py wire() did.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { wire } from '../worker/wire'

const dir = fileURLToPath(new URL('../../../golden/ws/', import.meta.url))
const names = readdirSync(dir).filter(f => f.endsWith('.json')).sort()

describe('wire() matches the Python original', () => {
  it('has the recordings', () => expect(names.length).toBe(40))
  for (const f of names) {
    it(f, () => {
      const g = JSON.parse(readFileSync(dir + f, 'utf8'))
      expect(g.error).toBeUndefined()
      expect(JSON.parse(JSON.stringify(wire(g.full)))).toEqual(g.wire)
    })
  }
})
