#!/usr/bin/env bash
# Resume cosplay-r2 cells for a later turn, each with its own prompt: <prompt-dir>/<item>.md ("<ID>" replaced), the
# thinking level from results/r2-config-key.json. Like the kit's 13-resume-pi-round.sh, but per-item prompts.
# Usage: 03-resume-turn.sh <turn> <prompt-dir> <item>...   (logs in r2/kit/<turn>/logs)
set -u
turn=$1; pd=$2; shift 2
C=/home/manuel/code/wesen/2026-12-05--re-workbench-cosplay
E=/home/manuel/.pi/agent/npm/node_modules/@lunaroute/pi-extension/src/index.ts
W=/home/manuel/code/wesen/2026-12-05--re-workbench-worktrees
L=$C/r2/kit/$turn/logs; mkdir -p "$L"
for item in "$@"; do
  effort=$(node -e 'console.log(require(process.argv[1])[process.argv[2]].effort)' $C/r2/results/r2-config-key.json $item)
  s=$(ls $C/r2/kit/cosplay-r2/sessions/$item/*.jsonl | head -1)
  prompt="$(sed "s/<ID>/$item/g" "$pd/$item.md")"
  ( cd $W/cosplay-r2-${item,,} && timeout "${AGENT_TIMEOUT:-10800}" pi -p --no-extensions --no-mcp -e $E --tools read,bash,edit,write \
      --model lunaroute/deepseek-4.1-flash --thinking $effort --session "$s" --append-system-prompt $C/r2/prompts/policy.md \
      "$prompt" < /dev/null > "$L/$item.log" 2>&1
    echo "$item exit $?" >> "$L/exits.txt"; grep -v '^Warning: ' "$L/$item.log" > "$L/$item.last-message.md" ) &
done
wait
