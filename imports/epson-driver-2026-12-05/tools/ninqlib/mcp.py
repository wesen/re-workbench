"""`ninq serve`: ninq as an MCP server (JSON-RPC 2.0 over stdin/stdout), so an agent can ask and edit.

Tools
  ninq_run     run a ninq script. Actions are dry runs unless the server was
               started with the abilities they need and the call says apply.
  ninq_params  the parameters a script declares (sliders, choices, ...)
  ninq_layer   the annotation layer of a binary, as text

Every call runs in its own process, with the server's limits: the abilities
given to `ninq serve --allow ...` and the folders given to --allow-write.
A call can ask for less, never for more.
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

from . import VERSION

NINQ = Path(__file__).resolve().parents[1] / 'ninq.py'
PROTOCOLS = ('2025-06-18', '2025-03-26', '2024-11-05')

TOOLS = [
    {'name': 'ninq_run',
     'description': 'Run a ninq script (JavaScript) against binaries. Reports come back as JSON, one per report() call. '
                    'Annotations, patches and emits are dry runs unless apply is true and the server allows them; '
                    'use edit(binary, {actor, policy}, b => ...) to make changes that a policy checks one by one.',
     'inputSchema': {'type': 'object', 'required': ['script'], 'properties': {
         'script': {'type': 'string', 'description': 'ninq JavaScript source'},
         'params': {'type': 'object', 'description': 'values for param.* declarations, by name', 'additionalProperties': True},
         'apply': {'type': 'boolean', 'description': 'carry out actions (needs the server to allow them)', 'default': False},
         'allow': {'type': 'array', 'items': {'type': 'string'}, 'description': "abilities to use for this call, from those the server has (for example 'write-db')"},
     }}},
    {'name': 'ninq_params',
     'description': 'The parameters a ninq script declares, with their kinds, ranges and default values.',
     'inputSchema': {'type': 'object', 'required': ['script'], 'properties': {'script': {'type': 'string'}}}},
    {'name': 'ninq_layer',
     'description': "A binary's annotation layer (names, comments, tags, types), as text. binary is a path or an epson: name.",
     'inputSchema': {'type': 'object', 'required': ['binary'], 'properties': {'binary': {'type': 'string'}, 'arch': {'type': 'string'}}}},
]


class Server:
    def __init__(self, args):
        self.args = args
        self.allowed = set(args.allow)

    # --- the process: one call -------------------------------------------------------------------------------
    def base(self):
        out = ['--state', self.args.state]
        if self.args.toy: out.append('--toy')
        for s in getattr(self.args, 'swap', []) or []: out += ['--swap', s]
        return out

    def ninq(self, argv, timeout=300):
        done = subprocess.run([sys.executable, str(NINQ), *argv], capture_output=True, text=True, timeout=timeout)
        return done.returncode, done.stdout, done.stderr

    def script_file(self, source):
        folder = Path(self.args.state) / 'mcp'
        folder.mkdir(parents=True, exist_ok=True)
        f = tempfile.NamedTemporaryFile('w', suffix='.js', dir=folder, delete=False, prefix='call-')
        f.write(source)
        f.close()
        return f.name

    def run(self, a):
        asked = set(a.get('allow') or [])
        extra = asked - self.allowed
        if extra: return self.error(f"The server doesn't allow {', '.join(sorted(extra))}. Start it with --allow {' --allow '.join(sorted(extra))}.")
        path = self.script_file(a['script'])
        argv = ['run', path, *self.base()]
        for k, v in (a.get('params') or {}).items(): argv += ['--param', f'{k}={v if isinstance(v, str) else json.dumps(v)}']
        for x in sorted(asked): argv += ['--allow', x]
        for w in self.args.allow_write: argv += ['--allow-write', w]
        if a.get('apply'): argv.append('--apply')
        try:
            code, out, err = self.ninq(argv)
        finally:
            Path(path).unlink(missing_ok=True)
        return self.result(code, out, err)

    def params(self, a):
        path = self.script_file(a['script'])
        try:
            code, out, err = self.ninq(['params', path, *self.base()])
        finally:
            Path(path).unlink(missing_ok=True)
        return self.result(code, out, err)

    def layer(self, a):
        argv = ['layer', a['binary'], *self.base()]
        if a.get('arch'): argv += ['--arch', a['arch']]
        return self.result(*self.ninq(argv))

    def result(self, code, out, err):
        text = out.strip()
        notes = err.strip()
        if code != 0:
            return self.error(notes or text or f'ninq stopped (exit {code})')
        content = [{'type': 'text', 'text': text or '(no reports)'}]
        if notes: content.append({'type': 'text', 'text': notes})
        return {'content': content, 'isError': False}

    def error(self, message):
        return {'content': [{'type': 'text', 'text': message}], 'isError': True}

    # --- JSON-RPC ---------------------------------------------------------------------------------------------
    def handle(self, msg):
        method, ident, p = msg.get('method'), msg.get('id'), msg.get('params') or {}
        if method == 'initialize':
            asked = p.get('protocolVersion')
            return {'protocolVersion': asked if asked in PROTOCOLS else PROTOCOLS[0],
                    'capabilities': {'tools': {'listChanged': False}},
                    'serverInfo': {'name': 'ninq', 'version': VERSION},
                    'instructions': 'ninq answers questions about compiled programs from JavaScript scripts. '
                                    'Start with ninq_run and a script such as: report(bin("epson:rastertoescpII").fns().count())'}
        if method == 'ping': return {}
        if method == 'tools/list': return {'tools': TOOLS}
        if method == 'tools/call':
            name, a = p.get('name'), p.get('arguments') or {}
            if name == 'ninq_run': return self.run(a)
            if name == 'ninq_params': return self.params(a)
            if name == 'ninq_layer': return self.layer(a)
            raise RpcError(-32602, f'No tool {name!r}')
        if ident is None: return None                       # notifications (initialized, cancelled, ...)
        raise RpcError(-32601, f'No method {method!r}')


class RpcError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def serve(args, stdin=sys.stdin, stdout=sys.stdout):
    server = Server(args)
    for line in stdin:
        line = line.strip()
        if not line: continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            stdout.write(json.dumps({'jsonrpc': '2.0', 'id': None, 'error': {'code': -32700, 'message': 'Parse error'}}) + '\n')
            stdout.flush()
            continue
        ident = msg.get('id')
        try:
            result = server.handle(msg)
            if ident is None: continue
            reply = {'jsonrpc': '2.0', 'id': ident, 'result': result}
        except RpcError as exc:
            reply = {'jsonrpc': '2.0', 'id': ident, 'error': {'code': exc.code, 'message': str(exc)}}
        except Exception as exc:                            # a tool failing is a result, not the server failing
            reply = {'jsonrpc': '2.0', 'id': ident, 'result': server.error(f'{type(exc).__name__}: {exc}')}
        stdout.write(json.dumps(reply) + '\n')
        stdout.flush()
    return 0
