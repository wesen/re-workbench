#!/usr/bin/env bash
# REWB cosplay round 2, turn 1 (design): Pi + LunaRoute deepseek-4.1-flash, thinking high (A C F G) and low (B D E H),
# tasks S (sections in the browser) and W (workspace.* in eval, POST /state), two runs each; key in results/.
# Base e678a11. Never edit this file while it runs; copy it instead.
set -u
K=/home/manuel/code/go-go-golems-placeholder
K=/home/manuel/code/wesen/go-go-golems/go-go-parc/Research/playbooks/agents/scripts/agent-design-review
C=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay
E=/home/manuel/.pi/agent/npm/node_modules/@lunaroute/pi-extension/src/index.ts
export REPO=/home/manuel/code/wesen/2026-12-05--re-workbench BASE=e678a11 OUT=$C/r2/kit \
  WORKTREES=/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees AGENT_TIMEOUT=5400 \
  DEV_INSTRUCTIONS_FILE=$C/r2/prompts/policy.md MODEL=lunaroute/deepseek-4.1-flash \
  PI_FLAGS="--no-extensions --no-mcp -e $E --tools read,bash,edit,write"
mkdir -p $OUT
EFFORT=high bash $K/12-launch-pi-round.sh cosplay-r2 $C/r2/prompts A C F G > $OUT/launch-high.log 2>&1 &
EFFORT=low bash $K/12-launch-pi-round.sh cosplay-r2 $C/r2/prompts B D E H > $OUT/launch-low.log 2>&1 &
wait
