"""Follow every path through one function and record what it does."""
from __future__ import annotations

from .errors import BinqError
from .flow import Event, analyze, call_name, never_returns, selector, split_add
from .lifters import lifter
from .match import Matcher
from .state import CONVENTIONS, State
from .values import E, FALSE, TRUE, const, extract, leaf, make, resize, rewrite, signed, stack_offset, strip, walk

MAX_PATHS, MAX_TURNS, MAX_STEPS = 4000, 3, 20000


class Path:
    __slots__ = ('state', 'pc', 'facts', 'subst', 'turns', 'steps', 'counts', 'events', 'called')

    def __init__(self, state, pc):
        self.state, self.pc, self.facts, self.subst = state, pc, [], {}
        self.turns, self.steps, self.counts, self.events, self.called = {}, 0, {}, [], False

    def fork(self):
        p = object.__new__(Path)
        for n in self.__slots__: setattr(p, n, getattr(self, n))
        p.state, p.facts, p.subst = self.state.copy(), list(self.facts), dict(self.subst)
        p.turns, p.counts, p.events = dict(self.turns), dict(self.counts), list(self.events)
        return p


class Explorer:
    """One exploration with some inputs named and some fixed to numbers."""

    def __init__(self, binary, address, effect, inputs=None, assume=(), known=None, limits=None):
        self.binary, self.address, self.effect = binary, address, effect
        self.flow = analyze(binary, address)
        self.inputs, self.assume, self.known = inputs or {}, assume, known or {}
        known_limits = {'paths': MAX_PATHS, 'turns': MAX_TURNS, 'steps': MAX_STEPS}
        for name in limits or {}:
            if name not in known_limits: raise BinqError(f"There is no limit called '{name}'", 'Limits: ' + ', '.join(known_limits))
        self.limits = {**known_limits, **(limits or {})}
        self.conv, self.lift = CONVENTIONS[binary.arch], lifter(binary.arch)
        self.calls, self.named, self.matcher = {}, {}, Matcher(self)
        self.used_inputs, self.later_inputs = set(), False
        self.input_bits = {}
        self.outcomes, self.cut, self.timed_out = [], [], False

    # --- context used by patterns and text -------------------------------------------
    def phi_options(self, e): return None
    def string_at(self, a): return self.binary.string_at(a)

    def call_text(self, key, depth=0):
        from .flow import describe_call
        ev = self.calls.get(key)
        return describe_call(self, ev, depth) if ev else 'a call'

    # --- inputs --------------------------------------------------------------------------
    def rename(self, e):
        """A fresh leaf may really be a named input or an assumed number."""
        if e in self.named: return self.named[e]
        result = e
        for pattern, value in self.assume:
            if self.matcher.value(pattern, e, {}):
                result = const(value, e.w)
                break
        else:
            for name, pattern in self.inputs.items():
                part = self._input_part(name, pattern, e)
                if part is not None:
                    result = part
                    break
        self.named[e] = result
        return result

    def _input_part(self, name, pattern, e):
        if pattern['p'] == 'field' and pattern.get('bytes') and e.op == 'load':
            base, off = split_add(e.args[0])
            off = signed(off, 64)
            start, size = pattern['offset'], pattern['bytes']
            if not (start <= off and off + e.w // 8 <= start + size) or not self.matcher.value(pattern['base'], base, {}): return None
            shift, bits = (off - start) * 8, size * 8
        elif self.matcher.value(pattern, e, {}):
            shift, bits = 0, e.w
        else:
            return None
        self.used_inputs.add(name)
        self.input_bits[name] = max(self.input_bits.get(name, 0), bits)
        if e.op == 'load' and e.args[1].args[0] != 'start': self.later_inputs = True
        whole = const(self.known[name]) if name in self.known else leaf('input', 64, name)
        return extract(whole, shift, e.w)

    # --- running ------------------------------------------------------------------------------
    def run(self):
        s = State(self.conv, self.binary, self.flow.bounds)
        s.namer = self.rename
        for r in self.conv.args:
            s.regs[r] = self.rename(s.regs[r])
        self.arg_inputs, self.used_inputs = self.used_inputs, set()      # arguments count only if something depends on them
        todo = [Path(s, self.address)]
        while todo:
            if len(self.outcomes) + len(todo) > self.limits['paths']:
                self.cut.append(f"more than {self.limits['paths']} paths")
                break
            self._follow(todo.pop(), todo)
        return self

    def depends_on(self):
        """Inputs that appear in any condition or result."""
        return {x.args[0] for facts, _, value, _ in self.outcomes for e in [*facts, *([value] if value is not None and isinstance(value, E) else [])]
                for x in walk(e) if x.op == 'input'}

    def used(self):
        """Unchecked calls that any outcome relies on."""
        return frozenset().union(*(path.state.used for *_, path in self.outcomes))

    def finish(self, path, kind, value=None):
        if isinstance(value, E): value = rewrite(value, lambda e: path.subst.get(e))
        self.outcomes.append((list(path.facts), kind, value, path))

    def _follow(self, path, todo):
        flow, s = self.flow, path.state
        while True:
            path.steps += 1
            if path.steps > self.limits['steps']:
                return self._cut(path, 'too many steps')
            insn = flow.decode(path.pc) if flow.inside(path.pc) else None
            if insn is None:
                return self._cut(path, f'code at {path.pc:#x} could not be read')
            turns = sum(path.turns.values())        # the second time round a loop is another moment
            s.addr = (insn.address, turns) if turns else insn.address
            kind, target = self.lift.flow(insn)
            nxt = insn.address + insn.size
            if kind == 'next':
                for ptr, value, w in self.lift.step(insn, s):
                    if stack_offset(ptr) is None:
                        ev = Event('store', insn.address, None, ptr=ptr, value=value, w=w, order=len(path.events))
                        path.events.append(ev)
                        if self._effect_store(path, ev): return
                path.pc = nxt
            elif kind in ('call', 'icall'):
                where = const(target) if kind == 'call' else self.lift.target(insn, s)
                if self._call(path, insn, where): return
                path.pc = nxt
            elif kind == 'jump':
                if flow.inside(target):
                    if not self._turn(path, insn.address, target): return
                    path.pc = target
                else:
                    if self._call(path, insn, const(target), tail=True): return
                    return self._return(path)
            elif kind == 'ret':
                return self._return(path)
            elif kind == 'stop':
                return self.finish(path, 'throws')
            elif kind == 'branch':
                c = self.lift.branch_condition(insn, s)
                answer = self._decide(path, c)
                if answer is None:
                    other = path.fork()
                    self._learn(other, make('not', 1, c))
                    other.pc = nxt
                    if self._possible(other): todo.append(other)
                    self._learn(path, c)
                    if not self._possible(path): return
                    if not self._turn(path, insn.address, target): return
                    path.pc = target
                else:
                    if answer and not self._turn(path, insn.address, target): return
                    path.pc = target if answer else nxt
            elif kind == 'ijump':
                where = rewrite(self.lift.target(insn, s), lambda e: path.subst.get(e))
                if where.is_const and flow.inside(where.value):
                    if where.value <= insn.address: path.turns[insn.address] = path.turns.get(insn.address, 0) + 1
                    path.pc = where.value
                    continue
                if flow._looks_like_table(where):
                    found = flow._table(where, path.facts)
                    if not found: return self._cut(path, f'the jump at {insn.address:#x} could not be resolved')
                    index, targets = found
                    for t, ks in targets.items():
                        for k in ks:
                            other = path.fork()
                            self._learn(other, make('eq', 1, index, const(k, index.w)))
                            other.pc = t
                            if t <= insn.address: other.turns[insn.address] = other.turns.get(insn.address, 0) + 1
                            todo.append(other)
                    return
                if self._call(path, insn, where, tail=True): return
                return self._return(path)

    def _cut(self, path, why):
        self.cut.append(why)
        self.finish(path, 'cut', why)

    def _turn(self, path, at, target):
        if target > at: return True
        path.turns[at] = path.turns.get(at, 0) + 1
        if path.turns[at] > self.limits['turns']:
            self._cut(path, f"a loop ran more than {self.limits['turns']} times")
            return False
        return True

    # --- conditions ----------------------------------------------------------------------------
    def _decide(self, path, c):
        c = rewrite(c, lambda e: path.subst.get(e))
        if c.is_const: return bool(c.value)
        if c in path.facts: return True
        if make('not', 1, c) in path.facts: return False
        return None

    def _learn(self, path, c):
        c = rewrite(c, lambda e: path.subst.get(e))
        path.facts.append(c)
        if c.op == 'eq' and c.args[1].is_const: path.subst[c.args[0]] = c.args[1]
        elif c.w == 1 and c.op == 'not': path.subst[c.args[0]] = FALSE
        elif not c.is_const and c.op not in ('eq',): path.subst[c] = TRUE

    def _possible(self, path):
        """Ask Z3 whether the facts can all hold, when they share a leaf."""
        last = path.facts[-1]
        if last.is_const: return bool(last.value)
        leaves = {x for x in walk(last) if not x.args or x.op in ('input', 'load', 'out', 'result', 'reg', 'unknown', 'stack0')}
        related = [f for f in path.facts[:-1] if any(x in leaves for x in walk(f))]
        if not related: return True
        from .prove import satisfiable
        answer = satisfiable(related + [last])
        if answer is None: self.timed_out = True
        return answer is not False

    # --- calls and effects ----------------------------------------------------------------------
    def _call(self, path, insn, where, tail=False):
        """Record a call. True means the path has ended."""
        s = path.state
        n = path.counts[insn.address] = path.counts.get(insn.address, 0) + 1
        name = call_name(self.binary, where)
        label = selector(self.binary, s) if name and name.startswith('objc_msgSend') else None
        args = [rewrite(a, lambda e: path.subst.get(e)) for a in s.arguments()]
        # the same call on two paths is one event only if everything before it agrees
        key = (insn.address, n, len(self.calls))
        ev = Event('call', insn.address, None, key=key, name=name, target=where, args=args, state=s, order=len(path.events), tail=tail, text=label)
        self.calls[key] = ev
        path.events.append(ev)
        if self._effect_call(path, ev): return True
        if where.is_const and never_returns(self.binary, where.value):
            self.finish(path, 'throws')
            return True
        ev.state = None
        s.after_call(key, name, where)
        path.called = True
        return False

    def _effect_call(self, path, ev):
        e = self.effect
        if e['kind'] not in ('call', 'vcall'): return False
        pattern = {'e': e['kind'], 'name': e.get('name'), 'slot': e.get('slot'), 'args': []}
        if not self.matcher.event(pattern, ev, {}): return False
        seen = path.counts['effect'] = path.counts.get('effect', 0) + 1
        if seen <= e.get('index', 0): return False
        return self._observe(path, ev.args[e['arg']], e) if 'arg' in e else self._done(path, 'reached')

    def _done(self, path, kind):
        self.finish(path, kind)
        return True

    def _observe(self, path, value, e):
        for step in e.get('deref', ()):
            value = path.state.load(make('add', 64, value, const(step.get('offset', 0))), step['bytes'] * 8)
        if not e.get('deref') and e.get('bytes'): value = resize(value, e['bytes'] * 8)
        self.finish(path, 'value', value)
        return True

    def _effect_store(self, path, ev):
        e = self.effect
        if e['kind'] != 'store' or not self.matcher.value(e['address'], ev.ptr, {}): return False
        seen = path.counts['effect'] = path.counts.get('effect', 0) + 1
        if seen <= e.get('index', 0): return False
        self.finish(path, 'value', ev.value)
        return True

    def _return(self, path):
        e, s = self.effect, path.state
        if e['kind'] == 'ret':
            return self.finish(path, 'value', resize(s.get(self.conv.ret), e.get('bytes', 8) * 8))
        if e['kind'] == 'out':
            addr = make('add', 64, leaf('reg', 64, f"arg{e['n']}"), const(e.get('offset', 0)))
            w = e.get('bytes', 8) * 8
            s.namer = None
            value = s.load(addr, w)
            if not any(x.op == 'load' and x.args[0] is addr for x in walk(value)):
                return self.finish(path, 'value', value)
            if not path.called and all(s._apart(addr, w // 8, ev.ptr, ev.w // 8) for ev in path.events if ev.kind == 'store'):
                return self.finish(path, 'not written')
            return self.finish(path, 'value', leaf('unknown', w, 'a call or another write may have changed it', 0))
        return self.finish(path, 'not reached')
