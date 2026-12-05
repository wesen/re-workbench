#!/usr/bin/env bash
# REWB cosplay, user track: Pi + LunaRoute deepseek-4.1-flash. A, B (task T: describe logger-dump.bin, headless) and C, D
# (task P: use the page through an isolated headless Playwright MCP, on a dev server the coordinator runs). Thinking and
# task per cell in results/u-config-key.json. Base: branch user-base (9512752). Never edit this file while it runs.
set -u
U=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay/u
W=/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees
E=/home/manuel/.pi/agent/npm/node_modules/@lunaroute/pi-extension/src/index.ts
A=/home/manuel/.pi/agent/extensions/pi-mcp-adapter/index.ts
L=$U/kit/logs; mkdir -p $L
for X in A B C D; do
  x=$(echo $X | tr A-Z a-z)
  effort=$(node -e 'console.log(require(process.argv[1])[process.argv[2]].effort)' $U/results/u-config-key.json $X)
  task=$(node -e 'console.log(require(process.argv[1])[process.argv[2]].task)' $U/results/u-config-key.json $X)
  s=$U/kit/sessions/$X; mkdir -p $s
  prompt="$(cat $U/prompts/common.md $U/prompts/$X.md | sed "s/<ID>/$X/g")"
  if [ "$task" = P ]; then EXT=(-e $A --mcp-config $U/mcp/$X.json); TOOLS=read,bash,edit,write,mcp; else EXT=(); TOOLS=read,bash,edit,write; fi
  ( cd $W/cosplay-u-$x && timeout 7200 pi -p --no-extensions -e $E "${EXT[@]}" --tools $TOOLS --model lunaroute/deepseek-4.1-flash \
      --thinking $effort --session-dir $s --append-system-prompt $U/prompts/policy.md "$prompt" < /dev/null > $L/$X.log 2>&1
    echo "$X exit $?" >> $L/exits.txt; grep -v '^Warning: ' $L/$X.log > $L/$X.last-message.md ) &
done
wait
