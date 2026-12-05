// The codecs the original's host runs (ninqlib/host.py: do_fmt_codec), against golden/codec.json: what the Python
// original answered (tools/golden/record_codecs.py). lzma/xz/bz2 go through the Rust module (rust/rewb-wasm).
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fmtCodec, fromB64 } from '../worker/codec'
import { loadRewb } from '../worker/rewb'
import { testApp } from './live-helpers'

type Vector = { label: string; codec: string; mode: string; b64: string; ok: boolean; out?: string; error?: string }
const VECTORS: Vector[] = JSON.parse(readFileSync(new URL('../../../golden/codec.json', import.meta.url), 'utf8'))
const wasm = async () => readFileSync(new URL('../worker/wasm/rewb_wasm.wasm', import.meta.url))

beforeAll(() => loadRewb(wasm))

describe('fmt_codec as the original answers it', () => {
  for (const v of VECTORS) {
    it(`${v.codec} ${v.mode} ${v.label}`, () => {
      const run = () => fmtCodec(v.codec, v.mode, fromB64(v.b64))
      if (v.mode === 'encode' && v.codec !== 'bz2')   // a known difference: liblzma's encoder is not in the browser
        return expect(run).toThrow(`${v.codec}: encoding is not available in the browser yet`)
      if (v.ok) expect(run().data).toEqual(fromB64(v.out!))
      else expect(run).toThrow(v.error)
    })
  }
})

describe('a script decodes .xz and .bz2 (ninq/fmt → door fmt_codec → Rust)', () => {
  it('gives the bytes the original gives', async () => {
    const pick = (label: string) => [...fromB64(VECTORS.find(v => v.label === label)!.b64)]
    const app: any = testApp()
    await app.ready
    await app.create('codecs', null, [
      "import { ui } from 'ninq/ui'",
      "import { xz, lzma, bz2 } from 'ninq/fmt'",
      `const XZ = new Uint8Array(${JSON.stringify(pick('two .xz streams'))})`,
      `const LZ = new Uint8Array(${JSON.stringify(pick('short.lzma'))})`,
      `const BZ = new Uint8Array(${JSON.stringify(pick('two .bz2 streams'))})`,
      'const text = b => String.fromCharCode(...b)',
      "const t = ui.table({ title: 'decoded' }).of([{ xz: text(xz().decode(XZ)), lzma: text(lzma().decode(LZ)), bz2: text(bz2().decode(BZ)) }])",
      "export default ui.bench('codecs', { t })",
    ].join('\n') + '\n')
    const out = await app.run('codecs')
    expect(out.problem ?? null).toBe(null)
    expect(out.tiles.t.error ?? null).toBe(null)
    expect(out.tiles.t.value).toEqual([{ xz: 'first stream\nsecond stream\n', lzma: 'hello, ninq', bz2: 'first stream\nsecond stream\n' }])
  })
})
