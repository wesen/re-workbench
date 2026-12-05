"""Record codec vectors from the Python original: what ninqlib/host.py NinqHost.do_fmt_codec answers for lzma, xz and
bz2 (decode and encode), including its errors. The worker's codecs (web/src/worker/codec.ts, rust/rewb-wasm) are
tested against golden/codec.json.

Usage: .venv-golden/bin/python -I tools/golden/record_codecs.py [--out golden/codec.json]
"""
import argparse, base64, bz2, json, lzma, random, sys, types
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'imports' / 'epson-driver-2026-12-05' / 'tools'))
from binqlib.host import BinqError          # noqa: E402
from ninqlib.host import NinqHost           # noqa: E402

rng = random.Random(1205)
text = (b'The quick brown fox jumps over the lazy dog. ' * 40) + bytes(range(256))
noise = bytes(rng.randrange(256) for _ in range(20000))
inputs = {'empty': b'', 'short': b'hello, ninq', 'text': text, 'mixed': text + noise + text}
xz1, xz2 = lzma.compress(b'first stream\n'), lzma.compress(b'second stream\n')
bz1, bz2_ = bz2.compress(b'first stream\n'), bz2.compress(b'second stream\n')
cases = []
for name, data in inputs.items():
    cases += [('xz', 'decode', f'{name}.xz', lzma.compress(data)),
              ('lzma', 'decode', f'{name}.xz as lzma', lzma.compress(data)),
              ('lzma', 'decode', f'{name}.lzma', lzma.compress(data, format=lzma.FORMAT_ALONE)),
              ('bz2', 'decode', f'{name}.bz2', bz2.compress(data)),
              ('bz2', 'encode', name, data),
              ('xz', 'encode', name, data),
              ('lzma', 'encode', name, data)]
cases += [('xz', 'decode', 'two .xz streams', xz1 + xz2),
          ('xz', 'decode', 'two .xz streams with padding', xz1 + b'\0' * 4 + xz2),
          ('bz2', 'decode', 'two .bz2 streams', bz1 + bz2_),
          ('xz', 'decode', 'truncated .xz', xz1[:-7]),
          ('bz2', 'decode', 'truncated .bz2', bz1[:-5]),
          ('xz', 'decode', 'garbage', b'not compressed at all'),
          ('bz2', 'decode', 'garbage', b'not compressed at all'),
          ('xz', 'decode', 'empty input', b''),
          ('bz2', 'decode', 'empty input', b''),
          ('xz', 'decode', '.xz then garbage', xz1 + b'junk')]

host = types.SimpleNamespace(FMT_MAX=NinqHost.FMT_MAX)
out = []
for codec, mode, label, data in cases:
    r = {'codec': codec, 'mode': mode, 'b64': base64.b64encode(data).decode()}
    try:
        ans = NinqHost.do_fmt_codec(host, r)
        out.append({'label': label, **r, 'ok': True, 'out': ans['b64']})
    except BinqError as e:
        out.append({'label': label, **r, 'ok': False, 'error': str(e)})

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('--out', default=str(REPO / 'golden' / 'codec.json'))
args = ap.parse_args()
Path(args.out).write_text(json.dumps(out, indent=1))
print(len(out), 'vectors;', sum(not c['ok'] for c in out), 'errors')
