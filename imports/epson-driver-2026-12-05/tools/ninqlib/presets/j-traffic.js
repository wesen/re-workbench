// Who talks to whom
// The loopback capture (curl fetching a file from python's http.server, UDP datagrams to port 47000 that come back as
// ICMP "port unreachable"), drawn by general-purpose widgets: a sequence diagram of the packets between endpoints, a
// timeline of the conversations, packet sizes over time (brush a range: the packets, the sequence and the log keep the
// packets inside it), where the bytes go (sankey), who sends to whom (matrix), a pivot you can regroup, and the packets
// as a log. Every tile reads the same rows; the links between them are options, not code.
import { ui } from 'ninq/ui'
import { src } from 'ninq/fmt'
import { capture } from 'ninq/fmt/net'

const cap = capture(src.file(ui.fixture('formats/loopback.pcap')))
const all = cap.packets().run()
const t0 = all[0].time
const ip = p => p.Ipv4 || p.Ipv6 || {}
const ports = p => p.Udp || p.Tcp || {}
const proto = p => p.Http ? 'http' : p.Tcp ? 'tcp' : p.Udp ? 'udp' : p.Icmp ? 'icmp' : p.layers[p.layers.length - 1]
const end = (host, port) => port === undefined ? host : `${host}:${port}`
const info = p => p.Http ? p.Http.start : p.Tcp ? `${p.Tcp.flags.join(',')} ${p.Tcp.payload ? p.Tcp.payload.length + ' bytes' : ''}`.trim() : p.Icmp ? `icmp ${p.Icmp.type}` : p.Udp ? `${p.Udp.length - 8} bytes` : ''
const packets = all.map(p => ({
  n: p.n, ms: +((p.time - t0) * 1000).toFixed(3), len: p.len, proto: proto(p),
  src: end(ip(p).src, ports(p).sport), dst: end(ip(p).dst, ports(p).dport), info: info(p),
  time: new Date(p.time * 1000).toISOString(),
}))
// a conversation: the packets between two endpoints, either way
const pair = p => [p.src, p.dst].sort().join(' ⇄ ')
const convos = Object.values(packets.reduce((m, p) => { const k = pair(p); (m[k] ||= { lane: k, start: p.ms, end: p.ms, n: 0, bytes: 0 }); m[k].end = p.ms; m[k].n++; m[k].bytes += p.len; return m }, {}))
// three stages: an endpoint as a sender, the protocol, an endpoint as a receiver (named apart, so the flow runs one way)
const flows = Object.values(packets.flatMap(p => [{ from: `${p.src} sends`, to: p.proto, value: p.len }, { from: p.proto, to: `to ${p.dst}`, value: p.len }])
  .reduce((m, e) => { const k = e.from + '>' + e.to; (m[k] ||= { from: e.from, to: e.to, value: 0 }).value += e.value; return m }, {}))

export default ui.bench('Who talks to whom', {
  sequence: ui.sequence({ title: 'Packets between endpoints', from: 'src', to: 'dst', at: 'ms', label: 'info', filter: { tile: 'sizes', field: 'ms' },
    doc: 'One arrow a packet, in order. Drag down the time gutter to select a stretch of time.' }).of(packets),
  conversations: ui.timeline({ title: 'Conversations over time (ms)', label: 'lane', lane: 'lane', doc: 'Each pair of endpoints: from its first packet to its last, with every packet as a tick.' })
    .of([...convos.map(c => ({ lane: c.lane, start: c.start, end: Math.max(c.end, c.start + 0.05), label: `${c.n} packets, ${c.bytes} bytes` })), ...packets.map(p => ({ lane: pair(p), at: p.ms, label: `${p.n} ${p.proto} ${p.info}` }))]),
  sizes: ui.plot({ title: 'Packet sizes over time', x: 'ms', y: 'len', mark: 'scatter', doc: 'Brush a range of time: the packets, the sequence and the log keep the packets inside it.' }).of(packets),
  packets: ui.table({ title: 'Packets', filter: { tile: 'sizes', field: 'ms' }, columns: ['n', 'ms', 'len', 'proto', 'src', 'dst', 'info'] }).of(packets),
  bytes: ui.sankey({ title: 'Where the bytes go: sender → protocol → receiver', doc: 'Bytes on the wire, by who sent them, the protocol, and who they went to.' }).of(flows),
  who: ui.matrix({ title: 'Bytes from (rows) to (columns)', rows: 'src', cols: 'dst', value: 'len', order: 'sum' }).of(packets.map(p => ({ src: p.src, dst: p.dst, len: p.len }))),
  pivot: ui.pivot({ title: 'Regroup the packets', rows: ['proto'], cols: [], value: 'len', agg: 'sum', doc: 'Add or remove fields; the grouping is kept in the state (views.pivot), and undone like the rest.' }).of(packets),
  log: ui.log({ title: 'Packets as a log', time: 'time', level: 'proto', text: 'info', filter: { tile: 'sizes', field: 'ms' } }).of(packets.map(p => ({ time: p.time, proto: p.proto, info: `${p.src} → ${p.dst}  ${p.info}`, len: p.len, ms: p.ms }))),
}).state({
  layout: {
    split: 'row', sizes: [52, 48],
    children: [
      { split: 'col', sizes: [58, 42], children: [{ tabs: ['sequence', 'conversations'], active: 'sequence' }, { tabs: ['packets', 'log'], active: 'packets' }] },
      { split: 'col', sizes: [38, 62], children: [{ tabs: ['sizes'], active: 'sizes' }, { tabs: ['bytes', 'who', 'pivot'], active: 'bytes' }] },
    ],
  },
})
