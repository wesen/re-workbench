#!/usr/bin/env python3
"""Make logger-dump.bin, a binary format invented for the user track (no grammar for it exists anywhere), and the truth
about it. Deterministic. Usage: python3 -I 01-make-logger-dump.py <out dir>

Layout (little-endian):
  header, 32 bytes:  0 magic 'WXL7' | 4 version u16 = 3 | 6 header size u16 = 32 | 8 station id u32 | 12 start u32 (unix s)
                     16 interval u16 (s) | 18 channel count u8 | 19 flags u8 (bit 0: name table present)
                     20 record count u32 | 24 name table offset u32 | 28 reserved u16 = 0
                     30 crc16/ccitt-false (poly 0x1021, init 0xffff) of bytes 0..29, u16
  channels at 32, 8 bytes each:  id u8 | kind u8 (1 temperature, 2 humidity, 3 pressure, 4 wind) | exponent i8 (value = raw * 10^exp)
                     | pad u8 = 0 | name offset u16 | unit offset u16  (offsets into the name table)
  records at 32 + 8 * channels, 10 bytes each:  status u8 (bit i: channel i+1 faulty; its value is 0x7fff)
                     | 4 x i16 raw values | sum8 (sum of the 9 bytes before it, mod 256)
  name table:        NUL-terminated latin-1 strings
  trailer:           'WEND' | record count u32
Planted: humidity faulty in records 40-42; record 97's pressure value has one bit flipped after its checksum was computed."""
import json, math, random, struct, sys, datetime
from pathlib import Path

def crc16_ccitt_false(b):
    c = 0xffff
    for x in b:
        c ^= x << 8
        for _ in range(8): c = ((c << 1) ^ 0x1021) & 0xffff if c & 0x8000 else (c << 1) & 0xffff
    return c

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
rng = random.Random(7041)
START = int(datetime.datetime(2026, 6, 21, tzinfo=datetime.timezone.utc).timestamp())
STATION, INTERVAL, N = 40417, 600, 144
chans = [(1, 1, -1, 'Air temperature', 'degC'), (2, 2, 0, 'Relative humidity', '%'), (3, 3, -1, 'Pressure (QFE)', 'hPa'), (4, 4, -1, 'Wind speed', 'm/s')]
names = b''; offs = {}
for s in [c[3] for c in chans] + [c[4] for c in chans]:
    if s not in offs: offs[s] = len(names); names += s.encode('latin-1') + b'\0'
recs, raw_rows = [], []
for i in range(N):
    h = i * INTERVAL / 3600
    t = 14.0 + 7.5 * math.sin((h - 9) / 24 * 2 * math.pi) + rng.uniform(-0.3, 0.3)
    rh = 62 - 1.8 * (t - 14) + rng.uniform(-2, 2)
    p = 1009.5 + 2.5 * math.sin(h / 24 * math.pi) + rng.uniform(-0.15, 0.15)
    w = max(0.0, 3 + 2.5 * math.sin((h - 11) / 24 * 2 * math.pi) + rng.uniform(-1.2, 1.2))
    vals = [round(t * 10), round(rh), round(p * 10), round(w * 10)]
    status = 0
    if 40 <= i <= 42: status |= 0b10; vals[1] = 0x7fff
    body = struct.pack('<B4h', status, *vals)
    rec = bytearray(body + bytes([sum(body) & 0xff]))
    if i == 97: rec[5] ^= 0x04                            # pressure's low byte, after the checksum
    recs.append(bytes(rec)); raw_rows.append((status, struct.unpack('<4h', rec[1:9])))
chan_bytes = b''.join(struct.pack('<BBbBHH', cid, kind, exp, 0, offs[nm], offs[un]) for cid, kind, exp, nm, un in chans)
names_at = 32 + len(chan_bytes) + 10 * N
head = struct.pack('<4sHHIIHBBIIH', b'WXL7', 3, 32, STATION, START, INTERVAL, len(chans), 1, N, names_at, 0)
head += struct.pack('<H', crc16_ccitt_false(head))
data = head + chan_bytes + b''.join(recs) + names + b'WEND' + struct.pack('<I', N)
(out / 'logger-dump.bin').write_bytes(data)

iso = lambda k: datetime.datetime.fromtimestamp(START + k * INTERVAL, datetime.timezone.utc).isoformat()
temps = [(v[0] / 10, k) for k, (st, v) in enumerate(raw_rows) if not st & 1]
tmax = max(temps); tmin = min(temps)
bad = [k for k, r in enumerate(recs) if sum(r[:9]) & 0xff != r[9]]
truth = {
  'size': len(data), 'magic': 'WXL7', 'version': 3, 'station_id': STATION, 'start_utc': iso(0), 'interval_s': INTERVAL,
  'record_count': N, 'record_size': 10, 'records_at': 32 + len(chan_bytes), 'names_at': names_at, 'trailer': 'WEND + record count u32',
  'header_checksum': 'crc16/ccitt-false of bytes 0..29, stored little-endian at 30', 'record_checksum': 'sum8 of the 9 bytes before it',
  'channels': [{'id': c[0], 'kind': c[1], 'name': c[3], 'unit': c[4], 'scale': 10 ** c[2]} for c in chans],
  'faulty_records': [k for k, (st, _) in enumerate(raw_rows) if st], 'fault_channel': 'Relative humidity (status bit 1, value 0x7fff)',
  'bad_checksum_records': bad, 'record_97_pressure_hPa_as_stored': raw_rows[97][1][2] / 10,
  'max_temperature_c': tmax[0], 'max_temperature_at': iso(tmax[1]), 'max_temperature_record': tmax[1],
  'min_temperature_c': tmin[0], 'min_temperature_at': iso(tmin[1]),
}
(out / 'logger-dump-truth.json').write_text(json.dumps(truth, indent=1))
print(len(data), 'bytes; bad', bad, '; max', tmax, iso(tmax[1]), '; min', tmin)
