"""Capture real loopback traffic into a pcap: HTTP (curl against python's http.server) and UDP telemetry datagrams."""
import socket, struct, subprocess, sys, threading, time
out = sys.argv[1]
sniff = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(0x0003))
sniff.bind(('lo', 0))
sniff.settimeout(0.2)
packets, stop = [], False
def loop():
    while not stop:
        try: data = sniff.recv(65535)
        except socket.timeout: continue
        packets.append((time.time(), data))
t = threading.Thread(target=loop); t.start()
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8000', '--bind', '127.0.0.1'], cwd='/usr/share/doc/adduser', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
subprocess.run(['curl', '-s', '-o', '/dev/null', 'http://127.0.0.1:8000/copyright'], check=True)
# telemetry: 'TM', seq u16 be, kind u8 (1 temp, 2 volts), value (temp i16 be in 0.01 °C, volts u16 be in mV)
u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
for i in range(6):
    kind = 1 if i % 2 == 0 else 2
    value = struct.pack('>h', 2150 + i * 7) if kind == 1 else struct.pack('>H', 3300 - i)
    u.sendto(b'TM' + struct.pack('>HB', i, kind) + value, ('127.0.0.1', 47000))
    time.sleep(0.05)
time.sleep(0.5)
stop = True; t.join(); srv.terminate()
# loopback frames are seen twice (outgoing and incoming): keep each once
seen, kept = set(), []
for ts, d in packets:
    if d in seen: continue
    seen.add(d); kept.append((ts, d))
with open(out, 'wb') as f:
    f.write(struct.pack('<IHHiIII', 0xa1b2c3d4, 2, 4, 0, 0, 65535, 1))
    for ts, d in kept:
        f.write(struct.pack('<IIII', int(ts), int((ts % 1) * 1e6), len(d), len(d)) + d)
print(len(packets), 'seen,', len(kept), 'kept')
