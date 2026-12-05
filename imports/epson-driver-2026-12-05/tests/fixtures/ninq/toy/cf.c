/* A stand-in for CoreFoundation's dictionaries: just enough for the toy driver. */
#include <stdlib.h>
#include <string.h>

typedef struct { const char *key; const void *value; } Pair;
typedef struct { int count; Pair pairs[32]; } Dict;

void *CFDictionaryCreateMutable(void) { return calloc(1, sizeof(Dict)); }

void CFDictionarySetValue(void *d, const void *key, const void *value) {
  Dict *dict = d;
  for (int i = 0; i < dict->count; i++)
    if (strcmp(dict->pairs[i].key, key) == 0) { dict->pairs[i].value = value; return; }
  if (dict->count < 32) dict->pairs[dict->count++] = (Pair){key, value};
}

/* Like the real one, a NULL dictionary is read straight away. */
const void *CFDictionaryGetValue(const void *d, const void *key) {
  const Dict *dict = d;
  for (int i = 0; i < dict->count; i++)
    if (strcmp(dict->pairs[i].key, key) == 0) return dict->pairs[i].value;
  return NULL;
}

void *CFDictionaryCreateCopy(const void *d) {
  if (!d) return NULL;
  Dict *copy = malloc(sizeof(Dict));
  memcpy(copy, d, sizeof(Dict));
  return copy;
}
