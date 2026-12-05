// 02 — One function at four levels
//
// fn.il(level) lists a function the way Binary Ninja's ILs do:
//   asm   the instructions
//   llil  what each instruction changes, replayed through binq's lifter
//   mlil  the events binq finds: calls with arguments, stores, branches, returns
//   hlil  pseudo-C, one line per statement, with labels and gotos
// With NINQ_BACKEND=binja and Binary Ninja's Python API, llil/mlil/hlil are
// Binary Ninja's own (see binja.py); without it they're ninq's.
//
// Input
//   $ ninq run 02-il-levels.js --toy

const get = bin('epson:rastertoescpII').fn('CCFDictionary::GetValue(void const*, long long*)')

report({
  asm: get.il('asm').select(r => r.text),
  llil: get.il('llil').select(r => ({ insn: r.insn, effects: r.effects })).limit(4),
  mlil: get.il('mlil').select(r => r.text),
  hlil: get.il('hlil').select(r => r.text),
})

/* Output of `ninq run 02-il-levels.js --toy`
{
  "asm": [
    "push rbp",
    "mov rbp, rsp",
    "push rbx",
    "push rax",
    "mov rbx, rdx",
    "mov rdi, qword ptr [rdi + 8]",
    "call 0x1040",
    "test rax, rax",
    "je 0x121a",
    "mov qword ptr [rbx], rax",
    "test rax, rax",
    "setne al",
    "add rsp, 8",
    "pop rbx",
    "pop rbp",
    "ret",
    "nop word ptr [rax + rax]"
  ],
  "llil": [
    {
      "insn": "push rbp",
      "effects": [
        "rsp = &var_8",
        "[&var_8].64 = rbp"
      ]
    },
    {
      "insn": "mov rbp, rsp",
      "effects": [
        "rbp = &var_8"
      ]
    },
    {
      "insn": "push rbx",
      "effects": [
        "rsp = &var_10",
        "[&var_10].64 = rbx"
      ]
    },
    {
      "insn": "push rax",
      "effects": [
        "rsp = &var_18",
        "[&var_18].64 = rax"
      ]
    }
  ],
  "mlil": [
    "CFDictionaryGetValue(load64((arg0 + 8)), arg1)",
    "branch on result(CFDictionaryGetValue()) == 0",
    "*(int64_t *)(arg2) = result(CFDictionaryGetValue())",
    "return (result(CFDictionaryGetValue()) & -256) | result(CFDictionaryGetValue()) != 0"
  ],
  "hlil": [
    "CCFDictionary::GetValue(void const*, long long*)",
    "{",
    "    CFDictionaryGetValue(load64((arg0 + 8)), arg1);",
    "    if (result(CFDictionaryGetValue()) == 0) goto L_121a;",
    "    *(int64_t *)(arg2) = result(CFDictionaryGetValue());",
    "L_121a:",
    "    return (result(CFDictionaryGetValue()) & -256) | result(CFDictionaryGetValue()) != 0;",
    "}"
  ]
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII
*/
