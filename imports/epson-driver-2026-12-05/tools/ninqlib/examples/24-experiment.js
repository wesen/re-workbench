// 24 — Close an evidence gap with a planned experiment
//
// binq's layouts can already say which bytes would print differently under
// two theories (distinguish, guide §15). An experiment turns that into a
// loop that ends in evidence:
//   .between(ours, theirs)  two byte layouts for the same command
//   .design({...})          the test: which field to change, and to what
//   .run(fn)                what to do with the test bytes, only with --apply
//                           (here: write a job file; printing it needs --allow print)
//   .observe(question)      ask a person what happened (--allow ask)
// The result records what was tested and which theory the answer supports,
// with basis `stated`, the person, and the time. It's also appended to
// .ninq/evidence.jsonl so a claim can cite it later (19).
//
// Input
//   $ ninq run 24-experiment.js
//   $ ninq run 24-experiment.js --apply --allow-write build --answer contrast-strip=yes
// (with --allow ask instead of --answer, the question is asked in the terminal)

const level = codec.i32be({ min: -25, max: 25 })
const ours = codec.command('q', 'setb', {
  circleX: codec.i32be(), circleY: codec.i32be(), gamma: codec.i32be({ value: 220 }),
  brightness: level, contrast: level, shadow: level, highlight: level,
  density: codec.i32be(), highlightPoint: codec.i32be(),
})
const theirs = ours.variant(f => f.remove('contrast').replace('highlightPoint', codec.u64be()))
const job = stream.read('../../../tests/fixtures/binq/neutral-header.escpr')

const result = experiment('Contrast is byte 16 of setb')
  .between(ours, theirs)
  .design({ change: 'contrast', value: 10 })
  .run(test => job.before('j-setj', test.bytes).write('build/contrast-test.escpr'))
  .observe(ask.user('Is the test strip visibly higher in contrast than the reference print?', {
    id: 'contrast-strip', choices: ['yes', 'no', 'unsure'],
  }))

report(result)

/* Output of `ninq run 24-experiment.js`
{
  "experiment": "Contrast is byte 16 of setb",
  "test": {
    "bytes": "1b7124000000736574620000000000000000000000dc000000000000000a00000000000000000000000000000000",
    "underOurs": {
      "contrast": 10
    },
    "underTheirs": {
      "shadow": 10
    }
  },
  "if": {
    "yes": "supports ours",
    "no": "supports theirs",
    "unsure": "no evidence"
  },
  "next": "run with --apply to do it and ask",
  "status": "designed"
}
Evidence:
  report 1: static · may differ next run
Nothing was changed. Run with --apply to do the 1 action that would happen.
*/

/* Output of `ninq run 24-experiment.js --apply --allow-write build --answer contrast-strip=yes`
{
  "experiment": "Contrast is byte 16 of setb",
  "ran": {
    "path": "build/contrast-test.escpr",
    "bytes": 315,
    "sha256": "9691a5403bdb2bbc13d8d7eb4cc4d8582457182b8ad16ece34a307f0892ac382"
  },
  "observed": {
    "question": "Is the test strip visibly higher in contrast than the reference print?",
    "answer": "yes",
    "basis": "stated",
    "by": "wesen",
    "at": "<time>"
  },
  "supports": "ours",
  "test": {
    "bytes": "1b7124000000736574620000000000000000000000dc000000000000000a00000000000000000000000000000000",
    "underOurs": {
      "contrast": 10
    },
    "underTheirs": {
      "shadow": 10
    }
  },
  "recorded": ".ninq/evidence.jsonl line 1",
  "status": "done"
}
Evidence:
  report 1: stated · may differ next run
*/
