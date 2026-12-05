// ninqlib/ops_ui.py: the words benches lean on that this port has — the sections of a binary, with their entropy,
// and the bytes at an address. Everything else in that file (fn.cfg, fn.context, bin.stringRefs, bin.importCalls,
// files.bytes, files.list, types.decode) is a later phase.
import { hex, hexBytes, op, type Arg, type Engine } from './engine'
import { ElfBinary, ElfFile } from './elf'
import { PyFloat } from './pyjson'

/** ops_ui.py: `_binary(g, a, key='of')` — the binary behind a `bin(...)`, and the engine is told what it read. */
function binary(g: Engine, a: Record<string, Arg>, key = 'of'): ElfBinary {
  let b: unknown = g.value(a[key])
  if (b instanceof ElfFile) b = b.arch()
  const found = b as ElfBinary
  g.uses(found)
  return found
}

/** ops_ui.py: entropy — Shannon entropy in bits per byte (0 to 8), as round(…, 3).
 *
 *  Kept line for line, because the number is printed: the counts are added up in the order the bytes first appear
 *  (Python's Counter keeps that order, and the order of a float sum is part of its value) and rounded the way
 *  round() rounds (nearest, ties to even); `-sum(…)` keeps the sign of a zero, so a section of one repeated byte
 *  is -0.0 where an empty one is 0.0. */
export function entropy(data: Uint8Array): PyFloat {
  if (!data.length) return new PyFloat(0.0)
  const n = data.length
  const counts = new Map<number, number>()                 // Counter(data): first appearance first
  for (const b of data) counts.set(b, (counts.get(b) ?? 0) + 1)
  let total = 0
  for (const c of counts.values()) total += (c / n) * Math.log2(c / n)
  return new PyFloat(round3(-total))
}

/** Python's round(x, 3): the nearest thousandth to x's exact value, a tie going to the even one. */
export function round3(x: number): number {
  const neg = x < 0 || Object.is(x, -0)
  const text = Math.abs(x).toFixed(20)                     // 20 decimals sees any tie a double can be part of
  const dot = text.indexOf('.')
  let whole = Number(text.slice(0, dot))
  const frac = text.slice(dot + 1)
  const keep = frac.slice(0, 3)
  const rest = frac.slice(3)
  let thousandths = Number(keep)
  const up = rest[0] > '5' || (rest[0] === '5' && (/[1-9]/.test(rest.slice(1)) || thousandths % 2 === 1))
  if (up) thousandths += 1
  if (thousandths >= 1000) { whole += 1; thousandths -= 1000 }
  const out = Number(`${whole}.${String(thousandths).padStart(3, '0')}`)   // the double nearest that thousandth
  return neg ? -out : out
}

/** ops_ui.py: kind_of — the kind a section's name (and flags) make it. */
export function kind_of(name: string, flags = ''): string {
  if (['.text', '__text', '.plt', '.plt.sec', '.plt.got', '.init', '.fini'].includes(name) || flags.includes('x')) return 'code'
  if (['.bss', '__bss', '.tbss'].includes(name)) return 'bss'
  if (name.startsWith('.rodata') || ['__cstring', '__const', '.eh_frame', '.eh_frame_hdr', '.gcc_except_table'].includes(name)) return 'rodata'
  return 'data'
}

const EMPTY = new Uint8Array(0)

op('bin.sections', (g, a) => {
  const b = binary(g, a)
  const out = []
  for (const [start, end, name] of b.sections) {
    const size = end - start
    const k = kind_of(name)
    const cap = 1n << 20n
    const data = k === 'bss' ? EMPTY : b.read(start, Number(size < cap ? size : cap))
    out.push({ name, address: hex(start), size: Number(size), kind: k, entropy: entropy(data) })
  }
  return out
})

op('bin.bytes', (g, a) => {
  const b = binary(g, a)
  let at: any = g.value(a.at)
  at = typeof at === 'string' ? parseInt(at, 16) : at         // Python: int(at, 16) if isinstance(at, str)
  const size = Math.min(Number(g.value(a.size ?? { k: 'lit', v: 256 })), 1 << 16)
  const data = b.read(at, size)
  return { address: hex(at), size: data.length, hex: hexBytes(data), entropy: entropy(data) }
})
