#!/usr/bin/env bash
# Build rust/rewb-wasm for the browser and put the module where the worker loads it from
# (web/src/worker/wasm/rewb_wasm.wasm, committed so the web app builds without a Rust toolchain).
#   rust/build.sh          build and copy
#   rust/build.sh --test   also run the crate's tests (golden/codec.json)
set -euo pipefail
cd "$(dirname "$0")/rewb-wasm"
[ "${1:-}" = --test ] && cargo test --release
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/rewb_wasm.wasm ../../web/src/worker/wasm/rewb_wasm.wasm
ls -l ../../web/src/worker/wasm/rewb_wasm.wasm
