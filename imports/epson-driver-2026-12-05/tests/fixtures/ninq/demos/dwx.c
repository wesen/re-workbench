/* A reader for a small drawing format: a 16-byte header, a table of (offset, size) entries, and records.
 * Version 2 files may set flag 0x8000 on records, which version 1 rejects. For hex, decode and file-format presets. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#pragma pack(push, 1)
typedef struct { char magic[4]; uint16_t version; uint16_t count; uint32_t header_size; uint32_t table; } DwxHeader;
typedef struct { uint32_t offset; uint32_t size; } DwxEntry;
typedef struct { uint16_t kind; uint16_t flags; uint32_t id; char name[16]; } DwxRecord;
#pragma pack(pop)

static const char *KINDS[] = { "point", "line", "arc", "text", "group" };

int ReadHeader(const uint8_t *buf, size_t n, DwxHeader *h) {
    if (n < sizeof *h) return -1;
    memcpy(h, buf, sizeof *h);
    if (memcmp(h->magic, "DWX1", 4) != 0) return -2;
    if (h->version > 2) return -3;
    return 0;
}

int ReadRecord(const uint8_t *p, uint32_t size, int version) {
    if (size < sizeof(DwxRecord)) return -1;
    const DwxRecord *r = (const void *)p;
    unsigned kind = r->kind;
    unsigned flags = r->flags;
    if (version < 2 && (flags & 0x8000)) return -4;
    printf("%-6s %08x %.16s flags=%04x\n", kind < 5 ? KINDS[kind] : "?", r->id, r->name, flags);
    return 0;
}

int ReadRecordTable(const uint8_t *buf, size_t n, const DwxHeader *h) {
    const DwxEntry *t = (const void *)(buf + h->table);
    int ok = 0;
    for (unsigned i = 0; i < h->count; i++) {
        if (h->table + (i + 1) * sizeof *t > n) return -1;
        uint32_t off = t[i].offset, size = t[i].size;
        if (off + size > n) return -1;
        ok += ReadRecord(buf + off, size, h->version) == 0;
    }
    return ok;
}

int ReadDrawingFile(const char *path) {
    static uint8_t buf[1 << 16];
    FILE *f = fopen(path, "rb");
    if (!f) return -1;
    size_t n = fread(buf, 1, sizeof buf, f);
    fclose(f);
    DwxHeader h;
    int e = ReadHeader(buf, n, &h);
    if (e) return e;
    return ReadRecordTable(buf, n, &h);
}

int main(int argc, char **argv) {
    for (int i = 1; i < argc; i++) printf("%s: %d\n", argv[i], ReadDrawingFile(argv[i]));
    return 0;
}
