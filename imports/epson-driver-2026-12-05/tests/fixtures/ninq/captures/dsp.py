"""A made-up 2000s installed-sound DSP, the Larkspur LX-48, and its control app, talking over TCP on loopback.

Run as a script, it captures one session into a pcap: the control app subscribes to four input meters, reads the
preset names, moves a fader, renames preset 3 ("Main" -> "Wedding") and preset 5 ("Preset 5" -> "Sunday AM"), reads
them back and recalls preset 3. The device also announces itself on UDP every half second.

The protocol, which the capture is meant to be reverse-engineered from (nothing in ninq knows it):
  frame    = STX (0x02), escaped body, ETX (0x03)
  escaping = 0x02, 0x03, 0x06, 0x15, 0x1b in the body are sent as 0x1b, byte + 0x80
  body     = msg u8, node u16, vd u8, object u24, param u16, data, checksum u8   (big-endian; checksum = xor of the rest)
  msg      = 0x88 set (i32), 0x89 subscribe (i32 period ms), 0x8a unsubscribe (i32 0), 0x8b recall preset (u32 number),
             0x8e set string (u8 length, latin-1 text), 0x8f get string (no data)
  replies  = 0x06 ACK after every good frame from the app, 0x15 NAK after a bad one; 0x88 with each subscribed value
             every period; 0x8e with the text after a get string or a set string
The device itself (Device.feed) is also what tests use to check bytes built elsewhere: if it accepts them and the
preset gets its new name, the bytes were right.
"""
import random, socket, struct, sys, threading, time

STX, ETX, ACK, NAK, ESC = 0x02, 0x03, 0x06, 0x15, 0x1b
SPECIAL = (STX, ETX, ACK, NAK, ESC)
SET, SUBSCRIBE, UNSUBSCRIBE, RECALL, SET_STRING, GET_STRING = 0x88, 0x89, 0x8a, 0x8b, 0x8e, 0x8f
NODE = 0x0103
AUDIO, PRESETS = 0x03, 0x05
GAIN, METER, NAMES, RECALLER = 0x000100, 0x000200, 0x000001, 0x000002
PORT, ANNOUNCE = 2101, 2102


def xor(b):
    x = 0
    for c in b: x ^= c
    return x


def escape(body):
    out = bytearray()
    for c in body:
        if c in SPECIAL: out += bytes([ESC, c + 0x80])
        else: out.append(c)
    return bytes(out)


def frame(msg, vd, obj, param, data=b'', node=NODE):
    body = struct.pack('>BHB', msg, node, vd) + obj.to_bytes(3, 'big') + struct.pack('>H', param) + data
    body += bytes([xor(body)])
    return bytes([STX]) + escape(body) + bytes([ETX])


def unframe(stream):
    """Bodies (unescaped, checksum checked) from a byte stream, and the bytes left over."""
    out, i = [], 0
    while True:
        s = stream.find(bytes([STX]), i)
        if s < 0: return out, b''
        e = stream.find(bytes([ETX]), s + 1)
        if e < 0: return out, stream[s:]
        raw, body, k = stream[s + 1:e], bytearray(), 0
        while k < len(raw):
            if raw[k] == ESC and k + 1 < len(raw): body.append(raw[k + 1] - 0x80); k += 2
            else: body.append(raw[k]); k += 1
        out.append((bytes(body[:-1]), len(body) >= 10 and xor(body[:-1]) == body[-1]))
        i = e + 1


class Device:
    """The LX-48's state and its handling of the app's frames: feed() bytes, get back the bytes it answers."""

    def __init__(self):
        self.names = {n: f'Preset {n}' for n in range(1, 17)}
        self.names.update({1: 'Startup', 2: 'Speech', 3: 'Main', 4: 'Band'})
        self.gain = {ch: 0 for ch in range(1, 5)}        # 0.01 dB
        self.preset = 1
        self.subs = {}                                    # (vd, obj, param) -> period ms
        self.pending = b''
        self.log = []

    def feed(self, data):
        bodies, self.pending = unframe(self.pending + data)
        out = b''
        for body, ok in bodies:
            if not ok: out += bytes([NAK]); self.log.append(('bad', body.hex())); continue
            out += bytes([ACK]) + self.handle(body)
        return out

    def handle(self, body):
        msg, node, vd = struct.unpack('>BHB', body[:4])
        obj = int.from_bytes(body[4:7], 'big')
        param, = struct.unpack('>H', body[7:9])
        data = body[9:]
        self.log.append((hex(msg), vd, hex(obj), param, data.hex()))
        if msg == SET and vd == AUDIO and obj & 0xffff00 == GAIN:
            self.gain[obj & 0xff] = struct.unpack('>i', data)[0]
        elif msg == SUBSCRIBE: self.subs[(vd, obj, param)] = struct.unpack('>i', data)[0]
        elif msg == UNSUBSCRIBE: self.subs.pop((vd, obj, param), None)
        elif msg == RECALL and vd == PRESETS and obj == RECALLER: self.preset = struct.unpack('>I', data)[0]
        elif msg == SET_STRING and vd == PRESETS and obj == NAMES:
            n = data[0]
            self.names[param] = data[1:1 + n].decode('latin-1')
            return self.name_frame(param)
        elif msg == GET_STRING and vd == PRESETS and obj == NAMES: return self.name_frame(param)
        return b''

    def name_frame(self, n):
        text = self.names.get(n, '').encode('latin-1')
        return frame(SET_STRING, PRESETS, NAMES, n, bytes([len(text)]) + text)

    def meters(self, t, rng):
        out = b''
        for (vd, obj, param) in sorted(self.subs):
            ch = obj & 0xff
            level = int(-18000 + 2400 * ch + 600 * ((t * (1.3 + ch)) % 1.0) + rng.randint(-250, 250) + self.gain.get(ch, 0))
            out += frame(SET, vd, obj, param, struct.pack('>i', level))
        return out


def serve(dev, ready, stop):
    srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(('127.0.0.1', PORT)); srv.listen(1); ready.set()
    conn, _ = srv.accept(); conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1); conn.settimeout(0.02)
    rng, last = random.Random(48), 0.0
    while not stop.is_set():
        try:
            data = conn.recv(4096)
            if not data: break
            reply = dev.feed(data)
            if reply: conn.sendall(reply)
        except socket.timeout: pass
        except OSError: break
        now = time.time()
        if dev.subs and now - last >= min(dev.subs.values()) / 1000:
            last = now
            m = dev.meters(now, rng)
            try:
                if m: conn.sendall(m)
            except OSError: break
    conn.close(); srv.close()


def announce(stop):
    u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    while not stop.is_set():
        u.sendto(b'LRKS' + struct.pack('>HB', NODE, 1) + b'LX-48 Hall A\x00', ('127.0.0.1', ANNOUNCE))
        stop.wait(0.5)


def app_session():
    """What the vendor's control app sends."""
    c = socket.create_connection(('127.0.0.1', PORT)); c.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    got = []
    def read():                                                   # the app reads what the device says (and ignores it here)
        while True:
            try: d = c.recv(4096)
            except OSError: return
            if not d: return
            got.append(d)
    threading.Thread(target=read, daemon=True).start()
    send = lambda b, wait=0.03: (c.sendall(b), time.sleep(wait))
    for ch in range(1, 5): send(frame(SUBSCRIBE, AUDIO, METER + ch, 0, struct.pack('>i', 100)))
    for n in range(1, 9): send(frame(GET_STRING, PRESETS, NAMES, n))
    time.sleep(0.5)
    for v in (-600, -450, -300, -150, -75):                       # the operator pulls input 2 up
        send(frame(SET, AUDIO, GAIN + 2, 0, struct.pack('>i', v)), 0.06)
    time.sleep(0.4)
    send(frame(SET_STRING, PRESETS, NAMES, 3, bytes([7]) + b'Wedding'), 0.35)
    send(frame(SET_STRING, PRESETS, NAMES, 5, bytes([9]) + b'Sunday AM'), 0.35)
    for n in (3, 5): send(frame(GET_STRING, PRESETS, NAMES, n))
    send(frame(RECALL, PRESETS, RECALLER, 0, struct.pack('>I', 3)), 0.5)
    for ch in range(1, 5): send(frame(UNSUBSCRIBE, AUDIO, METER + ch, 0, struct.pack('>i', 0)))
    time.sleep(0.3)
    c.shutdown(socket.SHUT_WR); time.sleep(0.1); c.close()


def main(out):
    sniff = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(0x0003))
    sniff.bind(('lo', 0)); sniff.settimeout(0.2)
    packets, stop = [], threading.Event()
    def loop():
        while not stop.is_set():
            try: packets.append((time.time(), sniff.recv(65535)))
            except socket.timeout: pass
    t = threading.Thread(target=loop); t.start()
    dev, ready, quit_ = Device(), threading.Event(), threading.Event()
    threading.Thread(target=announce, args=(quit_,), daemon=True).start()
    s = threading.Thread(target=serve, args=(dev, ready, quit_)); s.start(); ready.wait()
    time.sleep(0.3)
    app_session()
    time.sleep(0.3)
    quit_.set(); s.join(); time.sleep(0.3)
    stop.set(); t.join()
    seen, kept = set(), []
    for ts, d in packets:
        # only this session: IPv4 on loopback, TCP port 2101 or UDP port 2102 (the sandbox has other loopback traffic)
        if len(d) < 38 or d[12:14] != b'\x08\x00': continue
        ihl = (d[14] & 15) * 4
        sport, dport = struct.unpack('>HH', d[14 + ihl:18 + ihl])
        if not ({sport, dport} & {PORT, ANNOUNCE}): continue
        if d in seen: continue
        seen.add(d); kept.append((ts, d))
    with open(out, 'wb') as f:
        f.write(struct.pack('<IHHiIII', 0xa1b2c3d4, 2, 4, 0, 0, 65535, 1))
        for ts, d in kept:
            f.write(struct.pack('<IIII', int(ts), int((ts % 1) * 1e6), len(d), len(d)) + d)
    print(len(kept), 'packets;', 'names now', {n: dev.names[n] for n in (3, 5)}, '; preset', dev.preset)


if __name__ == '__main__':
    main(sys.argv[1])
