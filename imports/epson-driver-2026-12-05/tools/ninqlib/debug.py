"""Watching programs run: crash reports, and debug() sessions.

On Linux both use gdb (its machine interface, MI). macOS writes its own
crash reports (.ips), so `ninq crash` is for Linux; debug() on macOS uses
lldb's Python module when it can be imported (untested here).

A crash report from `ninq crash` has the same shape as a macOS .ips file:
usedImages, threads with frames (imageIndex, imageOffset) and register
state, and the exception. So evidence.ips() reads both.
"""
from __future__ import annotations

import hashlib
import json
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

from binqlib.errors import BinqError

ARGS = {'x86_64': ['rdi', 'rsi', 'rdx', 'rcx', 'r8', 'r9'], 'arm64': [f'x{i}' for i in range(8)]}


def arch_name():
    m = platform.machine()
    return 'arm64' if m in ('arm64', 'aarch64') else 'x86_64'


# --- crash reports ------------------------------------------------------------------------------------------
def record_crash(program, out, stdin=None):
    if not shutil.which('gdb'): raise BinqError('ninq crash needs gdb', 'On macOS, use the crash reports macOS writes (~/Library/Logs/DiagnosticReports)')
    if not program: raise BinqError('ninq crash needs a program: ninq crash --out report.ips -- PROGRAM ARGS')
    prog = Path(program[0]).resolve()
    run = 'run ' + ' '.join(_quote(a) for a in program[1:]) + (f' < {_quote(stdin)}' if stdin else '')
    regs = ' '.join(ARGS[arch_name()] + (['rip', 'rsp', 'rbp'] if arch_name() == 'x86_64' else ['pc', 'sp', 'lr']))
    done = subprocess.run(['gdb', '-q', '-batch', '-ex', 'set pagination off', '-ex', run, '-ex', 'echo @@BT\\n', '-ex', 'bt',
                           '-ex', 'echo @@MAPS\\n', '-ex', 'info proc mappings', '-ex', 'echo @@SIG\\n', '-ex', 'p $_siginfo._sifields._sigfault.si_addr',
                           '-ex', 'echo @@REGS\\n', '-ex', f'info registers {regs}', '--args', str(prog)], capture_output=True, text=True, timeout=120)
    text = done.stdout + done.stderr
    sig = re.search(r'Program received signal (\w+)', text)
    if not sig:
        code = re.search(r'exited (normally|with code (\d+))', text)
        noise = ('[', 'Using host', '@@', 'warning:', 'The program', 'No ', 'Download', 'Inferior', 'Debuginfod', 'Enable debuginfod')
        said = [l for l in done.stdout.splitlines() if l.strip() and not l.startswith(noise) and not l.startswith('#')]
        how = 'exit 0' if code and code.group(1) == 'normally' else f'exit {int(code.group(2), 8)}' if code else 'it stopped'
        raise BinqError(f'{prog.name} did not crash ({how})', ('It printed: ' + ' | '.join(said[-3:])) if said else None)
    section = lambda name: text.split(f'@@{name}\n', 1)[1].split('@@', 1)[0] if f'@@{name}\n' in text else ''
    images, bases = [], {}
    for line in section('MAPS').splitlines():
        parts = line.split()
        if len(parts) >= 6 and parts[0].startswith('0x') and parts[3] == '0x0' and parts[-1].startswith('/'):
            path = parts[-1]
            if path not in bases:
                bases[path] = int(parts[0], 16)
                images.append({'name': Path(path).name, 'path': path, 'base': int(parts[0], 16), 'arch': arch_name(),
                               'sha256': hashlib.sha256(Path(path).read_bytes()).hexdigest() if Path(path).is_file() else None})
    order = {img['path']: i for i, img in enumerate(images)}
    frames = []
    for line in section('BT').splitlines():
        m = re.match(r'#(\d+)\s+(0x[0-9a-f]+) in (.+)$', line)
        if not m: continue
        pc, symbol = int(m.group(2), 16), re.sub(r' (?:from|at) \S+$', '', m.group(3))
        if symbol.endswith(')') and ' (' in symbol: symbol = symbol[:symbol.rfind(' (')]
        image = next((p for p, base in sorted(bases.items(), key=lambda x: -x[1]) if pc >= base), None)
        frame = {'symbol': symbol if symbol != '??' else None}
        if image is not None:
            frame.update({'imageIndex': order[image], 'imageOffset': pc - bases[image]})
        frames.append(frame)
    state = {}
    for line in section('REGS').splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[1].startswith('0x'): state[parts[0]] = {'value': int(parts[1], 16)}
    fault = re.search(r'= \(void \*\) (0x[0-9a-f]+)', section('SIG'))
    report = {'usedImages': images, 'faultingThread': 0, 'threads': [{'triggered': True, 'frames': frames, 'threadState': state}],
              'exception': {'type': sig.group(1), 'signal': sig.group(1), **({'address': fault.group(1)} if fault else {})}}
    header = {'app_name': prog.name, 'bug_type': '309', 'os_version': f'{platform.system()} {platform.release()}', 'written_by': 'ninq crash'}
    Path(out).write_text(json.dumps(header) + '\n' + json.dumps(report, indent=2) + '\n')
    return {'report': str(out), 'signal': sig.group(1), 'frames': len(frames)}


def safe(x):
    """Numbers JavaScript can't hold exactly (2**53 and up) go as hex text."""
    if isinstance(x, bool) or x is None: return x
    if isinstance(x, int): return x if abs(x) < 2 ** 53 else hex(x)
    if isinstance(x, dict): return {k: safe(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)): return [safe(v) for v in x]
    return x


def _quote(s):
    return "'" + str(s).replace("'", "'\\''") + "'"


# --- debug() --------------------------------------------------------------------------------------------------
def start(host, target_plan, options):
    host.engine.nodes, host.engine.keys = target_plan['nodes'], {}
    from binqlib.engine import Evidence
    host.engine.stack = [Evidence()]
    b = host.engine.value(target_plan['root'])
    from binqlib.macho import MachFile
    if isinstance(b, MachFile): b = b.arch()
    from binqlib import epson
    options = {**options, 'args': [str(epson.resolve(a, host.swaps)) if isinstance(a, str) and a.startswith('epson:') else a for a in options.get('args', [])]}
    if sys.platform == 'darwin': return LldbSession(host, b, options)
    return GdbSession(host, b, options)


class Session:
    count = 0

    def __init__(self, host, binary, options):
        Session.count += 1
        self.id, self.host, self.binary, self.options = Session.count, host, binary, options
        self.breakpoints = {}         # runtime address -> Hit (or None)
        self.last = None

    def evaluate(self, plan):
        e = self.host.engine
        e.nodes, e.keys = plan['nodes'], {}
        from binqlib.engine import Evidence
        e.stack = [Evidence()]
        return e.value(plan['root'])

    def static(self, runtime):
        return runtime - self.slide

    def step(self, r):
        return safe(self._step(r))

    def _step(self, r):
        what = r['what']
        if what == 'break':
            from binqlib.engine import Fn, Hit
            x = self.evaluate(r['plan'])
            at = []
            for item in (x if isinstance(x, list) else [x]):
                address = item.event.addr if isinstance(item, Hit) else item.address if isinstance(item, Fn) else int(item, 0) if isinstance(item, str) else int(item)
                self.set_break(address + self.slide)
                self.breakpoints[address + self.slide] = item if isinstance(item, Hit) else None
                at.append(hex(address))
            if not at: raise BinqError('breakAt(): nothing to stop at (no matches)')
            return {'at': at}
        if what == 'continue':
            stop = self.resume()
            self.last = stop
            return stop
        if what == 'regs': return self.registers()
        if what == 'arg': return self.register(ARGS[self.binary.arch][r['n']])
        if what == 'read': return self.read(int(r['address']) if not isinstance(r['address'], str) else int(r['address'], 16), r['size'])
        if what == 'frames': return self.frames()
        if what == 'value': return self.value(r['hole'] if 'hole' in r else self.evaluate(r['plan']))
        raise BinqError(f'debug: no step {what!r}')

    def value(self, x):
        """A value from the match this breakpoint was set on, read from the live registers when the call passes it as an argument.
        x is a hole's name, or a value from code (the same expression as one of the call's arguments)."""
        from binqlib.engine import CV
        from binqlib.values import strip, text
        hit = self.breakpoints.get(self.last_pc) if self.last else None
        if hit is None: raise BinqError('value() works when stopped at a breakpoint set on a call match', 'Stopped because: ' + str((self.last or {}).get('reason')))
        if isinstance(x, str):
            if x not in hit.holes: raise BinqError(f"The match here has no hole '{x}'", 'It has: ' + (', '.join(hit.holes) or 'none'))
            x = hit.holes[x]
            x = x if isinstance(x, CV) else CV(x, hit.fn.flow)
        if not isinstance(x, CV): raise BinqError("value() needs a hole's name or a value from code")
        for i, a in enumerate(hit.event.args or []):
            if a is x.e or strip(a) is strip(x.e) or (x.ctx is hit.fn.flow and text(a, hit.fn.flow) == text(x.e, x.ctx)):
                value = self.register(ARGS[self.binary.arch][i])
                out = {'value': value, 'as': f'argument {i}', 'basis': 'observed'}
                try:
                    raw = bytes.fromhex(self.read(value, 64) or '')
                    s = raw.split(b'\0', 1)[0]
                    if b'\0' in raw and 1 < len(s) and all(32 <= c < 127 for c in s): out['text'] = s.decode()
                except Exception:
                    pass
                return out
        raise BinqError('This value is not one of the call\'s arguments, so it can\'t be read at the breakpoint yet')


class GdbSession(Session):
    def __init__(self, host, binary, options):
        super().__init__(host, binary, options)
        if not shutil.which('gdb'): raise BinqError('debug() needs gdb on Linux')
        path = str(binary.file.path)
        self.proc = subprocess.Popen(['gdb', '--interpreter=mi2', '-q', path],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        self.read_until_prompt()
        self.mi('-gdb-set disable-randomization on')
        stdin = options.get('stdin')
        stdout = options.get('stdout')
        # `starti ARGS` replaces the program's arguments, so they go here, with the redirections
        command = ' '.join(['starti', *(_quote(a) for a in options.get('args', []))]) + (f' < {_quote(stdin)}' if stdin else '') + (f' > {_quote(stdout)}' if stdout else '')
        for k, v in (options.get('env') or {}).items(): self.console(f'set environment {k}={v}')
        self.console(command, wait_stop=True)
        maps = self.console('info proc mappings')
        base = next((int(l.split()[0], 16) for l in maps if path in l and ' 0x0 ' in l), None)
        from .ops_evidence import static_base
        self.slide = (base - static_base(binary)) if base is not None else 0
        self.last_pc = None

    def read_until_prompt(self, wait_stop=False):
        lines, stopped = [], None
        while True:
            line = self.proc.stdout.readline()
            if not line: raise BinqError('gdb stopped answering: ' + ' '.join(lines[-3:]))
            line = line.rstrip('\n')
            lines.append(line)
            if line.startswith('*stopped'): stopped = line
            if line.startswith('(gdb)') and (not wait_stop or stopped): return lines, stopped

    def mi(self, command, wait_stop=False):
        self.proc.stdin.write(command + '\n')
        self.proc.stdin.flush()
        lines, stopped = self.read_until_prompt(wait_stop)
        err = next((l for l in lines if l.startswith('^error')), None)
        if err: raise BinqError('gdb: ' + (re.search(r'msg="(.*)"', err) or [None, err])[1])
        return lines, stopped

    def console(self, command, wait_stop=False):
        lines, stopped = self.mi('-interpreter-exec console ' + json.dumps(command), wait_stop)
        return [json.loads(l[1:]) for l in lines if l.startswith('~')]

    def set_break(self, address):
        self.mi(f'-break-insert *{address:#x}')

    def resume(self):
        lines, stopped = self.mi('-exec-continue', wait_stop=True)
        reason = (re.search(r'reason="([^"]+)"', stopped or '') or [None, 'stopped'])[1]
        pc = re.search(r'addr="(0x[0-9a-f]+)"', stopped or '')
        self.last_pc = int(pc.group(1), 16) if pc else None
        if reason in ('exited-normally', 'exited'):
            code = re.search(r'exit-code="(\d+)"', stopped or '')
            return {'reason': 'exited', 'code': int(code.group(1), 8) if code else 0, 'pc': None, 'fn': None}
        signal = re.search(r'signal-name="([^"]+)"', stopped or '')
        where = re.search(r'from="([^"]+)"', stopped or '')
        func = re.search(r'func="([^"]+)"', stopped or '')
        out = {'reason': {'breakpoint-hit': 'breakpoint', 'signal-received': 'signal'}.get(reason, reason), 'basis': 'observed'}
        if signal: out['signal'] = signal.group(1)
        if where and Path(where.group(1)).resolve() != Path(self.binary.file.path).resolve():
            return {**out, 'pc': hex(self.last_pc), 'image': Path(where.group(1)).name, 'fn': func.group(1) if func and func.group(1) != '??' else None}
        static = self.static(self.last_pc) if self.last_pc is not None else None
        from .index import containing
        start = containing(self.binary, static) if static is not None else None
        return {**out, 'pc': hex(static) if static is not None else None, 'image': Path(self.binary.file.path).name,
                'fn': self.binary.function_names.get(start) if start is not None else None}

    def register(self, name):
        lines, _ = self.mi(f'-data-evaluate-expression ${name}')
        m = re.search(r'value="(-?\d+)', next(l for l in lines if l.startswith('^done')))
        return int(m.group(1)) & (1 << 64) - 1 if m else None

    def registers(self):
        return {r: self.register(r) for r in ARGS[self.binary.arch]}

    def read(self, address, size):
        lines, _ = self.mi(f'-data-read-memory-bytes {address:#x} {size}')
        m = re.search(r'contents="([0-9a-f]*)"', next(l for l in lines if l.startswith('^done')))
        return m.group(1) if m else None

    def frames(self):
        lines, _ = self.mi('-stack-list-frames')
        return re.findall(r'func="([^"]+)"', next(l for l in lines if l.startswith('^done')))

    def stop(self):
        try:
            self.proc.stdin.write('-gdb-exit\n')
            self.proc.stdin.flush()
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()


class LldbSession(Session):
    """macOS: lldb's Python module (from `xcrun lldb -P`). Not run where ninq was built."""

    def __init__(self, host, binary, options):
        super().__init__(host, binary, options)
        try:
            where = subprocess.run(['xcrun', 'lldb', '-P'], capture_output=True, text=True).stdout.strip()
            sys.path.insert(0, where)
            import lldb
        except Exception as exc:
            raise BinqError('debug() on macOS needs lldb\'s Python module', 'Install the Xcode command line tools') from exc
        self.lldb = lldb
        self.dbg = lldb.SBDebugger.Create()
        self.dbg.SetAsync(False)
        self.target = self.dbg.CreateTarget(str(binary.file.path), binary.arch, None, True, lldb.SBError())
        self.slide = 0                     # breakpoints use file addresses; lldb moves them when the program starts
        self.launch_options = options
        self.process = None
        self.last_pc = None

    def set_break(self, address):
        self.target.BreakpointCreateByAddress(address)

    def resume(self):
        lldb = self.lldb
        if self.process is None:
            info = lldb.SBLaunchInfo([str(a) for a in self.launch_options.get('args', [])])
            if self.launch_options.get('stdin'): info.AddOpenFileAction(0, self.launch_options['stdin'], True, False)
            if self.launch_options.get('stdout'): info.AddOpenFileAction(1, self.launch_options['stdout'], False, True)
            error = lldb.SBError()
            self.process = self.target.Launch(info, error)
            if not error.Success(): raise BinqError('lldb could not start the program: ' + error.GetCString())
        else:
            self.process.Continue()
        thread = self.process.GetSelectedThread()
        frame = thread.GetFrameAtIndex(0)
        load = frame.GetPC()
        self.last_pc = frame.GetPCAddress().GetFileAddress()
        self.breakpoints = {k if k != load else self.last_pc: v for k, v in self.breakpoints.items()}
        return {'reason': str(thread.GetStopReason()), 'pc': hex(self.last_pc), 'fn': frame.GetFunctionName(), 'basis': 'observed'}

    def register(self, name):
        frame = self.process.GetSelectedThread().GetFrameAtIndex(0)
        return frame.FindRegister(name).GetValueAsUnsigned()

    def registers(self):
        return {r: self.register(r) for r in ARGS[self.binary.arch]}

    def read(self, address, size):
        error = self.lldb.SBError()
        return self.process.ReadMemory(address, size, error).hex()

    def frames(self):
        thread = self.process.GetSelectedThread()
        return [thread.GetFrameAtIndex(i).GetFunctionName() for i in range(thread.GetNumFrames())]

    def stop(self):
        if self.process: self.process.Kill()
        self.lldb.SBDebugger.Destroy(self.dbg)
