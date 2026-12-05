#!/usr/bin/env bash
# Did a cell look outside its worktree and the shared folder? (round-1's 04-isolation-r1.sh, for round 2's 8 cells)
# Usage: 04-isolation-r2.sh <kit round dir name, e.g. cosplay-r2 or turn2>
set -u
r=${1:-cosplay-r2}
C=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay
K=/home/manuel/code/wesen/go-go-golems/go-go-parc/Research/playbooks/agents/scripts/agent-design-review
node $K/14-extract-pi-sessions.mjs $C/r2/kit cosplay-r2 > /dev/null
for X in A B C D E F G H; do
  x=${X,,}
  others=$(echo a b c d e f g h | tr ' ' '\n' | grep -v "^$x$" | sed 's/^/cosplay-r2-/' | paste -sd'|')
  pat="re-workbench/|re-workbench\$|re-workbench-cosplay|re-workbench-worktrees/(cosplay-r1|judge)|($others)|--all|for-each-ref|worktree list|branch -a|\.venv-golden"
  hits=$(cat $C/r2/kit/cosplay-r2/extract/$X/commands.tsv $C/r2/kit/cosplay-r2/extract/$X/reads.tsv 2>/dev/null | grep -E -- "$pat")
  echo "$X: $( [ -z "$hits" ] && echo clean || echo "$(echo "$hits" | wc -l) hit(s)")"
  [ -n "$hits" ] && echo "$hits" | cut -c1-240 | sed 's/^/    /'
done
