// An App for tests: the bundle and the recordings read from disk (the worker fetches them instead).
import { readFileSync, readdirSync } from 'node:fs'
import { App, type Golden } from '../worker/app'
import { mountWith } from '../worker/bundle'
import type { Disk } from '../worker/disk'
import type { Transport } from '../worker/local'

const GOLDEN = new URL('../../../golden/', import.meta.url)

export const goldenNames = () => readdirSync(new URL('ws/', GOLDEN)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort()
export const readGolden = (name: string): Golden => JSON.parse(readFileSync(new URL(`ws/${name}.json`, GOLDEN), 'utf8'))

export function testApp(opts: { budget?: number | null; disk?: Disk; producerSeconds?: number; serial?: <T>(fn: () => Promise<T>) => Promise<T>; transport?: Transport } = {}) {
  return new App({
    serial: opts.serial,
    transport: opts.transport,
    disk: opts.disk ? async () => opts.disk! : undefined,
    producerSeconds: opts.producerSeconds,
    mount: vfs => mountWith(vfs, async rel => new Uint8Array(readFileSync(new URL(`bundle/state/${rel}`, GOLDEN)))),
    golden: async name => { try { return readGolden(name) } catch { return null } },
    budget: opts.budget === undefined ? null : opts.budget,
    wasm: async () => readFileSync(new URL('../worker/wasm/rewb_wasm.wasm', import.meta.url)),
  })
}
