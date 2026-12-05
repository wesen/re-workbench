# Recipes (recipe-*.js)

Short scripts for one job each, on the toy driver. Run them from tools/ninqlib/examples:

```
ninq run recipe-settings-audit.js --toy          # settings the filter reads, and who in the convert manager writes them
ninq run recipe-null-reads.js --toy              # every CFDictionaryGetValue: can its dictionary be NULL, and why
ninq crash --toy --out crash.ips --stdin settings.txt -- epson:rastertoescpII epson:EPConvertManager --no-settings
ninq run recipe-triage.js --toy   # one crash report in: where, which setting, why NULL
ninq run recipe-gated-patch.js --toy   # a patch held back unless the evidence agrees (dry run)
ninq run recipe-copymode-rule.js --toy           # when UpdateCopyMode forces CopyMode=3, in 13.50 and 13.51
ninq live recipe-who-reads.js --toy              # change key/version with JSON lines on stdin
ninq run recipe-name-setters.js --toy --allow write-db   # an agent comments the setters, under a policy
```
