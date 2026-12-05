#!/usr/bin/env bash
# REWB cosplay round 1: Pi + LunaRoute deepseek-4.1-flash, thinking low and high, two tasks (E: port eval(); Q: intern
# orientation questions), one cell each, blind letters from results/r1-config-key.json. Base 022a2a6.
# Uses the playbook kit's Pi launcher. Never edit this file while it runs; copy it instead.
set -u
K=/home/manuel/code/wesen/go-go-golems/go-go-parc/Research/playbooks/agents/scripts/agent-design-review
C=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay
E=/home/manuel/.pi/agent/npm/node_modules/@lunaroute/pi-extension/src/index.ts
export REPO=/home/manuel/code/wesen/2026-12-05--re-workbench BASE=022a2a6 OUT=$C/kit \
  WORKTREES=/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees AGENT_TIMEOUT=5400 \
  DEV_INSTRUCTIONS_FILE=$C/prompts/policy.md MODEL=lunaroute/deepseek-4.1-flash \
  PI_FLAGS="--no-extensions --no-mcp -e $E --tools read,bash,edit,write"
EFFORT=high bash $K/12-launch-pi-round.sh cosplay-r1 $C/prompts/r1 A B > $C/kit/launch-high.log 2>&1 &
EFFORT=low bash $K/12-launch-pi-round.sh cosplay-r1 $C/prompts/r1 C D > $C/kit/launch-low.log 2>&1 &
wait
