/* A message parsing library, in two versions. 2.4.1 (-DV241) adds a length check to ParseTlvRecord;
 * ParseExtRecord has the same pattern and stays unchecked in both. For patch-diff presets. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

typedef struct { uint16_t type; uint16_t size; uint32_t flags; } Header;
typedef struct { Header header; uint8_t body[0x1000]; } Msg;

static int handled[16];

int Dispatch(int type, uint8_t *data, int len) {
    if (type < 0 || type >= 16) return -1;
    handled[type] += len + data[0];
    return 0;
}

int ParseTlvRecord(Msg *m, uint8_t *dst) {
    int len = m->header.size;
    int type = m->header.type;
#ifdef V241
    if (len > 0x200) return -22;
#endif
    memcpy(dst, m->body, len);
    return Dispatch(type, dst, len);
}

int ParseExtRecord(Msg *m, uint8_t *dst) {
    int len = m->header.size;
    memcpy(dst, m->body + 4, len);
    return Dispatch(m->header.type & 15, dst, len);
}

int CopyAttr(Msg *m, uint8_t *dst, int cap) {
    int len = m->header.size;
    if (len > cap) len = cap;
    memcpy(dst, m->body, len);
    return len;
}

int ReadBlob(Msg *m, uint8_t *dst) {
    memcpy(dst, m->body, 64);
    return 64;
}

int DispatchRecord(Msg *m) {
    uint8_t buf[0x200];
    if (m->header.flags & 1) return ParseExtRecord(m, buf);
    if (m->header.flags & 2) return CopyAttr(m, buf, sizeof buf) > 0 ? 0 : -1;
    return ParseTlvRecord(m, buf);
}

int OnMessage(Msg *m) {
    if (!m) return -1;
    return DispatchRecord(m);
}

int ReadRecords(FILE *f) {
    static Msg m;
    int n = 0;
    while (fread(&m.header, sizeof m.header, 1, f) == 1) {
        size_t want = m.header.size < sizeof m.body ? m.header.size : sizeof m.body;
        if (fread(m.body, 1, want, f) != want) break;
        uint8_t buf[0x200];
        n += ParseTlvRecord(&m, buf) == 0;
    }
    return n;
}

int OnFileLoad(const char *path) {
    FILE *f = fopen(path, "rb");
    if (!f) return -1;
    int n = ReadRecords(f);
    fclose(f);
    return n;
}

const char *LibraryVersion(void) {
#ifdef V241
    return "libtlv 2.4.1";
#else
    return "libtlv 2.4.0";
#endif
}
