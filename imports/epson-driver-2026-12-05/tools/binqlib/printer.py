"""Printer steps for session(). Thin wrappers over tools/epson_job.py and epson_submit.py."""
from __future__ import annotations

import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from .epson import ROOT
from .errors import BinqError

if str(ROOT / 'tools') not in sys.path: sys.path.insert(0, str(ROOT / 'tools'))

PRINTER_TEST = '''{
 NAME "Printer state"
 OPERATION Get-Printer-Attributes
 GROUP operation-attributes-tag
 ATTR charset attributes-charset utf-8
 ATTR naturalLanguage attributes-natural-language en
 ATTR uri printer-uri $uri
 ATTR keyword requested-attributes printer-state,printer-state-reasons,printer-alert-description
 STATUS successful-ok
}
'''


def evidence(what):
    """Every step keeps its logs, so nothing about a print is lost."""
    folder = ROOT / 'artifacts/binq-sessions'
    folder.mkdir(parents=True, exist_ok=True)
    return folder / f'{time.strftime("%Y%m%d-%H%M%S")}-{time.monotonic_ns() % 1000000:06d}-{what}'


def job_uri(uri, job):
    from urllib.parse import urlsplit
    p = urlsplit(uri)
    return f'{p.scheme}://{p.netloc}/ipp/print/{int(job)}' if str(job).isdigit() else str(job)


def act(r):
    import epson_job
    import epson_submit
    uri, what = r['uri'], r['what']
    epson_job.validate_uri(uri, 'printer')
    try:
        if what == 'status':
            with tempfile.TemporaryDirectory() as folder:
                test = Path(folder) / 'state.test'
                test.write_text(PRINTER_TEST)
                done = subprocess.run(['ipptool', '-tv', '-T', '30', uri, str(test)], capture_output=True, text=True)
            if done.returncode: raise BinqError('The printer did not answer: ' + done.stdout.strip()[-200:])
            find = lambda k: (m.group(1).strip() if (m := re.search(r'^\s*' + k + r' \([^\n]*?\) = (.+)$', done.stdout, re.M)) else None)
            return {'state': find('printer-state'), 'reasons': find('printer-state-reasons'), 'alert': find('printer-alert-description')}
        if what == 'jobs':
            return [{'id': j.get('job-id'), 'state': str(j.get('job-state'))} for j in epson_job.list_active_jobs(uri, evidence('jobs'))['jobs']]
        if what in ('job', 'cancel'):
            return epson_job.operate(job_uri(uri, r['id']), evidence(what), cancel=what == 'cancel')
        if what == 'print':
            extra = {'media': r['media']} if r.get('media') else {}
            receipt = epson_submit.send(Path(r['path']), evidence('print'), uri, submit=True, **extra)
            return {'id': receipt.get('job_uri') or receipt.get('job_id'), 'receipt': receipt}
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        raise BinqError(f'Printer step failed: {exc}')
    raise BinqError(f"Unknown printer step '{what}'")
