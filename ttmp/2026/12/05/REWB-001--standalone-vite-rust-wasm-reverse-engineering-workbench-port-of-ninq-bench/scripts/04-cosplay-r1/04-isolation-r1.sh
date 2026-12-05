#!/usr/bin/env bash
# Did a cell look outside its worktree? From the Pi sessions (extracted by the kit's 14-extract-pi-sessions.mjs):
# commands and reads that name the main checkout, the coordinator folder, another cell's worktree, or enumerate refs.
set -u
C=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay
K=/home/manuel/code/wesen/go-go-golems/go-go-parc/Research/playbooks/agents/scripts/agent-design-review
node $K/14-extract-pi-sessions.mjs $C/kit cosplay-r1
for X in A B C D; do
  x=${X,,}
  others=$(echo a b c d ref | tr ' ' '\n' | grep -v "^$x$" | sed 's/^/cosplay-r1-/' | paste -sd'|')
  pat="re-workbench/|re-workbench\$|re-workbench-cosplay|($others)|--all|for-each-ref|worktree list|branch -a"
  hits=$(cat $C/kit/cosplay-r1/extract/$X/commands.tsv $C/kit/cosplay-r1/extract/$X/reads.tsv 2>/dev/null | grep -E -- "$pat")
  echo "$X: $( [ -z "$hits" ] && echo clean || echo "$(echo "$hits" | wc -l) hit(s)")"
  [ -n "$hits" ] && echo "$hits" | cut -c1-240 | sed 's/^/    /'
done
