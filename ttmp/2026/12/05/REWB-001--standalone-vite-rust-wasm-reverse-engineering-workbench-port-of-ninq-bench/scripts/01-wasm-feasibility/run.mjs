// Load the wasm built by `cargo build --release --target wasm32-unknown-unknown` and run it on a binary.
// usage: node run.mjs <module.wasm> <binary> <function>
import { readFileSync } from 'node:fs'
const [wasmPath, binPath, fn] = process.argv.slice(2)
const t0 = performance.now()
const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), {})
const t1 = performance.now()
const { memory, rewb_alloc, rewb_analyze } = instance.exports
const put = bytes => { const p = rewb_alloc(bytes.length); new Uint8Array(memory.buffer, p, bytes.length).set(bytes); return [p, bytes.length] }
const bin = readFileSync(binPath)
const [bp, bl] = put(bin), [np, nl] = put(new TextEncoder().encode(fn))
const t2 = performance.now()
const packed = rewb_analyze(bp, bl, np, nl)
const t3 = performance.now()
const p = Number(packed >> 32n), n = Number(packed & 0xffffffffn)
const out = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, p, n)))
console.log(JSON.stringify({ timing_ms: { instantiate: +(t1 - t0).toFixed(2), analyze: +(t3 - t2).toFixed(2) }, ...out }, null, 1))
