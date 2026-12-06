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
  rewb_elf_open(ptr: number, len: number): number
  rewb_elf_sections(file: number): number
  rewb_elf_read(file: number, addr_lo: number, addr_hi: number, size: number): number
  rewb_elf_close(file: number): void
  rewb_ask(file: number, ptr: number, len: number): number
}

/** rust/rewb-wasm/Cargo.toml's version: the worker refuses a module built from another one. */
export const REWB_VERSION = '0.3.0'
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

// --- ELF files (rust/rewb-wasm/src/elf.rs) ----------------------------------------------------------------------
// The rc the module answers with: 0 the answer is in the out buffer; 1 no segment holds the range, and the out buffer
// holds the address (0x…); 2 a message for the person; 3 the file is for a processor binq does not read, and the out
// buffer holds LIEF's name for the machine (elf.py's message needs it).

const OK = 0, OUTSIDE = 1, FAILED = 2, OTHER_MACHINE = 3

const text = (out: Uint8Array) => new TextDecoder().decode(out)

export type ElfOpened = { file: number; arch: string } | { machine: string } | { error: string }

/** Open a file's bytes as an ELF (elf.py: open_program). */
export function rewbElfOpen(data: Uint8Array): ElfOpened {
  const [rc, out] = call(data, (x, p, n) => x.rewb_elf_open(p, n))
  if (rc === OK) return JSON.parse(text(out))
  if (rc === OTHER_MACHINE) return { machine: text(out) }
  return { error: text(out) }
}

/** The file's sections: [{name, address: '0x…', size}] */
export function rewbElfSections(file: number): { name: string; address: string; size: number }[] {
  const [rc, out] = call(EMPTY, x => x.rewb_elf_sections(file))
  if (rc === OK) return JSON.parse(text(out))
  throw new Error(`rewb_elf_sections: ${text(out)}`)
}

/** The bytes at an address: from the file, or the address when no segment holds that range. */
export function rewbElfRead(file: number, address: bigint, size: number): { data: Uint8Array } | { outside: string } | { error: string } {
  const lo = Number(address & 0xffffffffn), hi = Number((address >> 32n) & 0xffffffffn)
  const [rc, out] = call(EMPTY, x => x.rewb_elf_read(file, lo, hi, size))
  if (rc === OK) return { data: out }
  if (rc === OUTSIDE) return { outside: text(out) }
  if (rc === FAILED) return { error: text(out) }
  throw new Error(`rewb_elf_read: ${rc}`)
}

/** Forget a file: a BenchHost going away takes the files it opened with it. */
export function rewbElfClose(file: number) { exports().rewb_elf_close(file) }

// --- the analysis (rust/rewb-wasm/src/listing.rs, REWB-004) --------------------------------------------------------
// rc 0: the answer (JSON) is in the out buffer; 2: the original's error message; 4: the file's code is for a processor
// the browser version does not analyse yet (arm64), and the message says so.

const NOT_PORTED = 4

export type Asked = { value: any } | { error: string } | { notPorted: string }

/** One question about an open file: `{op: 'il', fn: address, level}`, `{op: 'functions'}`, … (lib.rs: rewb_ask). */
export function rewbAsk(file: number, request: object): Asked {
  const [rc, out] = call(new TextEncoder().encode(JSON.stringify(request)), (x, p, n) => x.rewb_ask(file, p, n))
  if (rc === OK) return { value: JSON.parse(text(out)) }
  if (rc === NOT_PORTED) return { notPorted: text(out) }
  return { error: text(out) }
}

const EMPTY = new Uint8Array(0)

const CODECS: Record<string, number> = { lzma: 1, xz: 2, bz2: 3 }
export const rustCodec = (codec: string) => codec in CODECS

/** lzma.decompress, bz2.decompress, bz2.compress as CPython does them; an error is liblzma's or libbzip2's message. */
export function rewbCodec(codec: string, mode: 'decode' | 'encode', data: Uint8Array, limit: number):
  { data: Uint8Array } | { error: string } {
  const [rc, out] = call(data, (x, p, n) => x.rewb_codec(CODECS[codec], mode === 'decode' ? 0 : 1, p, n, limit))
  return rc === 0 ? { data: out } : { error: new TextDecoder().decode(out) }
}
