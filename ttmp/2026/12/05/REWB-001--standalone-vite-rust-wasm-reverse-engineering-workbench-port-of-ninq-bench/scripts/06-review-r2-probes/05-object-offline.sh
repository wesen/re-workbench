#!/usr/bin/env bash
# review-r2 probe: does the `object` crate (0.36.7, in the offline cargo cache) build for wasm32 without a network,
# with and without its default features? Builds a throwaway crate in a temporary folder (nothing in rust/ changes).
# Result on 2026-12-05: builds with default-features = false, features = ["read_core", "elf"];
# with default features: "error: no matching package named `ruzstd` found".
set -uo pipefail
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkdir -p "$dir/src"
echo 'pub fn n(d: &[u8]) -> usize { use object::{Object, ObjectSection}; object::File::parse(d).map(|f| f.sections().count()).unwrap_or(0) }' > "$dir/src/lib.rs"
for features in 'default-features = false, features = ["read_core", "elf"]' 'default-features = true'; do
  cat > "$dir/Cargo.toml" <<TOML
[package]
name = "objprobe"
version = "0.1.0"
edition = "2021"
[lib]
crate-type = ["cdylib"]
[dependencies]
object = { version = "=0.36.7", $features }
TOML
  rm -f "$dir/Cargo.lock"
  echo "== object 0.36.7, $features"
  (cd "$dir" && cargo build --release --offline --target wasm32-unknown-unknown 2>&1 | grep -E '^(error|warning: unused|    Finished)' | head -3)
done
