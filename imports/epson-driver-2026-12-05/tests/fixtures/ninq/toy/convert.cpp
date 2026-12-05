// A stand-in for EPConvertManager: answers messages, and makes CopyMode.
extern "C" {
void *CFDictionaryCreateMutable(void);
void CFDictionarySetValue(void *d, const void *key, const void *value);
const void *CFDictionaryGetValue(const void *d, const void *key);
void *CFDictionaryCreateCopy(const void *d);
}

struct CCFMutableDictionary {
  void *ref;
  void SetValue(const void *key, long long value);
};
void CCFMutableDictionary::SetValue(const void *key, long long value) { CFDictionarySetValue(ref, key, (const void *)value); }

#define entry(d, key) ((long long)CFDictionaryGetValue((d), (key)))

struct CERCMBase {
  virtual int OnOperation(void *param) = 0;
  virtual ~CERCMBase() {}
};

struct CERCMGetFilterParameter : CERCMBase {
  void *printingData;
  int OnOperation(void *param) override;
};
int CERCMGetFilterParameter::OnOperation(void *param) {
  *(void **)param = CFDictionaryCreateCopy(printingData);
  return 0;
}

struct CERCMCopyMode : CERCMBase {
  CCFMutableDictionary out;
  const void *in;
  int OnOperation(void *param) override;
  void OnConvertCopySetting();
};
void CERCMCopyMode::OnConvertCopySetting() {
  long long collate = entry(in, "com.apple.print.PrintSettings.PMCopyCollate");
  long long copies = entry(in, "com.apple.print.PrintSettings.PMCopies");
  long long mode = collate ? 1 : copies > 1 ? 2 : 0;
  out.SetValue("CopyMode", mode);
}
int CERCMCopyMode::OnOperation(void *param) { OnConvertCopySetting(); return 0; }

struct CERCMRasterToESCPFilterConvertManagerSystem {
  CCFMutableDictionary out;
  const void *in;
  void UpdateCopyMode();
};
void CERCMRasterToESCPFilterConvertManagerSystem::UpdateCopyMode() {
  long long collate = entry(in, "com.apple.print.PrintSettings.PMCopyCollate");
  long long hardware = entry(in, "HardwareOption");
#ifdef V1351
  if (!collate && hardware) out.SetValue("CopyMode", 3);
#else
  if (!collate && hardware > 1) out.SetValue("CopyMode", 3);
#endif
}

static void *printingData;

extern "C" int SendMessageToConvertManager(int id, void *param) {
  CERCMGetFilterParameter get;
  CERCMCopyMode copy;
  CERCMBase *op = 0;
  if (id == 0xC1C) { get.printingData = printingData; op = &get; }
  else if (id == 0xC1D) { copy.in = printingData; copy.out.ref = CFDictionaryCreateMutable(); op = &copy; }
  if (!op) return -1;
  return op->OnOperation(param);
}

extern "C" void ConvertManagerSetPrintingData(void *d) { printingData = d; }
