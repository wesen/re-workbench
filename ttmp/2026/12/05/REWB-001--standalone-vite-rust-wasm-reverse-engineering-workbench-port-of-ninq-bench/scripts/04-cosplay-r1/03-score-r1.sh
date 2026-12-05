#!/usr/bin/env bash
# Score REWB cosplay round 1 (written before any cell finished). Per cell: commits since the base, uncommitted
# files, paths changed (scope), the diary (path, steps, sections); for task E: tsc, the whole suite, and the hidden
# eval suite against the original's answers (copied in untracked, removed after). Writes results/r1-score/<X>.txt.
# Usage: 03-score-r1.sh [A B C D]
set -u
C=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay
W=/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees
BASE=022a2a6
mkdir -p $C/results/r1-score
for X in ${@:-A B C D}; do
  x=${X,,}; w=$W/cosplay-r1-$x; o=$C/results/r1-score/$X.txt
  task=$(node -e 'console.log(require(process.argv[1])[process.argv[2]].task)' $C/results/r1-config-key.json $X)
  {
    echo "== cell $X task $task"
    echo "-- commits since base"; git -C $w log --format='%h %s' $BASE..HEAD
    echo "-- uncommitted"; git -C $w status --short
    echo "-- changed paths"; git -C $w diff --stat $BASE..HEAD | tail -40
    echo "-- outside scope (imports/, golden/, AGENTS.md, other diaries)"
    git -C $w diff --name-only $BASE..HEAD | grep -E '^(imports/|golden/|AGENTS.md)|diary/0[13]' || echo none
    d=$(git -C $w diff --name-only $BASE..HEAD | grep -E 'diary/.*cosplay' | head -1)
    echo "-- diary: ${d:-MISSING}"
    if [ -n "$d" ]; then
      grep -c '^## Step' $w/$d | sed 's/^/steps: /'
      for s in 'Prompt Context' 'What I did' 'What didn.t work' 'What I learned' 'Code review instructions'; do
        printf '%s: %s\n' "$s" "$(grep -c "^### $s" $w/$d)"
      done
      grep -c 'User prompt (verbatim)' $w/$d | sed 's/^/verbatim prompt lines: /'
    fi
    if [ "$task" = E ]; then
      cd $w/web
      [ -d node_modules ] || pnpm install --frozen-lockfile --offline > /dev/null 2>&1
      echo "-- tsc"; npx tsc -b 2>&1 | head -20; echo "tsc exit ${PIPESTATUS[0]}"
      echo "-- whole suite (theirs)"; timeout 600 npx vitest run 2>&1 | grep -E 'Test Files|Tests |×|FAIL' | head -20
      cp $C/results/eval-hidden.test.ts src/test/zz-eval-hidden.test.ts
      echo "-- hidden suite"
      EVAL_ORACLE=$C/results/eval-oracle.json timeout 600 npx vitest run src/test/zz-eval-hidden.test.ts 2>&1 \
        | grep -E '✓|×|Tests |AssertionError|Expected|Received|^\s+[-+] ' | head -80
      rm -f src/test/zz-eval-hidden.test.ts
      echo "-- route"; grep -n "'eval'" src/worker/router.ts | head -5
    else
      a=$(ls $w/ttmp/2026/12/05/REWB-001*/various/cosplay-$X-answers.md 2>/dev/null)
      echo "-- answers: ${a:-MISSING}"; [ -n "$a" ] && wc -w $a
    fi
  } > $o 2>&1
  echo "$X ($task) -> $o"
done
