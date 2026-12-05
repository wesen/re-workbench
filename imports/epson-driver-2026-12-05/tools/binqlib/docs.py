"""Settings files: property lists, JSON, XML, PPD and plain text."""
from __future__ import annotations

import gzip
import hashlib
import json
import plistlib
import re
from pathlib import Path

from .errors import BinqError, closest


def load(path, kind):
    data = Path(path).read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    if data[:2] == b'\x1f\x8b': data = gzip.decompress(data)
    if kind == 'plist': return Doc(path, sha, plistlib.loads(data))
    if kind == 'json': return Doc(path, sha, json.loads(data))
    if kind == 'xml': return Doc(path, sha, plistlib.loads(data) if b'<plist' in data[:1000] else xml_tree(data))
    if kind == 'ppd': return Ppd(path, sha, data.decode('utf-8', 'replace'))
    return Text(path, sha, data.decode('utf-8', 'replace'))


def xml_tree(data):
    import xml.etree.ElementTree as ET

    def walk(e):
        out = {'tag': e.tag, **({'attributes': dict(e.attrib)} if e.attrib else {})}
        if e.text and e.text.strip(): out['text'] = e.text.strip()
        if len(e): out['children'] = [walk(c) for c in e]
        return out
    if b'<!ENTITY' in data: raise BinqError('XML entity definitions are not allowed')
    return walk(ET.fromstring(data))


class Doc:
    def __init__(self, path, sha, value, where=()):
        self.path, self.sha, self.content, self.where = path, sha, value, where

    def at(self, keys):
        value, where = self.content, self.where
        for k in keys:
            if isinstance(value, dict):
                if k not in value:
                    near = closest(str(k), [str(x) for x in value])
                    raise BinqError(f"{Path(self.path).name} has no '{k}' at {'/'.join(map(str, where)) or 'the top'}", 'Closest: ' + ', '.join(near) if near else None)
                value = value[k]
            elif isinstance(value, list) and isinstance(k, int) and -len(value) <= k < len(value):
                value = value[k]
            else:
                raise BinqError(f"Nothing called '{k}' inside {'/'.join(map(str, where)) or 'the top'}")
            where += (k,)
        return Doc(self.path, self.sha, value, where)

    def keys(self):
        return list(self.content) if isinstance(self.content, dict) else list(range(len(self.content)))

    def rows(self):
        if isinstance(self.content, dict): return [{'key': k, 'value': v} for k, v in self.content.items()]
        return list(self.content)

    def value(self, name=None):
        return self.at([name]).content if name is not None else self.content

    def has(self, key):
        return key in self.content


class Ppd:
    def __init__(self, path, sha, text):
        self.path, self.sha, self.text = path, sha, text

    def value(self, name=None):
        found = re.findall(r'^\*' + re.escape(name) + r':\s*(.*?)\s*$', self.text, re.M)
        if not found:
            near = closest(name, set(re.findall(r'^\*(\w+)', self.text, re.M)))
            raise BinqError(f"The PPD has no '{name}'", 'Closest: ' + ', '.join(near) if near else None)
        out = [f.strip('"') for f in found]
        return out[0] if len(set(out)) == 1 else out

    def choices(self, option):
        found = re.findall(r'^\*' + re.escape(option) + r'\s+([^\s/:]+)(?:/([^:]*))?:\s*(.*)$', self.text, re.M)
        if not found:
            names = set(re.findall(r'^\*OpenUI\s+\*?([^/:\s]+)', self.text, re.M))
            near = closest(option, names)
            raise BinqError(f"The PPD has no option '{option}'", 'Closest: ' + ', '.join(near) if near else None)
        default = re.search(r'^\*Default' + re.escape(option) + r':\s*(\S+)', self.text, re.M)
        return [{'value': v, 'label': label, 'default': bool(default and default.group(1) == v)} for v, label, _ in found]

    def constraints(self):
        out = []
        for a, av, b, bv in re.findall(r'^\*UIConstraints:\s*\*(\S+)\s+(?!\*)(\S+)\s+\*(\S+)\s+(\S+)', self.text, re.M):
            out.append({'option': a, 'value': av, 'with': b, 'withValue': bv})
        return out

    def has(self, key):
        return re.search(r'^\*' + re.escape(key) + r'\b', self.text, re.M) is not None


class Text:
    def __init__(self, path, sha, text):
        self.path, self.sha, self.text = path, sha, text

    @staticmethod
    def regex(r):
        if isinstance(r, dict) and '$regex' in r:
            flags = re.M | (re.I if 'i' in r['flags'] else 0) | (re.S if 's' in r['flags'] else 0)
            return re.compile(re.sub(r'\(\?<(\w+)>', r'(?P<\1>', r['$regex']), flags)
        return re.compile(re.escape(str(r)))

    def has(self, r): return self.regex(r).search(self.text) is not None

    @staticmethod
    def _out(m):
        return m.groupdict() or (m.group(1) if m.re.groups == 1 else list(m.groups()) if m.re.groups else m.group(0))

    def capture(self, r):
        m = self.regex(r).search(self.text)
        if not m: raise BinqError(f'{Path(self.path).name} has nothing that matches')
        return self._out(m)

    def all(self, r): return [self._out(m) for m in self.regex(r).finditer(self.text)]

    def between(self, a, b):
        start = self.regex(a).search(self.text)
        if not start: raise BinqError(f'{Path(self.path).name}: the start was not found')
        stop = self.regex(b).search(self.text, start.end())
        return Text(self.path, self.sha, self.text[start.start():stop.start() if stop else None])

    def value(self, name=None): return self.text
