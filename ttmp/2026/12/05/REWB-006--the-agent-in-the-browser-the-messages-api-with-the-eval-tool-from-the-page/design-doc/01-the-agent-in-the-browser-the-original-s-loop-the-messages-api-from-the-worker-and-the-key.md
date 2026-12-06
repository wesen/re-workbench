---
Title: 'The agent in the browser: the original''s loop, the Messages API from the worker, and the key'
Ticket: REWB-006
Status: active
Topics:
    - agent
    - frontend
    - worker
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/test/agent.test.ts
      Note: Canned-reply tests of the loop and the request
    - Path: repo://web/src/ui/AgentPanel.tsx
      Note: The sidebar and key form
    - Path: repo://web/src/worker/agent.ts
      Note: |-
        The agent: loop, tool, prompt, SDK client, mock
        SYSTEM frozen; the Now appended per turn (§8)
ExternalSources: []
Summary: The original's agent (one eval tool, 16 steps, the guide agent.md) ported into the bench worker, calling the Messages API with the official TypeScript SDK and a key the person gives the page; a mock provider for offline use and tests.
LastUpdated: 2026-12-05T23:55:24.720744955-05:00
WhatFor: Implementing and reviewing REWB-006.
WhenToUse: Before changing the agent, its prompt, its tool, or how the key is kept.
---

# The agent in the browser: the original's loop, the Messages API from the worker, and the key

The original's bench has an agent: a model that can run JavaScript in the open workspace through one tool, `eval`.
The person asks it something in a sidebar; it runs queries and changes the bench, and the sidebar shows each step.
The port has the sidebar's frame and the line "The agent arrives in phase 5". This document ports the agent.

## 1. What the original does

`ninqlib/agent.py` (191 lines) is the whole agent. Its parts:

| Part | Original | Notes |
|---|---|---|
| Tool | `eval(code)`: "Run JavaScript in the current ninq workspace, after its script …" | one tool, `input_schema: { code: string }` |
| Loop | at most `MAX_STEPS = 16` model calls a turn; each `tool_use` runs, its result goes back as `tool_result` | `is_error` when the result has `error` |
| Results | JSON of the eval's answer, cut at `RESULT_LIMIT = 12000` characters with a hint ("ask for less, e.g. .limit(20)") | |
| System prompt | `ui/agent.md` (the guide), then "# Now": the workspace, other workspaces, the script's problem, tiles (6000 chars), selection, params, and the script (20000 chars) | built for every call, from `App.context(name)` |
| Model call | `POST /v1/messages`, `model`, `max_tokens: 4096`, `system`, `tools`, `messages`; key from `ANTHROPIC_API_KEY` | default model `claude-sonnet-5-5` (`NINQ_MODEL`) |
| Modes | `ask`; `js` (the person runs `eval` themselves, the console); `propose` (the agent works on a copy) | `propose` needs proposals, not ported |
| Sidebar | entries `user`, `text`, `eval`, `result`, `status`, `error`, read with `GET agent?since=` after each `agent` event | Stop, New chat |
| Mock | runs the code in a message that starts with `eval:` or holds a ```` ```js ```` block, then says what came back | for tests and offline use |

When an eval changes the workspace, the original emits a `script` event `by: 'agent'`, and the page reloads the
bench. When an eval opens or creates a workspace, the agent follows it.

## 2. Where the agent runs: in the worker

The agent stays next to the App, as in the original: in the bench worker. The worker already handles the page's
requests one at a time; the agent adds a turn that runs while requests are still answered. A turn awaits the model
call (a network request), runs the evals, and calls the model again.

An eval must not interleave with a request: both change the workspace, and the App's code assumes one change at a
time. The worker therefore runs each of the agent's evals on the same chain as the page's requests (`serial(fn)` in
`bench.worker.ts`), so an eval waits for the request in progress and the next request waits for the eval. The model
call is not on the chain: while the model thinks, the page works as usual.

## 3. The model call: the official SDK, from the worker

The call uses `@anthropic-ai/sdk` (TypeScript, 1.17.0), `client.messages.create(…)`, as the claude-api skill asks for
TypeScript code. The SDK refuses to run in a browser unless the client is created with `dangerouslyAllowBrowser:
true`, which also sends the header `anthropic-dangerous-direct-browser-access: true` that the API requires for a call
made from a page. The worker counts as a browser.

What changes from the original's request:

- `max_tokens: 16000` instead of 4096. Newer models think before they answer, and thinking counts against
  `max_tokens`; 4096 leaves little room for a tool call after it.
- The system prompt is two blocks: the guide, marked `cache_control: { type: 'ephemeral' }`, and the "# Now" block.
  The guide is the same in every call of a conversation, so caching it saves its tokens from the second call on; the
  "Now" block changes after evals and is not cached.
- Errors are told apart by the SDK's classes (`AuthenticationError`, `RateLimitError`, `APIConnectionError`,
  `APIError` with its `status`), not by text.
- `stop_reason` `refusal` and `max_tokens` end the turn with a status line saying so.

The default model stays the original's, `claude-sonnet-5-5`; the sidebar offers `claude-opus-5-5` and
`claude-haiku-5-5` as well, and the mock.

## 4. The key

The original reads the key from its environment; a page has none. The person pastes a key into the sidebar. The page
sends it to the worker (`POST agent/config { key, model }`, a route `server.py` does not have), which keeps it in
memory for the client. The page keeps it in `sessionStorage` (gone when the tab closes), or in `localStorage` if the
person ticks "Remember in this browser", and sends it again when the worker starts.

A key in a page can be read by any script that runs on the page's origin. The app loads no script from elsewhere,
and the sidebar says where the key is kept. This is the risk the SDK's option name refers to; for a tool a person runs
for themselves it is the usual trade, and the local runner (REWB-007) can later keep the key outside the page.

## 5. The App's side

- `App.context(name)`: the original's (`server.py:707-717`): name, title, script, problem, tiles with `preview`,
  selection, nav, params, slices. The port adds the engine ops the bench is replayed for, so the agent knows which
  queries cannot run here.
- `App.agentEval(name, code)`: the original's `run_eval`: `Runner.eval` after the golden is loaded (as `App.eval`);
  a `BinqError` becomes `{ error }`; `open`/`create` changes move the agent to that workspace; a change emits
  `script` `by: 'agent'`.
- Routes: `GET agent?since=`, `POST agent { message, workspace, mode }`, `POST agent/stop`, `POST agent/reset` (as
  `server.py`), and `POST agent/config` (the port's). `info().agent` is the agent's `describe()`.

## 6. Tests

- The loop against canned answers: the client gets a `fetch` that returns a `tool_use` of `eval` first and a text
  answer second. The test checks the request (model, tools, the two system blocks, the browser header), that the
  eval ran in the workspace and changed it, that its result went back as `tool_result`, and the entries.
- The step limit, a result over 12000 characters, an API error (a 401 answer), Stop.
- The mock provider, as the original's tests use it.
- Browser: the mock from the sidebar (`eval: …`), the console mode, and the key form; a real call only when a key is
  available.

## 7. As built

The agent is in `web/src/worker/agent.ts`, the sidebar in `web/src/ui/AgentPanel.tsx`, the key's storage in
`web/src/app/agentKey.ts`. What differs from §1–§6, and why:

- **Two headers differ from the original's request, both the SDK's.** `@anthropic-ai/sdk` 1.x sends API version
  `2026-10-21` (the original sends `2023-06-01`) and sends the key as `Authorization: Bearer <key>` (the original:
  `x-api-key`). The version's changes are the removal of `temperature`/`top_p`/`top_k`, no `document` blocks in
  assistant turns and no `citations` on user text (claude-api skill, `shared/api-version-migration.md`); the agent
  sends none of these. The API's CORS preflight allows every header the SDK sends from any origin
  (`access-control-allow-origin: *`, checked with an `OPTIONS` request on 2026-12-06).
- **The console must not queue behind itself.** `POST agent` with mode `js` is a request, so it already runs on
  the worker's chain; an eval queued on the same chain would wait for the request that waits for it. The agent's
  host therefore has two doors: `evalIn` (queued: the model's evals, which run between requests) and `evalNow` (for
  the console). `App.context`, which may run the script, is queued as well.
- **`agent/config` takes `baseURL` too**, for tests and for a proxy a person runs; the sidebar does not offer it.
- **The drawer starts open** unless this browser closed it, as the original's (`app.js:1366`); before REWB-006 it
  started closed.
- **A reload starts a new worker**, so the conversation is gone after a reload, as it is after the original
  server restarts; the key setting comes back (sessionStorage, or localStorage when remembered).
- Not ported: Propose (needs proposals; the radio button is there, disabled, with a title saying so).

Evidence: `web/src/test/agent.test.ts` (9 tests); `scripts/01-browser-check-agent.mjs` (the mock, the console, a
reload, and the SDK in the worker against a `baseURL` on the dev server answered by Playwright).

## 8. Correction: the system prompt is frozen; the Now goes into the messages

Added after the build (REWB-006 diary, Step 3). §3 kept `agent.py`'s shape: the system prompt was the guide and the
"# Now" block, rebuilt for every model call, so after an eval changed the workspace the next call sent a different
`system`. On the models the sidebar offers (Claude Sonnet 5.5, Opus 5.5, Haiku 5.5), adaptive thinking is on by default
and a thinking block is bound to the conversation it came from: the `system` prompt, the `tools` and every earlier
message must be unchanged when the block is sent back. With a rebuilt `system`, a request that sends back the
previous step's thinking may get a 400 (`Invalid signature in thinking block. The block is bound to a different
conversation.`), or, without the 400, the model reads thinking about a prompt it no longer has. The canned tests could
not show this: their replies have no thinking blocks.

As built now:

- `system` is the guide alone (`SYSTEM`, cached), the same in every request of every conversation.
- At the start of each turn the "# Now" is appended after the user's message as a `{ role: 'system' }` message. For a
  model that does not take system messages (Claude Sonnet 5), it is a text block before the question in the user's
  turn. Nothing already sent is rebuilt.
- Within a turn the model learns of a change from the eval's answer (`changed`), not from a rebuilt Now; the next
  turn's Now shows the workspace as it is then.
- A turn that got no reply (an error, or Stop before the first reply) is taken off the end of `messages`, since a
  system message must be followed by an assistant turn.
- The test checks the property itself: the second request's `system` and the first request's messages repeat
  byte for byte, and the next turn repeats the whole of the previous request.
