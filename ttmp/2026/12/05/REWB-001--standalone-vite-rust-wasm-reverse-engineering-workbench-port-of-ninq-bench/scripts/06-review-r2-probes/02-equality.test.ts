// review-r2 probe: how vitest's toEqual treats the values a float marker or Python's -0.0 would put in a tile, and
// what the worker's wire() and pyjson.dumps do with them. Run as web/src/test/zz-review-r2-probe.test.ts, then removed.
import { describe, expect, it } from 'vitest'
import { wire } from '../worker/wire'
import { dumps } from '../worker/pyjson'

class PyFloat extends Number { toJSON() { return this.valueOf() } }

describe('review-r2 probe', () => {
  it('-0 against 0', () => { let r = 'equal'; try { expect([-0]).toEqual([0]) } catch { r = 'NOT equal' }; console.log('toEqual(-0, 0):', r) })
  it('JSON round trip of -0', () => { console.log('JSON.parse(JSON.stringify(-0)):', Object.is(JSON.parse(JSON.stringify(-0)), -0) ? '-0' : '+0', '; JSON.parse("-0.0") is -0:', Object.is(JSON.parse('-0.0'), -0)) })
  it('PyFloat against number', () => { let r = 'equal'; try { expect([new PyFloat(3)]).toEqual([3]) } catch { r = 'NOT equal' }; console.log('toEqual(PyFloat(3), 3):', r) })
  it('wire() on a PyFloat outside a tile', () => { console.log('wire({a: PyFloat(3)}):', JSON.stringify(wire({ a: { b: new PyFloat(3) } })), Object.keys(wire({ a: { b: new PyFloat(3) } }).a.b)) })
  it('dumps of 3, -0, 0', () => { console.log('dumps:', dumps([3, -0, 0, 3.5])) })
})
