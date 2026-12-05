// The Rust side (rust/rewb-wasm): a plain wasm32 module with a C ABI, no wasm-bindgen. Bytes go in through
// rewb_alloc; a call leaves its answer (or an error message) in the module's out buffer. Loaded once with the App
// (App.ready), used synchronously after that, as the door handlers are synchronous.
type Exports = {
  memory: WebAssembly.Memory
  rewb_alloc(len: number): number
  rewb_free(ptr: number, len: number): void
  rewb_out_ptr(): number
  rewb_out_len(): number
  rewb_version(): number
  rewb_codec(codec: number, mode: number, ptr: number, len: number, limit: number): number
}

/** rust/rewb-wasm/Cargo.toml's version: the worker refuses a module built from another one. */
export const REWB_VERSION = '0.1.0'
let X: Exports | null = null

export async function loadRewb(bytes: () => Promise<BufferSource>) {
  if (X) return
  const { instance } = await WebAssembly.instantiate(await bytes(), {})
  const x = instance.exports as unknown as Exports
  x.rewb_version()
  const v = new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.rewb_out_ptr(), x.rewb_out_len()))
  if (v !== REWB_VERSION) throw new Error(`rewb_wasm.wasm is version ${v}, the worker wants ${REWB_VERSION}: run rust/build.sh`)
  X = x
}

function exports(): Exports {
  if (!X) throw new Error('The Rust module is not loaded (App.ready loads it)')
  return X
}

/** Call `f` with `data` copied into the module; [its return code, the out buffer]. */
function call(data: Uint8Array, f: (x: Exports, ptr: number, len: number) => number): [number, Uint8Array] {
  const x = exports()
  const ptr = x.rewb_alloc(data.length)
  try {
    new Uint8Array(x.memory.buffer, ptr, data.length).set(data)
    const rc = f(x, ptr, data.length)
    return [rc, new Uint8Array(x.memory.buffer, x.rewb_out_ptr(), x.rewb_out_len()).slice()]
  } finally {
    x.rewb_free(ptr, data.length)
  }
}

const CODECS: Record<string, number> = { lzma: 1, xz: 2, bz2: 3 }
export const rustCodec = (codec: string) => codec in CODECS

/** lzma.decompress, bz2.decompress, bz2.compress as CPython does them; an error is liblzma's or libbzip2's message. */
export function rewbCodec(codec: string, mode: 'decode' | 'encode', data: Uint8Array, limit: number):
  { data: Uint8Array } | { error: string } {
  const [rc, out] = call(data, (x, p, n) => x.rewb_codec(CODECS[codec], mode === 'decode' ? 0 : 1, p, n, limit))
  return rc === 0 ? { data: out } : { error: new TextDecoder().decode(out) }
}
