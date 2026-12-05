#!/usr/bin/env bash
# Score the user track's delivered workspaces: each cell's logger-dump.js (task T) or logo-chunks.js (task P) is run
# in the Python original (02-record-scripts.py, fresh pristine state) and in the port (r2's hidden-r2.test.ts with
# R2_ONLY=S, in the clean user-base worktree), so a difference is the port's, not the cell's. Also lists tile errors.
# Usage: 04-score-u.sh <letter>...
set -u
U=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay/u; C=$(dirname $U)
R=/home/manuel/code/wesen/2026-12-05--re-workbench; W=/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees
mkdir -p $U/results/score
for X in "$@"; do
  x=$(echo $X | tr A-Z a-z)
  d=$(ls -d $W/cosplay-u-$x/ttmp/2026/12/05/REWB-001*/various/user-$X 2>/dev/null)
  f=$(ls $d/logger-dump.js $d/logo-chunks.js 2>/dev/null | head -1)
  echo "== $X: ${f:-no workspace script}"; [ -z "$f" ] && continue
  (cd $R && PATH=$PWD/build/ccshim:$PATH .venv-golden/bin/python -I $U/scripts/02-record-scripts.py $PWD $C/oracle/pristine $U/tmp \
     $U/results/score/$X-oracle.json $f 2>&1 | tail -2)
  cp $C/r2/results/hidden-r2.test.ts $W/user-base/web/src/test/zz-fidelity.test.ts
  (cd $W/user-base/web && R2_ORACLE=$U/results/score/$X-oracle.json R2_ONLY=S timeout 600 npx vitest run src/test/zz-fidelity.test.ts > $U/results/score/$X-port.txt 2>&1)
  rm -f $W/user-base/web/src/test/zz-fidelity.test.ts
  grep -E "Tests " $U/results/score/$X-port.txt | sed 's/^/   port vs original: /'
done
