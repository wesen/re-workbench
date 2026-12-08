# Changelog

## 2026-12-05

- Initial workspace created

## 2026-12-06

The agent in the browser: agent.py's loop in the worker, the Messages API through @anthropic-ai/sdk with a key given in the sidebar, the mock, the console; 9 tests, browser check (64bf872)

### Related Files

- /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/worker/agent.ts — The agent

## 2026-12-06

System prompt frozen; each turn's Now appended as a system message, so thinking blocks stay bound to their prompt (7ab052d).

### Related Files

- /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/worker/agent.ts — SYSTEM and turn()
