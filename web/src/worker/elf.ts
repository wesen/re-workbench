// binqlib/elf.py: a Linux program file as a plan holds it (ElfFile / ElfBinary), and bin.open.
// The parsing itself is Rust (rust/rewb-wasm/src/elf.rs, through the `object` crate): the worker hands the file's
// bytes over and asks it for the sections and for bytes by address. So this is the small object the ops call.
// Mach-O files are not read yet, and a bench that opens one is replayed (NotPorted) as before.
import { BinqError } from './protocol'
import { NotPorted, op } from './engine'
import { rewbElfClose, rewbElfOpen, rewbElfRead, rewbElfSections } from './rewb'

/** elf.py: ElfFile — the file, opened once per path (engine.files), and the processor versions in it. */
export class ElfFile {
  /** the file's processor versions; one, until Mach-O slices or fat binaries arrive */
  slices: string[]

  constructor(public path: string, public handle: number, public archName: string) {
    this.slices = [archName]
  }

  /** elf.py: arch(name=None) — the one binary to read (elf.py has one slice per ELF file). */
  arch(name?: string): ElfBinary {
    const wanted = name ?? this.slices[0]
    if (!this.slices.includes(wanted)) throw new BinqError(`${basename(this.path)} has no '${wanted}' version`, 'It has: ' + this.slices.join(', '))
    return new ElfBinary(this, wanted)
  }

  /** Let the Rust side forget the file: the host that opened it is going away. */
  close() { if (this.handle) { rewbElfClose(this.handle); this.handle = 0 } }
}

/** elf.py: ElfBinary — the small interface the analysis uses. */
export class ElfBinary {
  /** (start, end, name), as elf.py's section tuples: the sections that have an address and a size */
  readonly sections: [bigint, bigint, string][]

  constructor(public file: ElfFile, public arch: string) {
    this.sections = rewbElfSections(file.handle).map(s => [BigInt(s.address), BigInt(s.address) + BigInt(s.size), s.name])
  }

  get path() { return this.file.path }

  /** Binary.read: the bytes at an address, from the segment that holds them all; zeros where the file is shorter. */
  read(address: bigint | number, size: number): Uint8Array {
    const at = typeof address === 'bigint' ? address : BigInt(address)
    const out = rewbElfRead(this.file.handle, at, size)
    if ('data' in out) return out.data
    if ('outside' in out) throw new BinqError(`Address ${out.outside} is outside ${basename(this.file.path)}`)
    throw new BinqError(out.error)
  }
}

/** elf.py: open_program — the file's first bytes say what it is. */
export function openProgram(path: string, data: Uint8Array): ElfFile {
  const r = rewbElfOpen(data)
  if ('file' in r) return new ElfFile(path, r.file, r.arch)
  if ('machine' in r) throw new BinqError(`${basename(path)} is for ${r.machine}, which binq does not read`, 'It reads x86_64 and arm64')
  // a Mac program file (or not a program file at all): Python reads it through LIEF, the browser has no loader yet
  throw new NotPorted('mach-o', `${basename(path)} needs the Mach-O loader, which the browser version does not have yet`)
}

// --- bin.open (engine.py) ---------------------------------------------------------------------------------------

op('bin.open', (g, a) => {
  const host = g.host!
  const path = host.resolve(String(g.value(a.path)))
  host.machine(path)                                        // a file of the recording machine: the bench is replayed
  const real = host.mayRead(path)
  let file = g.files.get(real) as ElfFile | undefined
  if (!file) {
    if (!host.isFile(real)) throw new BinqError(`${real} does not exist`)
    file = openProgram(real, host.readFile(real))
    g.files.set(real, file)
  }
  return file
})

export function basename(path: string): string {
  const parts = path.split('/')
  return parts[parts.length - 1]
}
