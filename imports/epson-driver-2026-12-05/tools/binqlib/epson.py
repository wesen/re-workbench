"""Where Epson's files are, and how to ask Epson's own program questions."""
from __future__ import annotations

import sys
from pathlib import Path

from .errors import BinqError, closest

ROOT = Path(__file__).resolve().parents[2]
PRINTERS = Path('/Library/Printers')
IJ = PRINTERS / 'EPSON/InkjetPrinter2'
LIBS = IJ / 'Libraries'
PIC = PRINTERS / 'EPSON/EPSON PIC Folder'
EPL = Path('/Applications/Epson Software/Epson Print Layout.app')
FILES = {
    'ESCPLib': LIBS / 'ESCPLib.framework/Versions/A/ESCPLib',
    'EPConvertManager': LIBS / 'EPConvertManager.framework/Versions/A/EPConvertManager',
    'EPIJOpener': LIBS / 'EPIJOpener.framework/Versions/A/EPIJOpener',
    'rastertoescpII': IJ / 'Filter/rastertoescpII.app/Contents/MacOS/rastertoescpII',
    'PICCommon': PIC / 'PICCommon.framework/Versions/A/PICCommon',
    'PIC3': PIC / 'Modules/PIC3.framework/Versions/A/PIC3',
    'NativeEngine': EPL / 'Contents/Resources/NativeApps/Mac/NativeEngine.app/Contents/MacOS/NativeEngine',
    'ECXVp': IJ / 'APF/ECXVp.framework/Versions/A/ECXVp',
    'ppd': PRINTERS / 'PPDs/Contents/Resources/EPSON ET-8550 Series.gz',
    'ticket': LIBS / 'EPConvertManager.framework/Versions/A/Resources/PrintingDataToDisplayInfo.plist',
    'machine': IJ / 'Machine/EP20C0605W.data/Contents/Resources',
    'PrinterInfo': IJ / 'Machine/EP20C0605W.data/Contents/Resources/PrinterInfo.xml',
    'ConvertTable': IJ / 'Machine/EP20C0605W.data/Contents/Resources/ConvertTable.xml',
}
READ_ROOTS = [PRINTERS, EPL.parent, ROOT]


def resolve(path, swaps=None):
    """Turn 'epson:Name' or 'epson:machine/File' into a real path. A swap replaces one name with another file."""
    if path.startswith('epson:'):
        name, _, rest = path[6:].partition('/')
        if name not in FILES:
            near = closest(name, FILES)
            raise BinqError(f"No Epson file is called '{name}'", 'Did you mean ' + ' or '.join(near) + '?' if near else 'Known: ' + ', '.join(FILES))
        base = Path((swaps or {}).get(name, FILES[name]))
        return base / rest if rest else base
    return Path(path).expanduser()


def _tools():
    if str(ROOT / 'tools') not in sys.path: sys.path.insert(0, str(ROOT / 'tools'))


class Color:
    """Epson Print Layout's color engine. It answers questions about colors; it never prints."""

    def __init__(self, mode, options):
        _tools()
        import epl_colorctl
        self.tool = epl_colorctl
        if mode not in epl_colorctl.COMMANDS:
            raise BinqError(f"The color engine has no mode '{mode}'", 'It has: ' + ', '.join(epl_colorctl.COMMANDS))
        self.mode, self.options = mode, {k: v for k, v in (options or {}).items()}
        if mode == 'abwp': self.options.setdefault('printer_queue', epl_colorctl.DEFAULT_PRINTER_QUEUE)

    def ask(self, colors):
        import subprocess
        out = {}
        for i in range(0, len(colors), 2048):
            part = colors[i:i + 2048]
            request = self.tool.request_for(part, self.mode, **self.options)
            done = subprocess.run([str(self.tool.DEFAULT_ENGINE)], input=self.tool.stdin_for(self.mode, request), capture_output=True, timeout=60)
            if done.returncode:
                raise BinqError(f'Epson color engine failed with code {done.returncode}')
            reply = self.tool.decode_reply(done.stdout)
            out.update({c: int(reply[str(c)]) for c in part})
        return out

    def image(self, options):
        """Send one image of random colors through Epson's renderer and ours."""
        import json, random, subprocess, tempfile
        from PIL import Image
        with tempfile.TemporaryDirectory() as folder:
            source, target = Path(folder) / 'source.png', Path(folder) / 'out.png'
            colors = random.Random(options.get('seed', 1)).sample(range(1 << 24), 4096)
            image = Image.new('RGB', (64, 64))
            image.putdata([(c >> 16, c >> 8 & 255, c & 255) for c in colors])
            image = image.resize((256, 256), Image.Resampling.NEAREST)
            image.save(source)
            command = [sys.executable, str(ROOT / 'tools/epl_abwp_render.py'), str(source), '--output', str(target)] if self.mode == 'abwp' else \
                [sys.executable, str(ROOT / 'tools/epl_color_render.py'), str(source), '--output', str(target), '--mode', self.mode]
            done = subprocess.run(command, capture_output=True, text=True, timeout=90)
            if done.returncode: raise BinqError('Epson image rendering failed: ' + done.stderr.strip()[-300:])
            with Image.open(target) as opened:
                if opened.size != image.size: raise BinqError(f'Epson returned a different size: {opened.size}')
                got = list(opened.convert('RGB').getdata())
            asked = [r << 16 | g << 8 | b for r, g, b in image.getdata()]
            return [{'rgb': a, 'output': r << 16 | g << 8 | b} for a, (r, g, b) in zip(asked, got)]


class Engine:
    """Two allowed, non-printing settings questions (as in script 31)."""
    ALLOWED = {'settings': 'CreatePrintSettingList', 'media': 'GetMediaParam'}

    def __init__(self, command, options):
        if command not in self.ALLOWED:
            raise BinqError(f"The engine command '{command}' is not allowed", 'Allowed: ' + ', '.join(self.ALLOWED))
        self.command, self.options = command, options or {}

    def ask(self):
        import importlib.util, json, shutil, subprocess, tempfile
        script = next(ROOT.glob('ttmp/2026/12/01/EPSON-001*/scripts/31-query-epl-settings.py'))
        spec = importlib.util.spec_from_file_location('epl_settings', script)
        tool = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(tool)
        with tempfile.TemporaryDirectory() as folder:
            out, cache = Path(folder) / 'answer.json', Path(folder) / 'cache'
            shutil.copytree(tool.DEFAULT_PIC_FOLDER, cache)          # the app's own files are never touched
            info = tool.load_pic_info(cache)
            for key, value in (self.options.get('set') or {}).items():
                if key not in info['JKEY_PRINTER_CURRENTSET']: raise BinqError(f"The app's settings have no '{key}'")
                info['JKEY_PRINTER_CURRENTSET'][key] = value
            (cache / 'picInfo.json').write_text(json.dumps(info, indent=2))
            if self.command == 'settings': request = tool.build_request(info, cache, out, self.options.get('resolution', 360), self.options.get('changed', 0))
            else: request = tool.build_media_request(info, cache, out, self.options['media'])
            done = subprocess.run([str(tool.DEFAULT_ENGINE)], input=tool.command_line(self.command, request), stdout=subprocess.PIPE, timeout=60)
            result = tool.decode_result(done.stdout)
            if result.get('RESULT_KEY') != 0 or not out.is_file(): raise BinqError(f'Epson engine answered {result}')
            return json.loads(out.read_text())
