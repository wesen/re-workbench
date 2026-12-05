"""The bench's agent: a model with one tool, eval(code), which runs JavaScript in the current workspace.

eval() runs after the workspace script, so the script's variables are there. Its last expression is the result
(nodes are worked out). The same code can query (bin, fn, calls, …), change the workspace (workspace.*), make or
open workspaces (workspaces.*) and apply changes (apply()). Everything the agent changes in the UI is written into
the workspace script, like the person's changes.

Providers:
  anthropic  the Anthropic Messages API (ANTHROPIC_API_KEY; ANTHROPIC_BASE_URL optional)
  mock       for tests and offline use: runs the code in a message that starts with `eval:` or holds a ```js block
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from binqlib.errors import BinqError

GUIDE = Path(__file__).with_name('ui') / 'agent.md'
TOOL = {
    'name': 'eval',
    'description': ('Run JavaScript in the current ninq workspace, after its script (its variables are in scope). '
                    'The value of the last expression is returned; nodes (queries) are worked out and come back with evidence. '
                    'Use it to query binaries (bin, fn, calls, refs, il, origin, …), to change the workspace (workspace.addTile, '
                    'workspace.select, workspace.dock, workspace.edit, workspace.write, …), to make or open workspaces (workspaces.*), '
                    'and to apply changes such as renames (apply(node)). Every UI change is written into the workspace script.'),
    'input_schema': {'type': 'object', 'properties': {'code': {'type': 'string', 'description': 'JavaScript to run'}}, 'required': ['code']},
}
MAX_STEPS = 16
RESULT_LIMIT = 12000


class Agent:
    def __init__(self, app, provider='anthropic', model=None):
        self.app = app
        self.provider = provider
        self.model = model or os.environ.get('NINQ_MODEL', 'claude-sonnet-5-5')
        self.lock = threading.Lock()
        self.messages = []           # the conversation, in the API's shape
        self.log, self.seq = [], 0   # what the sidebar shows
        self.status = 'idle'
        self.workspace = None
        self.thread = None
        self.cancel = False
        self.target = None           # where this turn's eval() runs: the workspace, or its proposal

    def describe(self):
        ready = self.provider == 'mock' or bool(os.environ.get('ANTHROPIC_API_KEY'))
        return {'provider': self.provider, 'model': self.model if self.provider != 'mock' else 'mock', 'ready': ready, 'status': self.status,
                'why': None if ready else 'Set ANTHROPIC_API_KEY before starting ninq ui to talk to the agent. The JS console works without it.'}

    def add(self, kind, **data):
        with self.lock:
            self.seq += 1
            self.log.append({'seq': self.seq, 'kind': kind, 'time': time.time(), **data})
        self.app.event('agent', what=kind)

    def entries(self, since=0):
        with self.lock:
            return {'status': self.status, 'workspace': self.workspace, 'target': self.target, 'entries': [e for e in self.log if e['seq'] > since], 'agent': self.describe()}

    def reset(self):
        if self.status == 'running': raise BinqError('The agent is working; stop it first')
        with self.lock:
            self.messages, self.log = [], []
        self.add('status', text='New conversation')
        return {'ok': True}

    def stop(self):
        self.cancel = True
        return {'stopping': self.status == 'running'}

    # --- a turn ------------------------------------------------------------------------------------------------
    def send(self, text, workspace, mode='ask'):
        if workspace: self.workspace = workspace
        if not self.workspace: raise BinqError('Open a workspace first')
        if mode == 'js':                      # the console: the same tool, run by the person
            self.target = self.workspace
            self.add('eval', code=text, by='person')
            out = self.run_eval(text)
            self.add('result', result=out, by='person')
            return {'status': self.status}
        if self.status == 'running': raise BinqError('The agent is still working on the last message')
        info = self.describe()
        if not info['ready']: raise BinqError(info['why'])
        # propose: the agent changes a copy of the bench (its proposal), which the person then accepts or rejects
        self.target = self.app.propose(self.workspace) if mode == 'propose' else self.workspace
        self.add('user', text=text, mode=mode, target=self.target)
        self.messages.append({'role': 'user', 'content': text if mode != 'propose' else
                              f'[You are working on {self.target}, a proposal: a copy of {self.workspace}. What you change there, the person reviews, then accepts or rejects.]\n\n{text}'})
        self.status, self.cancel = 'running', False
        self.thread = threading.Thread(target=self.turn, daemon=True)
        self.thread.start()
        return {'status': self.status}

    def turn(self):
        try:
            for _ in range(MAX_STEPS):
                if self.cancel:
                    self.add('status', text='Stopped')
                    break
                reply = self.call()
                content = reply.get('content') or []
                self.messages.append({'role': 'assistant', 'content': content})
                uses = []
                for block in content:
                    if block.get('type') == 'text' and block.get('text', '').strip(): self.add('text', text=block['text'])
                    if block.get('type') == 'tool_use': uses.append(block)
                if not uses: break
                results = []
                for use in uses:
                    code = (use.get('input') or {}).get('code', '')
                    self.add('eval', code=code, by='agent')
                    out = self.run_eval(code)
                    self.add('result', result=out, by='agent')
                    text = json.dumps(out, ensure_ascii=False, default=str)
                    if len(text) > RESULT_LIMIT: text = text[:RESULT_LIMIT] + f'… ({len(text)} characters; ask for less, e.g. .limit(20))'
                    results.append({'type': 'tool_result', 'tool_use_id': use['id'], 'content': text, 'is_error': 'error' in out})
                self.messages.append({'role': 'user', 'content': results})
            else:
                self.add('status', text=f'Stopped after {MAX_STEPS} steps')
        except Exception as exc:
            self.add('error', text=f'{type(exc).__name__}: {exc}')
            if self.messages and self.messages[-1]['role'] == 'user' and isinstance(self.messages[-1]['content'], str):
                self.messages.pop()             # let the person send it again
        finally:
            self.status = 'idle'
            if self.target and self.target != self.workspace:
                self.app.event('proposal', name=self.workspace, what='updated', proposal=self.app.proposal_of(self.workspace))
            self.app.event('agent', what='done')

    def run_eval(self, code):
        name = self.target or self.workspace
        try:
            out = self.app.runner(name).eval(self.app.workspaces.read(name), code, self.app.overlay(name))
        except BinqError as exc:
            out = {'error': str(exc)}
        for kind, target in out.get('changed') or []:
            if kind in ('open', 'create'): self.workspace = self.target = target
        if out.get('changed'): self.app.event('script', name=name, by='agent')
        return out

    # --- providers -------------------------------------------------------------------------------------------
    def system(self):
        ctx = self.app.context(self.target or self.workspace)
        guide = GUIDE.read_text() if GUIDE.exists() else ''
        others = ', '.join(w['name'] for w in self.app.workspaces.list())
        return (guide + '\n\n# Now\n\n'
                + f"Workspace: {ctx.get('name')} ({ctx.get('title', '')}). Other workspaces: {others}.\n"
                + (f"The script has a problem: {ctx['problem']}\n" if ctx.get('problem') else '')
                + 'Tiles: ' + json.dumps(ctx.get('tiles', {}), ensure_ascii=False)[:6000] + '\n'
                + 'Selection: ' + json.dumps(ctx.get('selection', {}), ensure_ascii=False)[:2000] + '\n'
                + 'Params: ' + json.dumps(ctx.get('params', []), ensure_ascii=False)[:1500] + '\n\n'
                + 'The workspace script:\n```js\n' + (ctx.get('script') or '')[:20000] + '\n```\n')

    def call(self):
        if self.provider == 'mock': return self.mock()
        key = os.environ.get('ANTHROPIC_API_KEY')
        base = os.environ.get('ANTHROPIC_BASE_URL', 'https://api.anthropic.com').rstrip('/')
        body = json.dumps({'model': self.model, 'max_tokens': 4096, 'system': self.system(), 'tools': [TOOL], 'messages': self.messages}).encode()
        req = urllib.request.Request(base + '/v1/messages', data=body, method='POST', headers={
            'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode(errors='replace')[:500]
            raise BinqError(f'The model API said {exc.code}: {detail}') from None
        except urllib.error.URLError as exc:
            raise BinqError(f'Could not reach the model API: {exc.reason}') from None

    def mock(self):
        """Runs code the person gave it; then says what came back. No model involved."""
        last = self.messages[-1]
        if last['role'] == 'user' and isinstance(last['content'], list):      # tool results: summarise and stop
            r = last['content'][0]
            return {'content': [{'type': 'text', 'text': ('That failed: ' if r.get('is_error') else 'Done. ') + r['content'][:300]}], 'stop_reason': 'end_turn'}
        text = re.sub(r'^\[[^\]]*\]\n\n', '', last['content'])       # the note a proposal starts with
        m = re.search(r'```(?:js|javascript)?\n(.*?)```', text, re.S)
        code = m.group(1) if m else (text[5:].strip() if text.lower().startswith('eval:') else None)
        if not code:
            return {'content': [{'type': 'text', 'text': 'I am the offline mock agent: start a message with eval: or include a ```js block, and I will run it.'}],
                    'stop_reason': 'end_turn'}
        return {'content': [{'type': 'text', 'text': 'Running it.'}, {'type': 'tool_use', 'id': f'mock{self.seq}', 'name': 'eval', 'input': {'code': code}}],
                'stop_reason': 'tool_use'}
