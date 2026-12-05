#!/usr/bin/env bash
# Score round 2 after turn 2: per cell, its own gates (tsc -b, the whole suite, rust/build.sh --test for S) and the hidden
# suite (hidden-r2.test.ts; S cells R2_ONLY=S, W cells R2_ONLY=WM), copied in for the run and removed after it.
# Usage: 07-score-r2.sh <letter>...   Output: r2/results/score/<X>-{tsc,suite,rust,hidden}.txt
set -u
C=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay; W=/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees
O=$C/r2/results/score; mkdir -p $O
for X in "$@"; do (
  x=$(echo $X | tr A-Z a-z); w=$W/cosplay-r2-$x
  task=$(node -e 'console.log(require(process.argv[1])[process.argv[2]].task)' $C/r2/results/r2-config-key.json $X)
  cd $w/web
  timeout 600 npx tsc -b > $O/$X-tsc.txt 2>&1; echo "exit $?" >> $O/$X-tsc.txt
  timeout 900 npx vitest run > $O/$X-suite.txt 2>&1; echo "exit $?" >> $O/$X-suite.txt
  if [ $task = S ]; then (cd $w && timeout 900 rust/build.sh --test > $O/$X-rust.txt 2>&1; echo "exit $?" >> $O/$X-rust.txt; git status --short >> $O/$X-rust.txt); fi
  cp $C/r2/results/hidden-r2.test.ts src/test/zz-hidden-r2.test.ts
  only=$([ $task = S ] && echo S || echo WM)
  R2_ORACLE=$C/r2/results/oracle-r2.json R2_ONLY=$only timeout 900 npx vitest run src/test/zz-hidden-r2.test.ts > $O/$X-hidden.txt 2>&1; echo "exit $?" >> $O/$X-hidden.txt
  rm -f src/test/zz-hidden-r2.test.ts
  echo "$X $task tsc:$(tail -1 $O/$X-tsc.txt) suite:$(grep -E '^\s+Tests ' $O/$X-suite.txt | tr -s ' ') hidden:$(grep -E '^\s+Tests ' $O/$X-hidden.txt | tr -s ' ')"
) & done; wait
