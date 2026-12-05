'use strict'
/* ninq/fmt/formats and ninq/fmt/net: grammars for real formats, written with ninq/fmt itself (so they decode, document
 * and export like any grammar of yours), and the sources that aren't plain byte files: Intel HEX, S-records, captures.
 */
;(function (global) {
  const F = global.__fmt
  const { FMT, fail, hex, toHex, asBytes, text, unb64, Source, Stream, decode, didYouMean, isPlainObject, concat } = F
  const { u8, u16, u24, u32, u64, i8, i16, i32, i64, struct, fields, array, choice, table, at, ptr, sub, when, computed, bytes, str, cstr,
    magic, pad, align, rest, enumOf, flagsOf, bits, crc32, crc16, zlib, deflate, src, component, transform, inflate } = FMT

  // more checksums, for the formats here
  const Algo = Object.getPrototypeOf(FMT.sum8()).constructor
  const inet16 = () => new Algo('internet checksum (RFC 1071)', b => {
    let s = 0
    for (let i = 0; i < b.length; i += 2) s += (b[i] << 8) | (b[i + 1] || 0)
    while (s > 0xffff) s = (s & 0xffff) + (s >>> 16)
    return (~s) & 0xffff
  }, 16)
  const twos8 = () => new Algo("two's complement of the byte sum", b => (-b.reduce((a, x) => a + x, 0)) & 255, 8)
  const ones8 = () => new Algo("one's complement of the byte sum", b => (~b.reduce((a, x) => a + x, 0)) & 255, 8)
  Object.assign(FMT, { inet16, twos8, ones8, concat })

  // --- ELF ---------------------------------------------------------------------------------------------------------
  const E = r => r.$root.ident.data
  const word = choice(r => r.$root.ident.cls, { elf32: u32, elf64: u64 }).doc('An address or size: 4 bytes in ELF32, 8 in ELF64.')
  const MACHINES = { none: 0, sparc: 2, x86: 3, mips: 8, ppc: 20, ppc64: 21, s390: 22, arm: 40, superh: 42, ia64: 50, x86_64: 62, avr: 83, msp430: 105, aarch64: 183, riscv: 243, loongarch: 258 }
  const ElfIdent = struct('ElfIdent', {
    magic: magic([0x7f, 0x45, 0x4c, 0x46]).doc('0x7f then ELF.'),
    cls: enumOf(u8, { elf32: 1, elf64: 2 }).doc({ summary: 'The word size: it decides the size of every address and offset below.' }),
    data: enumOf(u8, { le: 1, be: 2 }).doc('The byte order of everything after the identification.'),
    version: u8.expect(1),
    osabi: enumOf(u8, { sysv: 0, hpux: 1, netbsd: 2, linux: 3, solaris: 6, freebsd: 9, openbsd: 12, arm: 97, standalone: 255 }),
    abiVersion: u8,
    reserved: pad(7),
  }).doc({ summary: 'e_ident: the 16 bytes every ELF file starts with.', spec: 'System V ABI, 4.1' })
  const ElfHeader = struct('ElfHeader', {
    type: enumOf(u16, { none: 0, rel: 1, exec: 2, dyn: 3, core: 4 }).doc('What the file is: dyn for shared objects and position-independent executables.'),
    machine: enumOf(u16, MACHINES).doc('The instruction set.'),
    version: u32,
    entry: word.hex().doc('Where execution starts (a virtual address).'),
    phoff: word.hex().doc('Where the program headers are, as a file offset.'),
    shoff: word.hex().doc('Where the section headers are, as a file offset.'),
    flags: u32.hex(),
    ehsize: u16, phentsize: u16, phnum: u16.doc('How many program headers.'), shentsize: u16, shnum: u16.doc('How many section headers.'),
    shstrndx: u16.doc('Which section holds the section names.'),
  }).endian(E).doc({ summary: 'The rest of the ELF header: what kind of file, for which machine, and where the tables are.', spec: 'System V ABI, 4.1' })
  const PT = { null: 0, load: 1, dynamic: 2, interp: 3, note: 4, shlib: 5, phdr: 6, tls: 7, gnu_eh_frame: 0x6474e550, gnu_stack: 0x6474e551, gnu_relro: 0x6474e552, gnu_property: 0x6474e553 }
  const PF = { x: 1, w: 2, r: 4 }
  const Phdr64 = struct('Phdr64', { type: enumOf(u32, PT), flags: flagsOf(u32, PF), offset: u64.hex(), vaddr: u64.hex(), paddr: u64.hex(), filesz: u64.hex(), memsz: u64.hex(), align: u64.hex() }).endian(E)
  const Phdr32 = struct('Phdr32', { type: enumOf(u32, PT), offset: u32.hex(), vaddr: u32.hex(), paddr: u32.hex(), filesz: u32.hex(), memsz: u32.hex(), flags: flagsOf(u32, PF), align: u32.hex() }).endian(E)
  const Phdr = choice(r => r.$root.ident.cls, { elf64: Phdr64, elf32: Phdr32 }).doc('A program header: a segment the loader maps.')
  const SHT = { null: 0, progbits: 1, symtab: 2, strtab: 3, rela: 4, hash: 5, dynamic: 6, note: 7, nobits: 8, rel: 9, dynsym: 11, init_array: 14, fini_array: 15, gnu_hash: 0x6ffffff6, gnu_verdef: 0x6ffffffd, gnu_verneed: 0x6ffffffe, gnu_versym: 0x6fffffff }
  const SHF = { write: 1, alloc: 2, exec: 4, merge: 0x10, strings: 0x20, info_link: 0x40, link_order: 0x80, group: 0x200, tls: 0x400 }
  const ShdrFields = fields({
    nameAt: u32.doc('Where the name is in the section-name table.'),
    type: enumOf(u32, SHT),
    flags: flagsOf(word, SHF),
    addr: word.hex(), offset: word.hex(), size: word.hex(),
    link: u32.doc('Another section this one refers to (for symbol tables: their string table).'), info: u32,
    addralign: word, entsize: word,
  })
  const Shdr = struct('Shdr', ShdrFields).endian(E).doc('A section header, without its name.')
  const Section = struct('Section', {
    ...ShdrFields,
    name: at(r => r.$root.shstr.offset + r.nameAt, cstr()).doc('The name, read from the section-name table.'),
  }).endian(E).doc({ summary: 'A section header, with its name.', see: ['Shdr'] })
  const STB = { local: 0, global: 1, weak: 2, gnu_unique: 10 }, STT = { notype: 0, object: 1, func: 2, section: 3, file: 4, common: 5, tls: 6, gnu_ifunc: 10 }
  const symInfo = bits(u8, { bind: 4, type: 4 })
  const symName = table => at(r => r.$root[table] + r.nameAt, cstr())
  const Sym = (strtab) => choice(r => r.$root.ident.cls, {
    elf64: struct('Sym64', { nameAt: u32, info: symInfo, other: u8, shndx: u16, value: u64.hex(), size: u64, name: symName(strtab) }).endian(E),
    elf32: struct('Sym32', { nameAt: u32, value: u32.hex(), size: u32, info: symInfo, other: u8, shndx: u16, name: symName(strtab) }).endian(E),
  }).doc('A symbol: a name, where it is, and what it is.')
  const sectionOf = (r, type) => r.sections.find(s => s.type === type)
  const Elf = struct('Elf', {
    ident: ElfIdent,
    header: ElfHeader,
    shstr: when(r => r.header.shnum > 0, at(r => r.header.shoff + r.header.shstrndx * r.header.shentsize, Shdr)).hidden(),
    segments: at(r => r.header.phoff, array(Phdr).count(r => r.header.phnum)).doc('The program headers: what the loader maps, and where.'),
    sections: at(r => r.header.shoff, array(Section).count(r => r.header.shnum)).doc('The section headers, with their names.'),
    dynstr: computed(r => { const s = sectionOf(r, 'dynsym'); return s ? r.sections[s.link].offset : null }).hidden(),
    strtab: computed(r => { const s = sectionOf(r, 'symtab'); return s ? r.sections[s.link].offset : null }).hidden(),
    dynsyms: when(r => !!sectionOf(r, 'dynsym'), at(r => sectionOf(r, 'dynsym').offset, array(Sym('dynstr')).count(r => { const s = sectionOf(r, 'dynsym'); return Math.floor(s.size / s.entsize) }))).doc('The dynamic symbols (.dynsym).'),
    symbols: when(r => !!sectionOf(r, 'symtab'), at(r => sectionOf(r, 'symtab').offset, array(Sym('strtab')).count(r => { const s = sectionOf(r, 'symtab'); return Math.floor(s.size / s.entsize) }))).doc('The full symbol table (.symtab), when the file isn\'t stripped.'),
  }).doc({ summary: 'An ELF file: header, program headers, section headers with names, and symbols.', spec: 'System V ABI, gABI 4.1 and the ELF-64 Object File Format', see: ['ElfIdent', 'ElfHeader', 'Section'] })

  // --- PNG ------------------------------------------------------------------------------------------------------------
  const COLOR = { gray: 0, rgb: 2, palette: 3, grayAlpha: 4, rgba: 6 }
  const Ihdr = struct('Ihdr', {
    width: u32.units('pixels'), height: u32.units('pixels'),
    bitDepth: u8.doc('Bits per sample (or per palette index).'),
    colorType: enumOf(u8, COLOR),
    compression: u8.expect(0), filter: u8.expect(0),
    interlace: enumOf(u8, { none: 0, adam7: 1 }),
  }).doc('The image header: size, depth and color type.')
  const Text = struct('Text', { keyword: cstr('latin1'), text: str('latin1') }).doc('Latin-1 text: a keyword, then the text.')
  const Phys = struct('Phys', { x: u32.units('pixels per unit'), y: u32.units('pixels per unit'), unit: enumOf(u8, { unknown: 0, meter: 1 }) })
  const Chunk = struct('PngChunk', {
    length: u32.doc('The size of data.'),
    type: str(4).doc({ summary: 'The chunk type. A lowercase first letter means a reader may skip it.', see: ['Ihdr', 'Text'] }),
    data: choice(r => r.type, { IHDR: Ihdr, tEXt: Text, pHYs: Phys, gAMA: u32.doc('Gamma × 100000.'), default: bytes() }).size(r => r.length),
    crc: u32.hex().check(crc32().over('type', 'data')).doc('CRC-32 of the type and the data.'),
  }).endian('be').doc({ summary: 'A PNG chunk: length, type, data, CRC.', spec: 'PNG (Third Edition), 5.3' })
  const CHANNELS = { gray: 1, rgb: 3, palette: 1, grayAlpha: 2, rgba: 4 }
  const Png = struct('Png', {
    signature: magic([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunks: array(Chunk).until(r => r.$last.type === 'IEND'),
    image: computed(r => {
      const h = r.chunks[0].data
      const idat = concat(r.chunks.filter(c => c.type === 'IDAT').map(c => c.data))
      const pixels = idat.length ? zlib().decode(idat) : new Uint8Array(0)
      const row = Math.ceil(h.width * h.bitDepth * (CHANNELS[h.colorType] || 1) / 8)
      return { compressed: idat.length, inflated: pixels.length, expected: h.interlace === 'none' ? h.height * (1 + row) : null, filters: h.interlace === 'none' ? [...new Set(Array.from({ length: Math.min(h.height, 4096) }, (_, y) => pixels[y * (1 + row)]))].sort() : null }
    }).doc('IDAT joined and inflated: its size should be height × (1 + bytes per row), each row starting with a filter type.'),
  }).doc({ summary: 'A PNG image: the signature, then chunks until IEND.', see: ['PngChunk'] })

  // --- gzip -----------------------------------------------------------------------------------------------------------
  const Gzip = struct('Gzip', {
    magic: magic([0x1f, 0x8b]),
    method: enumOf(u8, { deflate: 8 }),
    flags: flagsOf(u8, { text: 1, hcrc: 2, extra: 4, name: 8, comment: 16 }),
    mtime: u32.unix(),
    xfl: u8, os: enumOf(u8, { fat: 0, amiga: 1, unix: 3, macos: 7, ntfs: 11, unknown: 255 }),
    extra: when(r => r.flags.includes('extra'), struct('GzipExtra', { len: u16, data: bytes(r => r.len) })),
    name: when(r => r.flags.includes('name'), cstr('latin1')).doc('The original file name.'),
    comment: when(r => r.flags.includes('comment'), cstr('latin1')),
    hcrc: when(r => r.flags.includes('hcrc'), u16),
    body: inflate('deflate').doc('The compressed data: a deflate stream, which says where it ends. Its value is the data inflated.'),
    crc: u32.hex().check(crc32().over('body')).doc('CRC-32 of the uncompressed data.'),
    isize: u32.valid((v, r) => v === r.body.length % 2 ** 32).doc('The uncompressed size, modulo 2³².'),
  }).endian('le').doc({ summary: 'A gzip file (one member).', spec: 'RFC 1952' })

  // --- ZIP ------------------------------------------------------------------------------------------------------------
  const METHOD = { stored: 0, shrunk: 1, deflate: 8, deflate64: 9, bzip2: 12, lzma: 14, zstd: 93, xz: 95 }
  const ZFLAGS = { encrypted: 1, descriptor: 8, strong: 64, utf8: 0x800 }
  const LocalHead = struct('ZipLocal', {
    sig: magic('PK\x03\x04'), version: u16, flags: flagsOf(u16, ZFLAGS), method: enumOf(u16, METHOD), modified: u32.dos(),
    crc: u32.hex(), csize: u32, usize: u32, nameLen: u16, extraLen: u16,
    name: str(r => r.nameLen, 'utf8'), extra: bytes(r => r.extraLen),
  }).endian('le').doc('A local file header: it comes right before each file\'s data.')
  const unzip = r => r.method === 'deflate' ? deflate() : r.method === 'bzip2' ? FMT.bz2() : null
  const Central = struct('ZipEntry', {
    sig: magic('PK\x01\x02'), made: u16, needed: u16, flags: flagsOf(u16, ZFLAGS), method: enumOf(u16, METHOD),
    modified: u32.dos(), crc: u32.hex().check(crc32().over('data')).doc('CRC-32 of the uncompressed data (checked here by inflating it).'),
    csize: u32.doc('Compressed size.'), usize: u32.doc('Uncompressed size.'),
    nameLen: u16, extraLen: u16, commentLen: u16, disk: u16, internal: u16, external: u32.hex(),
    localAt: u32.hex().doc('Where its local header is.'),
    name: str(r => r.nameLen, 'utf8'), extra: bytes(r => r.extraLen), comment: str(r => r.commentLen, 'utf8'),
    local: at(r => r.localAt, LocalHead),
    data: at(r => r.localAt + 30 + r.local.nameLen + r.local.extraLen, sub(r => r.csize).via(unzip)).doc('The file\'s data, inflated.'),
  }).endian('le').doc({ summary: 'A central directory entry: one per file in the archive.', see: ['ZipLocal'] })
  const Eocd = struct('ZipEnd', {
    sig: magic('PK\x05\x06'), disk: u16, cdDisk: u16, entriesHere: u16, entries: u16.doc('How many files.'),
    cdSize: u32, cdOffset: u32.hex().doc('Where the central directory starts.'), commentLen: u16, comment: str(r => r.commentLen, 'utf8'),
  }).endian('le').doc('The end of central directory record, found by searching backwards from the end.')
  const Zip = struct('Zip', {
    end: at(r => r.$io.find('PK\x05\x06', { backwards: true }), Eocd),
    entries: at(r => r.end.cdOffset, array(Central).count(r => r.end.entries)),
  }).doc({ summary: 'A ZIP archive, read the way unzip reads it: from the central directory at the end.', spec: 'PKWARE APPNOTE 6.3' })

  // --- packet captures --------------------------------------------------------------------------------------------------
  const LINK = { null: 0, ethernet: 1, raw: 101, loop: 108, linux_sll: 113, ieee802_11: 105 }
  const PcapRecord = struct('PcapRecord', {
    sec: u32, usec: u32, incl: u32.doc('Bytes captured.'), orig: u32.doc('Bytes on the wire.'),
    data: bytes(r => r.incl),
  }).doc('One captured packet.')
  const Pcap = struct('Pcap', {
    magic: bytes(4).doc('a1 b2 c3 d4 (or swapped): says the byte order, and microsecond or nanosecond times.'),
    body: struct('PcapBody', {
      major: u16, minor: u16, zone: i32, sigfigs: u32, snaplen: u32, link: enumOf(u32, LINK),
      packets: array(PcapRecord).untilEnd(),
    }).endian(r => r.magic[0] === 0xd4 || r.magic[0] === 0x4d ? 'le' : 'be'),
  }).doc({ summary: 'A pcap capture (libpcap format).', spec: 'draft-ietf-opsawg-pcap' })
  const PcapngBlock = struct('PcapngBlock', {
    type: enumOf(u32, { shb: 0x0a0d0d0a, idb: 1, spb: 3, nrb: 4, isb: 5, epb: 6, dsb: 10 }),
    len: u32,
    body: choice(r => r.type, {
      epb: struct('Epb', { iface: u32, tsHigh: u32, tsLow: u32, incl: u32, orig: u32, data: bytes(r => r.incl), pad: align(4), options: rest() }),
      idb: struct('Idb', { link: enumOf(u16, LINK), reserved: u16, snaplen: u32, options: rest() }),
      shb: struct('Shb', { byteOrder: u32.hex(), major: u16, minor: u16, sectionLength: i64, options: rest() }),
      default: bytes(),
    }).size(r => r.len - 12),
    len2: u32.valid((v, r) => v === r.len),
  }).doc('A pcapng block.')
  const Pcapng = struct('Pcapng', { blocks: array(PcapngBlock).untilEnd() }).endian('le').doc({ summary: 'A pcapng capture (little-endian sections).', spec: 'draft-ietf-opsawg-pcapng' })

  // --- network layers (tables: add your protocols to them) ---------------------------------------------------------------
  const ETHERTYPE = { ipv4: 0x0800, arp: 0x0806, vlan: 0x8100, ipv6: 0x86dd }
  const ethTable = table('ethertype', r => r.type, { default: bytes() })
  const ipTable = table('ip.proto', r => r.proto, { default: bytes() })
  const udpTable = table('udp.port', r => [r.dport, r.sport], { default: bytes() })
  const tcpTable = table('tcp.port', r => [r.dport, r.sport], { default: bytes() })
  const mac = bytes(6).mac()
  const eth = struct('Ethernet', {
    dst: mac, src: mac,
    type: enumOf(u16, ETHERTYPE).doc('What the payload is: a key of the ethertype table.'),
    payload: ethTable,
  }).endian('be').doc({ summary: 'An Ethernet II frame.', spec: 'IEEE 802.3' })
  const arp = struct('Arp', { htype: u16, ptype: u16.hex(), hlen: u8, plen: u8, op: enumOf(u16, { request: 1, reply: 2 }), sha: mac, spa: u32.ipv4(), tha: mac, tpa: u32.ipv4() }).endian('be')
  const ipv4 = struct('Ipv4', {
    vihl: bits(u8, { version: 4, ihl: 4 }).doc('Version (4) and the header length in 32-bit words.'),
    tos: u8, totalLength: u16, id: u16.hex(),
    frag: bits(u16, { reserved: 1, dontFragment: 1, moreFragments: 1, offset: 13 }),
    ttl: u8, proto: enumOf(u8, { icmp: 1, igmp: 2, tcp: 6, udp: 17, ipv6: 41, gre: 47, esp: 50, icmpv6: 58, sctp: 132 }),
    checksum: u16.hex().check(inet16().over('vihl', 'tos', 'totalLength', 'id', 'frag', 'ttl', 'proto', 'src', 'dst', 'options')).doc('The internet checksum of the header (with this field taken as zero).'),
    src: u32.ipv4(), dst: u32.ipv4(),
    options: bytes(r => r.vihl.ihl * 4 - 20),
    payload: ipTable.size(r => r.totalLength - r.vihl.ihl * 4),
  }).endian('be').doc({ summary: 'An IPv4 packet.', spec: 'RFC 791' })
  const ipv6 = struct('Ipv6', {
    head: bits(u32, { version: 4, trafficClass: 8, flow: 20 }), payloadLength: u16, proto: enumOf(u8, { tcp: 6, udp: 17, icmpv6: 58, hopByHop: 0 }), hops: u8,
    src: bytes(16).show(b => Array.from({ length: 8 }, (_, i) => ((b[2 * i] << 8) | b[2 * i + 1]).toString(16)).join(':')), dst: bytes(16).show(b => Array.from({ length: 8 }, (_, i) => ((b[2 * i] << 8) | b[2 * i + 1]).toString(16)).join(':')),
    payload: ipTable.size(r => r.payloadLength),
  }).endian('be').doc({ summary: 'An IPv6 packet (extension headers are not followed).', spec: 'RFC 8200' })
  const icmp = struct('Icmp', { type: enumOf(u8, { echoReply: 0, unreachable: 3, echo: 8, timeExceeded: 11 }), code: u8, checksum: u16.hex(), rest: rest() }).endian('be')
  const udp = struct('Udp', {
    sport: u16, dport: u16, length: u16.doc('Header and payload.'), checksum: u16.hex(),
    payload: udpTable.size(r => r.length - 8),
  }).endian('be').doc({ summary: 'A UDP datagram. Its payload is looked up by port in the udp.port table.', spec: 'RFC 768' })
  const TCPF = ['ns', 'cwr', 'ece', 'urg', 'ack', 'psh', 'rst', 'syn', 'fin']
  const tcp = struct('Tcp', {
    sport: u16, dport: u16, seq: u32, ack: u32,
    hdr: bits(u16, { offset: 4, reserved: 3, flags: 9 }).doc('The header length in 32-bit words, and the flags.'),
    flags: computed(r => TCPF.filter((f, i) => r.hdr.flags & (1 << (8 - i)))),
    window: u16, checksum: u16.hex(), urgent: u16,
    options: bytes(r => r.hdr.offset * 4 - 20),
    payload: when(r => r.$remaining > 0, tcpTable),
  }).endian('be').doc({ summary: 'A TCP segment. Its payload is looked up by port in the tcp.port table; FMT streams() puts segments back together.', spec: 'RFC 9293' })
  const http = struct('Http', {
    start: str.until('\r\n').doc('The request line (GET / HTTP/1.1) or the status line (HTTP/1.1 200 OK).'),
    headers: array(str.until('\r\n')).until(r => r.$last === ''),
    body: rest(),
  }).doc({ summary: 'An HTTP/1.x message: the start line, headers, then the body.', spec: 'RFC 9112' })
  ethTable.add('ipv4', ipv4).add('ipv6', ipv6).add('arp', arp)
  ipTable.add('udp', udp).add('tcp', tcp).add('icmp', icmp)
  // HTTP on its usual ports, for segments that start a message (the rest of a body is just bytes; streams() joins them)
  const HTTP_PORTS = [80, 8000, 8080, 8008]
  tcpTable.add((ports, r) => ports.some(p => HTTP_PORTS.includes(p)) && /^(GET|POST|PUT|HEAD|DELETE|OPTIONS|PATCH|CONNECT|HTTP\/1)/.test(text(r.$io.peek(8), 'latin1')), http, { doc: 'HTTP/1.x on ports 80, 8000, 8080, 8008' })

  // a packet, decoded through the layers: { time, len, layers, ipv4: {…}, udp: {…}, … }
  // the layers of a packet: each named struct reached through payload fields (yours too, once a table points at it)
  function layered(node, out) {
    node = F.force(node)
    if (!node) return out
    const t = node.t
    if (node.k === 'struct') {
      if (t && t.name) {
        const v = {}
        for (const [k, x] of Object.entries(node.v)) if (k !== 'payload') v[k] = x
        out[t.name] = v
        out.layers.push(t.name)
      }
      const p = (node.c || []).find(c => c.n === 'payload')
      if (p) layered(p, out)
      return out
    }
    for (const c of node.c || []) layered(c, out)
    return out
  }
  function capture(source) {
    source = source && source.__fmt_source ? source : src.file(source)
    const records = () => {
      const data = source.data()
      const m = toHex(data.subarray(0, 4))
      if (m === '0a0d0d0a') {
        const blocks = decode(source, Pcapng).blocks.run()
        let link = 'ethernet'
        const out = []
        for (const b of blocks) {
          if (b.type === 'idb') link = b.body.link
          if (b.type === 'epb') out.push({ time: (b.body.tsHigh * 2 ** 32 + b.body.tsLow) / 1e6, len: b.body.orig, data: b.body.data, link })
        }
        return out
      }
      if (!['a1b2c3d4', 'd4c3b2a1', 'a1b23c4d', '4d3cb2a1'].includes(m)) fail(`${source.desc} is not a pcap or pcapng capture (it starts with ${toHex(data.subarray(0, 4), ' ')}).`)
      const nano = m === 'a1b23c4d' || m === '4d3cb2a1'
      const body = decode(source, Pcap).body.run()
      return body.packets.map(p => ({ time: p.sec + p.usec / (nano ? 1e9 : 1e6), len: p.orig, data: p.data, link: body.link }))
    }
    let cache = null
    const all = () => cache || (cache = records())
    let decoded = null
    const packetsOf = () => decoded || (decoded = all().map((p, i) => packet({ n: i + 1, time: p.time, len: p.len, link: p.link }, p.data, eth)))
    const api = {
      __fmt_capture: true,
      // every packet: { n, time, len, layers, Ethernet, Ipv4, Tcp, … } with has(G), layer(G) and bytes()
      packets(grammar) {
        if (grammar === undefined || grammar === eth) return F.query(() => packetsOf())
        if (!grammar.__fmt_comp) fail('cap.packets(grammar?): the grammar of a whole packet (eth by default).')
        return F.query(() => all().map((p, i) => packet({ n: i + 1, time: p.time, len: p.len, link: p.link }, p.data, grammar)))
      },
      // TCP connections and UDP flows, each with sent(side), segments() and messages(grammar, { framing })
      conversations(filter) { return F.query(() => conversationsOf(packetsOf(), filter)) },
    }
    return new Proxy(api, {
      get(t, k) {
        if (typeof k === 'symbol' || k in t) return t[k]
        if (k === 'then' || k === 'toJSON' || k.startsWith('__')) return undefined
        fail(`A capture has no ${k}.${k === 'streams' ? ' Use conversations(): TCP connections and UDP flows.' : F.didYouMean(k, Object.keys(t))}`, 'It has: packets(grammar?), conversations(filter?).')
      },
    })
  }
  // a packet: its layers by name, and methods (not columns) for what's not a value
  const PACKET_BYTES = new WeakMap()
  class Packet {
    get __fmt_row() { return true }
    has(g) { return this.layers.includes(typeof g === 'string' ? g : g.name) }
    layer(g) { return this[typeof g === 'string' ? g : g.name] }
    bytes() { return src.bytes(PACKET_BYTES.get(this), { name: `packet ${this.n}` }) }
  }
  function packet(head, data, grammar) {
    const r = decode(src.bytes(data), grammar)
    const res = (r.__self || r).result()
    const out = layered(res.node, { layers: [] })
    const p = Object.assign(new Packet(), head, { layers: out.layers }, out, { issues: res.ctx.issues.length })
    PACKET_BYTES.set(p, data)
    return p
  }
  // a conversation: two endpoints, the packets between them, and what each side sent
  const CONV = new WeakMap()
  class Conversation {
    get __fmt_row() { return true }
    // all the bytes one side sent, in order (TCP: by sequence number, retransmissions dropped; UDP: datagrams in a row)
    sent(side) { const c = CONV.get(this); return src.bytes(concat(c.parts(sideOf(side)).map(x => x.raw)), { name: `${side === 'client' ? this.client : this.server} → ${side === 'client' ? this.server : this.client}` }) }
    // each segment (or datagram) with data, as captured: { time, n, side, size, data }
    segments() { const c = CONV.get(this); return c.order.map(x => ({ time: x.time, n: x.n, side: x.side, size: x.raw.length, data: src.bytes(x.raw, { name: `packet ${x.n}` }) })) }
    // the messages both sides sent, in time order: each side's bytes cut with the grammar (and framing), each message
    // timed by the segment its first byte came in: { time, ms, side, n, at, size, part, ok, …fields, issue }
    messages(grammar, o = {}) {
      if (grammar && !grammar.__fmt_comp && F.isPlainObject(grammar)) { o = grammar; grammar = null }
      const c = CONV.get(this), conv = this
      return F.query(() => {
        const rows = []
        for (const side of ['client', 'server']) {
          const parts = c.parts(side)
          let off = 0
          const spans = parts.map(x => { const sp = { from: off, to: off + x.raw.length, time: x.time, n: x.n }; off += x.raw.length; return sp })
          const timeAt = at => (spans.find(sp => at >= sp.from && at < sp.to) || spans[spans.length - 1] || { time: c.t0, n: null })
          let found
          if (this.proto === 'udp' && !o.framing) {
            found = []
            for (const sp of spans) { const r = F.framesOf(concat(parts.map(x => x.raw)).subarray(sp.from, sp.to), grammar || bytes(), { ...o, max: 1 }, sp.from)[0]; if (r) found.push(r) }
          } else found = F.framesOf(concat(parts.map(x => x.raw)), grammar || bytes(), o, 0)
          for (const r of found) { const t = timeAt(r.at); rows.push({ time: t.time, ms: Math.round((t.time - c.t0) * 1e4) / 10, side, packet: t.n, ...r }) }
        }
        return rows.sort((a, b) => a.time - b.time || (a.side === b.side ? a.at - b.at : 0)).map((r, i) => ({ ...r, n: i + 1 }))
      })
    }
  }
  const sideOf = side => { if (side !== 'client' && side !== 'server') fail(`A side is 'client' or 'server', not ${JSON.stringify(side)}.`); return side }
  function conversationsOf(packets, filter) {
    const conns = new Map()
    for (const p of packets) {
      const ip = p.Ipv4 || p.Ipv6
      const l4 = p.Tcp ? 'tcp' : p.Udp ? 'udp' : null
      if (!ip || !l4) continue
      const t = p.Tcp || p.Udp
      const a = `${ip.src}:${t.sport}`, b = `${ip.dst}:${t.dport}`
      const key = l4 + ' ' + [a, b].sort().join(' ↔ ')
      if (!conns.has(key)) conns.set(key, { proto: l4, client: a, server: b, seen: false, segs: {}, order: [], packets: 0, start: p.time, end: p.time })
      const c = conns.get(key)
      c.packets++; c.end = p.time
      if (l4 === 'tcp' && t.flags.includes('syn') && !t.flags.includes('ack') && !c.seen) { c.client = a; c.server = b; c.seen = true }
      const raw = l4 === 'tcp' ? tcpPayload(p) : udpPayload(p)
      if (!raw.length) continue
      const list = (c.segs[a] = c.segs[a] || [])
      if (l4 === 'tcp' && list.some(x => x.seq === t.seq)) continue        // a retransmission
      const item = { seq: l4 === 'tcp' ? t.seq : list.length, raw, time: p.time, n: p.n, from: a }
      list.push(item); c.order.push(item)
    }
    const out = []
    for (const c of conns.values()) {
      const conv = Object.assign(new Conversation(), { proto: c.proto, client: c.client, server: c.server, packets: c.packets, start: new Date(c.start * 1000).toISOString(), seconds: Math.round((c.end - c.start) * 1000) / 1000 })
      const partsOf = side => { const who = side === 'client' ? c.client : c.server; return [...(c.segs[who] || [])].sort((x, y) => x.seq - y.seq) }
      conv.clientBytes = partsOf('client').reduce((a, x) => a + x.raw.length, 0)
      conv.serverBytes = partsOf('server').reduce((a, x) => a + x.raw.length, 0)
      CONV.set(conv, { t0: c.start, parts: partsOf, order: c.order.map(x => ({ ...x, side: x.from === c.client ? 'client' : 'server' })) })
      if (!filter || filter(conv)) out.push(conv)
    }
    return out
  }
  function tcpPayload(p) {
    // the TCP payload of a decoded packet, from its bytes: eth(14) + ip header + tcp header
    const d = PACKET_BYTES.get(p)
    let off = 14
    if (p.Ipv4) off += p.Ipv4.vihl.ihl * 4; else if (p.Ipv6) off += 40
    const end = p.Ipv4 ? 14 + p.Ipv4.totalLength : d.length
    off += p.Tcp.hdr.offset * 4
    return d.subarray(off, end)
  }
  function udpPayload(p) {
    const d = PACKET_BYTES.get(p)
    let off = 14
    if (p.Ipv4) off += p.Ipv4.vihl.ihl * 4; else if (p.Ipv6) off += 40
    return d.subarray(off + 8, off + p.Udp.length)
  }

  // --- Intel HEX and S-records: text that describes memory -----------------------------------------------------------------
  const hexByte = component('hexbyte', { size: 2, decode: b => parseInt(text(b, 'latin1'), 16), encode: v => Array.from(v.toString(16).toUpperCase().padStart(2, '0'), c => c.charCodeAt(0)), show: v => hex(v, 2) })
  const hexWord = component('hexword', { size: 4, decode: b => parseInt(text(b, 'latin1'), 16), encode: v => Array.from(v.toString(16).toUpperCase().padStart(4, '0'), c => c.charCodeAt(0)), show: v => hex(v, 4) })
  const IhexRecord = struct('IhexRecord', {
    colon: magic(':'),
    count: hexByte(), addr: hexWord(),
    type: enumOf(hexByte(), { data: 0, eof: 1, segment: 2, startSegment: 3, linear: 4, startLinear: 5 }),
    data: array(hexByte()).count(r => r.count),
    checksum: hexByte().doc("Two's complement of the sum of the record's bytes.").valid((v, r) => ((-[r.count, r.addr >> 8, r.addr & 255, { data: 0, eof: 1, segment: 2, startSegment: 3, linear: 4, startLinear: 5 }[r.type] ?? 0, ...r.data].reduce((a, x) => a + x, 0)) & 255) === v),
    eol: str.until('\n'),
  }).doc({ summary: 'An Intel HEX record: :LLAAAATT, data, checksum, one per line.', spec: 'Intel Hexadecimal Object File Format' })
  const Ihex = array(IhexRecord).untilEnd().doc('An Intel HEX file: records, one per line.')
  class Image {
    constructor(name, segments, entry, records) { this.name = name; this.segments = segments; this.entry = entry; this.records = records }
    map() { return this.segments.map(s => ({ at: s.at, end: s.at + s.data.length, size: s.data.length })) }
    gaps() { const out = []; for (let i = 1; i < this.segments.length; i++) { const a = this.segments[i - 1], b = this.segments[i]; const end = a.at + a.data.length; if (b.at > end) out.push({ from: end, to: b.at, size: b.at - end }) } return out }
    at(addr) {
      const a = F.pos(addr, 'an address')
      const s = this.segments.find(x => a >= x.at && a < x.at + x.data.length)
      if (!s) fail(`${hex(a)} is not in ${this.name}: it holds ${this.map().map(m => `${hex(m.at)}–${hex(m.end)}`).join(', ')}.`)
      return new Source(() => new Stream(s.data.subarray(a - s.at), { name: `${this.name} @ ${hex(a)}`, base: a }), `${this.name} @ ${hex(a)}`)
    }
    flat(o = {}) {
      const lo = this.segments[0].at, hi = Math.max(...this.segments.map(s => s.at + s.data.length))
      if (hi - lo > 64 * 1024 * 1024) fail(`${this.name} spans ${hi - lo} bytes; flat() makes at most 64 MB.`)
      const out = new Uint8Array(hi - lo).fill(o.fill ?? 0xff)
      for (const s of this.segments) out.set(s.data, s.at - lo)
      return new Source(() => new Stream(out, { name: `${this.name} (flat)`, base: lo }), `${this.name} (flat)`)
    }
    get __fmt_tile() { return () => ({ __tile: true, kind: 'table', opts: { title: `${this.name}: memory` }, value: this.map() }) }
  }
  function fromSegments(name, pieces, entry, records) {
    pieces.sort((a, b) => a.at - b.at)
    const merged = []
    for (const p of pieces) {
      const last = merged[merged.length - 1]
      if (last && last.at + last.len === p.at) { last.parts.push(p.data); last.len += p.data.length }
      else merged.push({ at: p.at, len: p.data.length, parts: [p.data] })
    }
    return new Image(name, merged.map(m => ({ at: m.at, data: concat(m.parts) })), entry, records)
  }
  src.ihex = path => {
    const source = path && path.__fmt_source ? path : src.file(path)
    const recs = decode(source, Ihex)
    const list = recs.run()
    const issues = recs.issues()
    let upper = 0, entry = null
    const pieces = []
    for (const r of list) {
      if (r.type === 'data') pieces.push({ at: upper + r.addr, data: Uint8Array.from(r.data) })
      else if (r.type === 'linear') upper = ((r.data[0] << 8) | r.data[1]) * 65536
      else if (r.type === 'segment') upper = ((r.data[0] << 8) | r.data[1]) * 16
      else if (r.type === 'startLinear') entry = ((r.data[0] << 24) | (r.data[1] << 16) | (r.data[2] << 8) | r.data[3]) >>> 0
      else if (r.type === 'eof') break
    }
    const img = fromSegments(source.desc, pieces, entry, recs)
    img.issues = () => issues
    return img
  }
  const SrecRecord = struct('SrecRecord', {
    s: magic('S'), type: str(1),
    count: hexByte(),
    addr: choice(r => r.type, { 0: hexWord(), 1: hexWord(), 5: hexWord(), 9: hexWord(), 2: component('hex24', { size: 6, decode: b => parseInt(text(b, 'latin1'), 16) })(), 8: component('hex24', { size: 6, decode: b => parseInt(text(b, 'latin1'), 16) })(), default: component('hex32', { size: 8, decode: b => parseInt(text(b, 'latin1'), 16) })() }),
    data: array(hexByte()).count(r => r.count - ({ 0: 2, 1: 2, 5: 2, 9: 2, 2: 3, 8: 3 }[r.type] || 4) - 1),
    checksum: hexByte().valid((v, r) => { const n = { 0: 2, 1: 2, 5: 2, 9: 2, 2: 3, 8: 3 }[r.type] || 4; const ab = []; for (let i = n - 1; i >= 0; i--) ab.push(Math.floor(r.addr / 256 ** i) & 255); return ((~[r.count, ...ab, ...r.data].reduce((a, x) => a + x, 0)) & 255) === v }).doc("One's complement of the sum of count, address and data."),
    eol: str.until('\n'),
  }).doc({ summary: 'A Motorola S-record: S, type, count, address, data, checksum.', spec: 'Motorola S-record' })
  const Srec = array(SrecRecord).untilEnd()
  src.srec = path => {
    const source = path && path.__fmt_source ? path : src.file(path)
    const recs = decode(source, Srec)
    const pieces = []
    let entry = null
    for (const r of recs.run()) {
      if (['1', '2', '3'].includes(r.type)) pieces.push({ at: r.addr, data: Uint8Array.from(r.data) })
      if (['7', '8', '9'].includes(r.type)) entry = r.addr
    }
    const img = fromSegments(source.desc, pieces, entry, recs)
    img.issues = () => recs.issues()
    return img
  }

  // --- ESC/P-R: Epson's raster printer language, as the driver writes a job --------------------------------------------------
  const RemoteParams = {
    TI: struct('RemoteTime', { zero: u8, year: u16.be, month: u8, day: u8, hour: u8, minute: u8, second: u8 }).doc('TI: the time the job was made.'),
    JH: struct('RemoteJobHeader', { reserved: bytes(6), producer: str(8) }).doc('JH: job header; the last eight bytes name what made the job.'),
    JS: bytes().doc('JS: job start.'),
    HD: bytes().doc('HD: unknown (seen as 00 03 04).'),
    PP: struct('RemotePaperPath', { zero: u8, source: u8, path: u8 }).doc('PP: paper path: the source and how paper goes through.'),
    US: bytes().doc('US: unknown (seen as 00 05 00).'),
    JE: bytes().doc('JE: job end.'),
    LD: bytes().doc('LD: load defaults.'),
  }
  const RemoteCmd = struct('RemoteCmd', {
    name: str(2).doc('Two capital letters.'),
    len: u16.le,
    params: choice(r => r.name, { ...RemoteParams, default: bytes() }).size(r => r.len),
  }).doc({ summary: 'A remote-mode command: two letters, a length, parameters. Sent between ESC ( R … REMOTE1 and ESC 00 00 00.' })
  const signedByte = i8
  const EscprParams = {
    'q.setq': struct('Quality', {
      media: u8.doc('Media type id.'), quality: u8.doc('Print quality.'), colorMono: u8,
      brightness: signedByte, contrast: signedByte, saturation: signedByte,
      colorPlane: u8, paletteSize: u16.be,
    }).doc({ summary: 'q setq: print quality and the three manual adjustments, signed bytes (the 9-byte record of the ET-8550 Linux filter).', see: ['tools/escprctl.py: quality_record'] }),
    'p.setq': struct('PageQuality', {
      colorMono: u8, colorPlane: u8, lut: u8, gammaCorrect: u16.be, printDuty: signedByte,
      brightness: signedByte, contrast: signedByte, saturation: signedByte, r: u8, g: u8, b: u8,
    }).doc({ summary: 'p setq: page quality (12 bytes) with brightness, contrast, saturation and C/M/Y adjustments.', see: ['tools/escprctl.py: page_quality_records'] }),
    'q.setb': struct('Abwp', {
      circleX: i32.be, circleY: i32.be, gamma: u32.be, brightness: i32.be, contrast: i32.be,
      shadowTonality: i32.be, highlightTonality: i32.be, maxOpticalDensity: i32.be, highlightPointShift: u32.be,
    }).doc({ summary: 'q setb: advanced black-and-white photo settings (36 bytes).', see: ['tools/escprctl.py: abwp_records'] }),
    'j.setj': struct('Job', {
      paperWidth: u32.be.units('1/360 in'), paperLength: u32.be.units('1/360 in'),
      topMargin: i16.be.units('1/360 in'), leftMargin: i16.be.units('1/360 in'),
      printableWidth: u32.be.units('1/360 in'), printableLength: u32.be.units('1/360 in'),
      direction: u8, reserved: u8,
    }).doc({ summary: 'j setj: the paper, the margins and the printable area, in 1/360 inch.', example: '3060 × 3960 is US Letter (8.5 × 11 in).' }),
    'q.seti': bytes().doc('q seti: unknown (10 bytes in the captures).'),
    'p.sttp': bytes(0).doc('p sttp: start of a page.'),
    'p.setn': u8.doc('p setn: the page number, or a page flag.'),
    'd.bsnd': bytes().doc('d bsnd: band data: the raster of a band.'),
    'p.endp': u8.doc('p endp: end of the page.'),
    'j.endj': bytes(0).doc('j endj: end of the job.'),
  }
  const EscprCmd = struct('EscprCmd', {
    esc: magic([0x1b]),
    cls: str(1).doc({ summary: 'The command class: j (job), q (quality), p (page), d (data).' }),
    len: u32.le.doc('The size of the parameters.'),
    name: str(4).doc('The command name (setj, setq, bsnd …).'),
    params: choice(r => `${r.cls}.${r.name}`, { ...EscprParams, default: bytes() }).size(r => r.len),
  }).doc({ summary: 'An ESC/P-R command: ESC, a class letter, a little-endian u32 length, a 4-letter name, then the parameters.', see: ['Quality', 'PageQuality', 'Abwp', 'Job'] })
  const EnterMode = struct('EnterMode', {
    esc: magic([0x1b, 0x28, 0x52]).doc('ESC ( R'),
    len: u16.le, zero: u8,
    mode: str(r => r.len - 1).doc('REMOTE1 (remote mode) or ESCPR (raster mode).'),
  }).doc('ESC ( R: enter a mode.')
  const Exit1284 = struct('Exit1284', { prefix: magic([0, 0, 0, 0x1b, 0x01]), line: str.until('\n') }).doc('Exit IEEE 1284.4 packet mode, then an EJL line.')
  const EjlLine = struct('EjlLine', { line: str.until('\n') }).doc('An EJL (Epson Job Language) line.')
  const peekKind = r => {
    const io = r.$io, p = io.pos, b = i => io.byte(p + i)
    if (b(0) === 0 && b(1) === 0 && b(2) === 0 && b(3) === 0x1b) return 'exit1284'
    if (b(0) === 0x40) return 'ejl'
    if (b(0) === 0x1b && b(1) === 0x40) return 'reset'
    if (b(0) === 0x1b && b(1) === 0x28 && b(2) === 0x52) return 'mode'
    if (b(0) === 0x1b && b(1) === 0x00) return 'exitRemote'
    if (b(0) === 0x1b && b(1) >= 0x61 && b(1) <= 0x7a) return 'escpr'
    if (b(0) >= 0x41 && b(0) <= 0x5a && b(1) >= 0x41 && b(1) <= 0x5a) return 'remote'
    return 'unknown'
  }
  const EscprItem = choice(peekKind, {
    exit1284: Exit1284, ejl: EjlLine,
    reset: struct('Reset', { esc: magic([0x1b, 0x40]) }).doc('ESC @: reset the printer.'),
    mode: EnterMode,
    exitRemote: struct('ExitRemote', { esc: magic([0x1b, 0x00, 0x00, 0x00]) }).doc('ESC 00 00 00: leave remote mode.'),
    escpr: EscprCmd, remote: RemoteCmd,
    unknown: bytes(1).doc('A byte no rule here explains.'),
  })
  const Escpr = struct('EscprJob', { items: array(EscprItem).until(r => r.$last.cls === 'j' && r.$last.name === 'endj') }).doc({
    summary: 'An ESC/P-R print job as Epson\'s driver writes it: the 1284.4 exit and EJL, remote-mode commands, then ESC/P-R commands until endj.',
    details: 'Remote mode (ESC ( R … REMOTE1) sets up the job with two-letter commands; raster mode (ESC ( R … ESCPR) sends class/name commands with big-endian parameters.',
    see: ['RemoteCmd', 'EscprCmd'],
  })

  // --- the demos: a serial protocol and a drawing format (each has a C program that reads it) ---------------------------------
  const ProtoFrame = struct('ProtoFrame', {
    sof: magic([0x7e]).doc('Start of frame.'),
    len: u8.doc('Payload length (rx_byte drops frames longer than 64).').valid(v => v <= 64).derive(r => r.cmd === 'setSpeed' ? 2 : r.payload ? r.payload.length : 0),
    cmd: enumOf(u8, { ping: 0x01, setSpeed: 0x21, start: 0x30, stop: 0x31, status: 0x40 }).doc('The command: dispatch() looks it up in COMMANDS.'),
    payload: choice(r => r.cmd, { setSpeed: u16.be.units('rpm').named('speed'), default: bytes() }).size(r => r.len),
    crc: u16.be.hex().check(crc16('ccitt-false').over('cmd', 'payload')).doc('CRC-16/CCITT-FALSE of cmd and payload, high byte first (frame_done() checks it).'),
  }).doc({ summary: 'A frame of demo:proto\'s serial protocol: 0x7e, length, command, payload, CRC-16.', see: ['tests/fixtures/ninq/demos/proto.c'] })
  const DwxRecord = struct('DwxRecord', {
    kind: enumOf(u16, { point: 0, line: 1, arc: 2, text: 3, group: 4 }),
    flags: u16.hex().doc('Flags; dwx.c only looks at 0x8000, which version 1 files reject.'),
    v2only: computed(r => (r.flags & 0x8000) !== 0),
    id: u32.hex(), name: str(16).untilNul(),
  }).endian('le')
  const Dwx = struct('Dwx', {
    magic: magic('DWX1'), version: u16.valid(v => v <= 2), count: u16, headerSize: u32, table: u32.hex(),
    entries: at(r => r.table, array(struct('DwxEntry', { offset: u32.hex(), size: u32, record: at(r => r.offset, DwxRecord) })).count(r => r.count)),
  }).endian('le').doc({ summary: 'A demo drawing file: a header, a table of (offset, size) entries, 24-byte records.', see: ['tests/fixtures/ninq/demos/dwx.c'] })

  const FORMATS = { elf: Elf, ElfIdent, ElfHeader, Section, Shdr, png: Png, PngChunk: Chunk, Ihdr, gzip: Gzip, zip: Zip, ZipEntry: Central, ZipLocal: LocalHead, ZipEnd: Eocd,
    pcap: Pcap, pcapng: Pcapng, ihex: Ihex, IhexRecord, srec: Srec, escpr: Escpr, EscprCmd, RemoteCmd, protoFrame: ProtoFrame, dwx: Dwx,
    tables: { ethertype: ethTable, ipProto: ipTable, udpPort: udpTable, tcpPort: tcpTable } }
  const NET = { eth, arp, ipv4, ipv6, icmp, udp, tcp, http, capture, tables: FORMATS.tables, inet16 }
  global.__ninq_modules['ninq/fmt/formats'] = FORMATS
  global.__ninq_modules['ninq/fmt/net'] = NET
  global.__fmt.FORMATS = FORMATS
  global.__fmt.NET = NET
})(globalThis)
