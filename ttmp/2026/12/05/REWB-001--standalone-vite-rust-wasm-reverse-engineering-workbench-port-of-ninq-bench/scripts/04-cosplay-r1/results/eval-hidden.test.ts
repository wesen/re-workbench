// Hidden acceptance for task E (REWB cosplay r1): the worker's eval() against the Python original's answers.
// Copied into a cell's web/src/test/ only for scoring. Fixed surface (from the brief): App.eval(name, code).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { testApp } from './live-helpers'

const CASES: any[] = JSON.parse(readFileSync(process.env.EVAL_ORACLE!, 'utf8'))
const here = (v: unknown) => JSON.parse(JSON.stringify(v ?? null).replaceAll('<state>', '/ninq-state'))

describe('eval() as the original answers it', () => {
  for (const [i, c] of CASES.entries()) {
    it(`${i}: ${c.name}: ${c.code.split('\n')[0].slice(0, 40)}`, async () => {
      const app: any = testApp()
      await app.ready
      if (!app.workspaces.files.has('broken')) await app.create('broken', null, "import { ui } from 'ninq/ui'\nthrow new Error('the script broke')\n")
      if (c.ok) {
        const out = await app.eval(c.name, c.code)
        const { ms, ...rest } = out
        expect(rest).toEqual(here(c.answer))
      } else {
        await expect(app.eval(c.name, c.code)).rejects.toThrow(c.error)
      }
    })
  }
})
