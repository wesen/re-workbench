// A packet capture, layer by layer
// Real loopback traffic (curl fetching a file from python's http.server, and UDP datagrams of a small sensor format)
// decoded through ninq/fmt/net: Ethernet, IPv4 (header checksums checked), UDP, TCP. A grammar of your own joins in
// through a table: here Telemetry, on UDP port 47000, written in this script. TCP segments are joined back into the
// bytes each side sent, and decoded as HTTP. Click a packet to see all its layers.
import { ui } from 'ninq/ui'
import { struct, magic, u16, u8, i16, enumOf, choice, src, decode } from 'ninq/fmt'
import { capture, eth, http, tables } from 'ninq/fmt/net'

const Telemetry = struct('Telemetry', {
  magic: magic('TM').doc('Every datagram starts with TM.'),
  seq: u16.doc('Counts up from 0.'),
  kind: enumOf(u8, { temp: 1, volts: 2 }),
  value: choice(r => r.kind, { temp: i16.scale(0.01).units('°C'), volts: u16.scale(0.001).units('V') }).doc('The reading, scaled by kind.'),
}).endian('be').doc({ summary: 'Our sensor datagrams, on UDP port 47000.', see: ['Udp'] })
tables.udpPort.add(47000, Telemetry)

const cap = capture(src.file(ui.fixture('formats/loopback.pcap')))
const packets = cap.packets()
const ip = p => p.Ipv4 || p.Ipv6 || {}
const ports = p => p.Udp || p.Tcp || {}
const info = p => p.Http ? p.Http.start : p.Telemetry ? `${p.Telemetry.kind} ${p.Telemetry.value}` : p.Tcp ? p.Tcp.flags.join(',') : p.Icmp ? `icmp ${p.Icmp.type}` : ''
const tcp = () => cap.conversations(c => c.proto === 'tcp').first()

export default ui.bench('A packet capture, layer by layer', {
  packets: packets.select(p => ({ n: p.n, len: p.len, layers: p.layers.slice(1).join(' / '), src: `${ip(p).src}:${ports(p).sport ?? ''}`, dst: `${ip(p).dst}:${ports(p).dport ?? ''}`, info: info(p), issues: p.issues }))
    .as(ui.table({ title: 'Packets', doc: 'One row per packet; click one for its layers.' })),
  packet: s => {
    const row = s.selection.packets
    const n = row && row.n ? row.n : 1
    return decode(cap.packets().at(n - 1).bytes(), eth).as(ui.tree({ title: `Packet ${n}: layers`, open: 4 }))
  },
  bytes: s => {
    const row = s.selection.packets
    const n = row && row.n ? row.n : 1
    return decode(cap.packets().at(n - 1).bytes(), eth).as(ui.hex({ title: `Packet ${n}: bytes`, follow: 'packet' }))
  },
  telemetry: packets.where(p => p.has(Telemetry)).select(p => ({ seq: p.Telemetry.seq, kind: p.Telemetry.kind, value: p.Telemetry.value }))
    .as(ui.table({ title: 'Telemetry (our grammar)' })),
  conversations: cap.conversations().as(ui.table({ title: 'Conversations', doc: 'TCP connections and UDP flows; for TCP, segments are joined back into what each side sent.' })),
  request: decode(tcp().sent('client'), http).as(ui.tree({ title: 'HTTP request (client → server)', open: 3 })),
  response: decode(tcp().sent('server'), http).as(ui.tree({ title: 'HTTP response (server → client)', open: 2 })),
  docs: ui.docs({ title: 'Telemetry: documentation' }).of(Telemetry),
}).state({
  layout: {
    split: 'row', sizes: [46, 30, 24],
    children: [
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['packets'], active: 'packets' }, { tabs: ['telemetry', 'conversations', 'docs'], active: 'telemetry' }] },
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['packet'], active: 'packet' }, { tabs: ['bytes'], active: 'bytes' }] },
      { tabs: ['request', 'response'], active: 'request' },
    ],
  },
})
