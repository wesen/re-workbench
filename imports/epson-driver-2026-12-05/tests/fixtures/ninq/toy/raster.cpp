// A stand-in for rastertoescpII: reads print settings, and can crash like the real one.
#include <dlfcn.h>
#include <stdio.h>
#include <string.h>
extern "C" {
void *CFDictionaryCreateMutable(void);
void CFDictionarySetValue(void *d, const void *key, const void *value);
const void *CFDictionaryGetValue(const void *d, const void *key);
void *CFDictionaryCreateCopy(const void *d);
}

struct CCFDictionary {
  void *vtable;
  const void *ref;
  bool GetValue(const void *key, long long *out);
};
bool CCFDictionary::GetValue(const void *key, long long *out) {
  const void *v = CFDictionaryGetValue(ref, key);
  if (!v) return false;
  *out = (long long)v;
  return true;
}

typedef int (*SendFn)(int, void *);

struct CERCMConvertManagerFramework {
  SendFn send;
  bool OnInitialize(const char *path);
  void *SendGetFilterParameterMessage();
};
bool CERCMConvertManagerFramework::OnInitialize(const char *path) {
  void *handle = dlopen(path, RTLD_NOW);
  if (!handle) return false;
  send = (SendFn)dlsym(handle, "SendMessageToConvertManager");
  return send != 0;
}
void *CERCMConvertManagerFramework::SendGetFilterParameterMessage() {
  void *out = 0;
  if (send) send(0xC1C, &out);
  return out;
}

struct CRasterDataManager {
  CCFDictionary *setting;
  CERCMConvertManagerFramework *framework;
  void CreatePrintSetting();
  void AppendPrintSetting();
  void ChangePrintSetting();
  CCFDictionary *GetPrintSetting();
};
void CRasterDataManager::CreatePrintSetting() { setting->ref = framework->SendGetFilterParameterMessage(); }
void CRasterDataManager::AppendPrintSetting() { setting->ref = CFDictionaryCreateCopy(setting->ref); }
void CRasterDataManager::ChangePrintSetting() { setting->ref = CFDictionaryCreateCopy(setting->ref); }
CCFDictionary *CRasterDataManager::GetPrintSetting() { return setting; }

struct CRasterToESCP {
  char pad[0x28];
  CRasterDataManager *data;
  int skip;
  int InitializeSkipPageSettings();
  int PrintOut();
};
int CRasterToESCP::InitializeSkipPageSettings() {
  long long mode = 0, page = 0, collate = 0, cut = 0, copies = 0, copyCollate = 0;
#ifdef V1351
  data->GetPrintSetting()->GetValue("CopyMode", &mode);
#endif
  data->GetPrintSetting()->GetValue("PageNumber", &page);
  data->GetPrintSetting()->GetValue("Collate", &collate);
  data->GetPrintSetting()->GetValue("AutoCut", &cut);
  data->GetPrintSetting()->GetValue("com.apple.print.PrintSettings.PMCopies", &copies);
  data->GetPrintSetting()->GetValue("com.apple.print.PrintSettings.PMCopyCollate", &copyCollate);
  skip = (int)(mode + page + collate + cut + copies + copyCollate);
  return skip;
}
int CRasterToESCP::PrintOut() {
  data->CreatePrintSetting();
  data->AppendPrintSetting();
  data->ChangePrintSetting();
  return InitializeSkipPageSettings();
}

// The ESC/P-R side: settings become numbered parameters.
struct CSettingManager {
  const void *dict;
  int GetData(const char *key, int *out);
};
int CSettingManager::GetData(const char *key, int *out) {
  const void *v = CFDictionaryGetValue(dict, key);
  if (!v) return 1;
  *out = (int)(long long)v;
  return 0;
}

struct CIOManager { int SendCommand(const char *bytes, int size); };
int CIOManager::SendCommand(const char *bytes, int size) { return (int)fwrite(bytes, 1, size, stdout); }

extern "C" void SetESCPRParameter(void *self, int id, int value) { ((int *)self)[id / 4] = value; }

struct CESCPRABWPSetting {
  int params[16];
  CSettingManager *settings;
  void SetCircleX();
  void SetCircleY();
  void SetGamma();
  void SetBrightness();
  void SetContrast();
  void SetShadowTonality();
  void SetHighlightTonality();
  void SetMaxOpticalDensity();
  void SetHighlightPointShift();
  void SetObjectDistinction();
};
#define SETTER(fn, key, id) void CESCPRABWPSetting::fn() { int v = 0; if (settings->GetData(key, &v) == 0) SetESCPRParameter(this, id, v); }
SETTER(SetCircleX, "ABWPCircleX", 10)
SETTER(SetCircleY, "ABWPCircleY", 14)
SETTER(SetGamma, "ABWPGamma", 18)
SETTER(SetBrightness, "ABWPBrightness", 22)
SETTER(SetContrast, "ABWPContrast", 26)
SETTER(SetShadowTonality, "ABWPShadowTonality", 30)
SETTER(SetHighlightTonality, "ABWPHighlightTonality", 34)
SETTER(SetMaxOpticalDensity, "ABWPMaxOpticalDensity", 38)
SETTER(SetHighlightPointShift, "ABWPHighlightPointShift", 42)
SETTER(SetObjectDistinction, "ObjectDistinction", 42)

struct CConsumerESCPRLv1CommandManager {
  CSettingManager *settings;
  CIOManager *io;
  int SendABWPSettingCommand();
};
int CConsumerESCPRLv1CommandManager::SendABWPSettingCommand() {
  int color = 0;
  if (settings->GetData("ColorID", &color) != 0) return 1;
  if (color != 3) return 0;
  return io->SendCommand("\x1bq$\0\0\0setb", 10) > 0 ? 0 : 2;
}

int main(int argc, char **argv) {
  void *d = CFDictionaryCreateMutable();
  char line[256];
  while (fgets(line, sizeof line, stdin)) {          // settings as key=value lines
    char *eq = strchr(line, '=');
    if (!eq) continue;
    *eq = 0;
    long long value = 0;
    sscanf(eq + 1, "%lld", &value);
    CFDictionarySetValue(d, strdup(line), (const void *)value);
  }
  CERCMConvertManagerFramework framework = {0};
  void (*share)(void *) = 0;
  if (argc > 1 && framework.OnInitialize(argv[1])) {
    void *handle = dlopen(argv[1], RTLD_NOW);
    share = (void (*)(void *))dlsym(handle, "ConvertManagerSetPrintingData");
    if (share && !(argc > 2 && strcmp(argv[2], "--no-settings") == 0)) share(d);
  }
  CCFDictionary setting = {0, 0};
  CRasterDataManager data = {&setting, &framework};
  CRasterToESCP filter;
  filter.data = &data;
  printf("skip=%d\n", filter.PrintOut());
  return 0;
}
