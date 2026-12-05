#!/usr/bin/env bash
# Everything tools/golden/record.py needs, from a fresh clone, then the recording itself (REWB-001, diary Step 7).
#   tools/golden/prepare.sh            # writes build/ninq-state and golden/
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
ORIG=$ROOT/imports/epson-driver-2026-12-05
STATE=$ROOT/build/ninq-state
CAPS=$ORIG/tests/fixtures/ninq/captures
FORMATS=$STATE/ui/fixtures/formats

# 1. the original's analysis dependencies (LIEF, Capstone, z3, QuickJS, unicorn, …), Python 3.12
# --frozen: use the import's uv.lock as it is (imports/ is read-only; a plain sync rewrites the lock file)
UV_PROJECT_ENVIRONMENT=$ROOT/.venv-golden uv sync --frozen --project "$ORIG" --only-group analysis --only-group dev --python 3.12
# the import's uv.lock predates pycparser in its pyproject.toml (analysis group), so a frozen sync leaves it out;
# install the version the recordings were made with
uv pip install --python "$ROOT/.venv-golden" pycparser==3.12

# 2. the toy driver prefers clang++; when clang++ cannot link libstdc++ here, point clang/clang++ at gcc/g++
SHIM=$ROOT/build/ccshim
if command -v clang++ >/dev/null && ! printf '#include <string>\nint main(){return std::string("x").size()-1;}\n' | clang++ -x c++ - -o /dev/null 2>/dev/null; then
  mkdir -p "$SHIM"; ln -sf "$(command -v gcc)" "$SHIM/clang"; ln -sf "$(command -v g++)" "$SHIM/clang++"
  export PATH=$SHIM:$PATH
  echo "clang++ cannot link libstdc++: using gcc through $SHIM"
fi

# 3. fixtures the original generated and did not keep in its repository
mkdir -p "$FORMATS"
# packet captures: the scripts sniff with AF_PACKET (CAP_NET_RAW); the shim uses dumpcap instead, filtered to their ports
[ -f "$FORMATS/loopback.pcap" ] || python3 -I "$ROOT/tools/golden/afpacket_shim.py" --filter "port 8000 or port 47000" "$CAPS/capture.py" "$FORMATS/loopback.pcap"
[ -f "$FORMATS/dsp-session.pcap" ] || python3 -I "$ROOT/tools/golden/afpacket_shim.py" --filter "port 2101 or port 2102" "$CAPS/dsp.py" "$FORMATS/dsp-session.pcap"
# an ESC/P-R job with a changed setb command: example 24 with --apply writes it into examples/build (gitignored there)
if [ ! -f "$FORMATS/contrast-test.escpr" ]; then
  (cd "$ORIG/tools/ninqlib/examples" && "$ROOT/.venv-golden/bin/python" ../../ninq.py run 24-experiment.js --apply \
      --allow-write build --answer contrast-strip=yes --state "$ROOT/build/example24-state" >/dev/null)
  cp "$ORIG/tools/ninqlib/examples/build/contrast-test.escpr" "$FORMATS/"
  rm -r "$ORIG/tools/ninqlib/examples/build"
fi

# 4. record
"$ROOT/.venv-golden/bin/python" -I "$ROOT/tools/golden/record.py" --state "$STATE" --out "$ROOT/golden" 2> >(grep -v 'nanobind\|leaked\|skipped' >&2)
