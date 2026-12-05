// do_fmt_codec (ninqlib/host.py): the codecs ninq/fmt asks the host for. zlib, raw deflate and gzip go through pako
// (a port of zlib, so errors read as zlib's); lzma/xz and bz2 decode and bz2 encode go through the Rust module
// (rewb.ts: lzma-rs and libbz2-rs-sys, tested against golden/codec.json). Encoding .xz/.lzma is not here: the bytes
// would decode, but they would not be the bytes liblzma writes, and the original's answers are the specification.
import {
  ZStream, Z_BUF_ERROR, Z_NO_FLUSH, Z_OK, Z_STREAM_END, deflate, deflateRaw, zlibInflate, zlibInflateEnd, zlibInflateInit2,
} from 'pako'
import { BinqError } from './protocol'
import { rewbCodec, rustCodec } from './rewb'

export const FMT_MAX = 64 * 1024 * 1024
const WBITS: Record<string, number> = { zlib: 15, deflate: -15, gzip: 31 }

type Inflated = { out: Uint8Array; eof: boolean; used: number }

/** zlib.decompressobj(wbits).decompress(data, limit), with eof and how much input the stream used. */
function inflate(data: Uint8Array, wbits: number, limit: number, codec: string): Inflated {
  const strm = new ZStream()
  let status = zlibInflateInit2(strm, wbits)
  if (status !== Z_OK) throw new BinqError(`${codec}: Error ${status} while preparing to decompress data`)
  strm.input = data
  strm.next_in = 0
  strm.avail_in = data.length
  const chunks: Uint8Array[] = []
  let total = 0, eof = false
  try {
    for (;;) {
      const size = 64 * 1024
      strm.output = new Uint8Array(size)
      strm.next_out = 0
      strm.avail_out = size
      status = zlibInflate(strm, Z_NO_FLUSH)
      if (strm.next_out) { chunks.push(strm.output.subarray(0, strm.next_out)); total += strm.next_out }
      if (total > limit) throw new BinqError(`${codec}: more than ${limit >> 20} MB when decompressed`)
      if (status === Z_STREAM_END) { eof = true; break }
      if (status === Z_BUF_ERROR && strm.avail_in === 0) break             // the input ended first
      if (status !== Z_OK && status !== Z_BUF_ERROR)
        throw new BinqError(`${codec}: Error ${status} while decompressing data: ${strm.msg || 'invalid data'}`)
      if (strm.avail_in === 0 && strm.avail_out !== 0) break
    }
  } finally {
    zlibInflateEnd(strm)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return { out, eof, used: strm.next_in }
}

function crc32(data: Uint8Array): number {
  let c = ~0
  for (let i = 0; i < data.length; i++) {
    c ^= data[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

/** gzip.compress(data, mtime=0): level 9, Python's header (XFL 2, OS 255). */
function gzipPython(data: Uint8Array): Uint8Array {
  const body = deflateRaw(data, { level: 9 })
  const out = new Uint8Array(10 + body.length + 8)
  out.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 255])
  out.set(body, 10)
  const v = new DataView(out.buffer)
  v.setUint32(10 + body.length, crc32(data), true)
  v.setUint32(14 + body.length, data.length >>> 0, true)
  return out
}

export function fmtCodec(codec: string, mode: string, data: Uint8Array, stream = false): { data: Uint8Array; used?: number } {
  const limit = FMT_MAX * 4
  if (mode === 'decode') {
    if (codec in WBITS) {
      const r = inflate(data, WBITS[codec], limit, codec)
      if (stream) {
        if (!r.eof) throw new BinqError(`${codec}: the compressed data ends before its stream does`)
        return { data: r.out, used: r.used }
      }
      return { data: r.out }
    }
    if (rustCodec(codec)) return rust(codec, 'decode', data, limit)   // lzma.decompress has no limit; the browser's
    throw new BinqError(`No codec '${codec}'`)                          // memory does, so here it is FMT_MAX * 4 too
  }
  if (codec === 'zlib') return { data: deflate(data, { level: 6 }) }
  if (codec === 'deflate') return { data: deflateRaw(data, { level: 9 }) }
  if (codec === 'gzip') return { data: gzipPython(data) }
  if (codec === 'bz2') return rust(codec, 'encode', data, limit)
  if (codec === 'xz' || codec === 'lzma') throw new BinqError(`${codec}: encoding is not available in the browser yet`, 'Decoding is.')
  throw new BinqError(`No codec '${codec}'`)
}

function rust(codec: string, mode: 'decode' | 'encode', data: Uint8Array, limit: number) {
  const r = rewbCodec(codec, mode, data, limit)
  if ('error' in r) throw new BinqError(`${codec}: ${r.error}`)
  return { data: r.data }
}

// --- base64 (the door carries bytes as base64, as the original's did) -------------------------------------------
export function toB64(data: Uint8Array): string {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromB64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
