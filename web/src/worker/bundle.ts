// The files runs read (golden/bundle: the demos, the toy driver, the ui fixtures), mounted below the state folder,
// and the recordings of the original for benches that cannot be computed here yet.
import files from '@golden/bundle/files.json'
import names from '@golden/demos.json'
import { STATE, loadNames, type Vfs } from './vfs'
import type { Golden } from './app'

export type BundleFile = { path: string; size: number; mode: number }
export const FILES = files as BundleFile[]

/** Put every bundle file into vfs; read(rel) gives the bytes of golden/bundle/state/<rel>. */
export async function mountWith(vfs: Vfs, read: (rel: string) => Promise<Uint8Array>) {
  loadNames(vfs, names)
  await Promise.all(FILES.map(async f => {
    const data = await read(f.path)
    if (data.length !== f.size) throw new Error(`bundle: ${f.path} is ${data.length} bytes, files.json says ${f.size}`)
    vfs.put(`${STATE}/${f.path}`, data)
  }))
}

/** In the browser: bundle.pack (vite.config.ts: bundlePack), the files one after the other in files.json order. */
export async function mountBrowser(vfs: Vfs) {
  const url = new URL(`${import.meta.env.BASE_URL}bundle.pack`, self.location.origin)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`bundle: ${url}: ${res.status}`)
  const pack = new Uint8Array(await res.arrayBuffer())
  const total = FILES.reduce((n, f) => n + f.size, 0)
  if (pack.length !== total) throw new Error(`bundle: bundle.pack is ${pack.length} bytes, files.json adds up to ${total}`)
  const at: Record<string, Uint8Array> = {}
  let o = 0
  for (const f of FILES) { at[f.path] = pack.slice(o, o + f.size); o += f.size }
  return mountWith(vfs, async rel => at[rel])
}

const GOLDEN = import.meta.glob('@golden/ws/*.json', { import: 'default' }) as Record<string, () => Promise<Golden>>

export async function goldenOf(name: string): Promise<Golden | null> {
  const key = Object.keys(GOLDEN).find(k => k.endsWith(`/ws/${name}.json`))
  return key ? GOLDEN[key]() : null
}
