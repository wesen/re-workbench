#!/usr/bin/env python3
"""Run one of the original capture scripts (tests/fixtures/ninq/captures/*.py) without CAP_NET_RAW.

The scripts sniff loopback with an AF_PACKET raw socket, which needs root or CAP_NET_RAW. This shim runs the
script unchanged, with socket.socket patched so that an AF_PACKET socket is backed by `dumpcap -i lo` (which has
the capability through its file caps for members of the wireshark group). A BPF filter keeps only the script's
own ports, so other loopback traffic on this machine never reaches the fixture.

    python3 tools/golden/afpacket_shim.py --filter "port 8000 or port 47000" capture.py OUT.pcap
    python3 tools/golden/afpacket_shim.py --filter "port 2101 or port 2102" dsp.py OUT.pcap

Differences from a real AF_PACKET socket: each loopback packet is seen once instead of twice (the scripts drop
duplicates anyway), and timestamps are the capture's, not time.time() at recv.
"""
from __future__ import annotations

import argparse
import queue
import runpy
import socket
import struct
import subprocess
import sys
import threading

_real_socket = socket.socket


class DumpcapSocket:
    def __init__(self, bpf):
        self.bpf, self.proc, self.q, self.timeout = bpf, None, queue.Queue(), None

    def bind(self, addr):
        iface = addr[0]
        self.proc = subprocess.Popen(['dumpcap', '-q', '-i', iface, '-P', '-f', self.bpf, '-w', '-'],
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        ready = threading.Event()

        def watch_stderr():
            for line in self.proc.stderr:
                if b'Capturing on' in line: ready.set()
            ready.set()

        def read_stdout():
            f = self.proc.stdout
            head = f.read(24)
            if len(head) < 24: return
            endian = '<' if head[:4] == b'\xd4\xc3\xb2\xa1' else '>'
            while True:
                rec = f.read(16)
                if len(rec) < 16: return
                _sec, _usec, incl, _orig = struct.unpack(endian + 'IIII', rec)
                self.q.put(f.read(incl))

        threading.Thread(target=watch_stderr, daemon=True).start()
        threading.Thread(target=read_stdout, daemon=True).start()
        if not ready.wait(10): raise RuntimeError('dumpcap did not start')

    def settimeout(self, t): self.timeout = t

    def recv(self, n):
        try: return self.q.get(timeout=self.timeout)[:n]
        except queue.Empty: raise socket.timeout('timed out') from None

    def close(self):
        if self.proc and self.proc.poll() is None: self.proc.terminate()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--filter', required=True, help='BPF capture filter (the script\'s ports)')
    ap.add_argument('script')
    ap.add_argument('args', nargs=argparse.REMAINDER)
    a = ap.parse_args()
    shims = []

    def patched(family=-1, type=-1, proto=-1, fileno=None):
        if family == getattr(socket, 'AF_PACKET', None):
            s = DumpcapSocket(a.filter); shims.append(s); return s
        return _real_socket(family, type, proto, fileno)

    socket.socket = patched
    sys.argv = [a.script, *a.args]
    try:
        runpy.run_path(a.script, run_name='__main__')
    finally:
        for s in shims: s.close()


if __name__ == '__main__':
    main()
