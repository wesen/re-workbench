"""The JavaScript ports: do they agree with Python, and do they notice damage?"""
import hashlib
import json
import re
import struct
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip('lief'), pytest.importorskip('quickjs'), pytest.importorskip('capstone')
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from binqlib import epson  # noqa: E402
from binqlib.flow import analyze  # noqa: E402
from binqlib.macho import MachFile  # noqa: E402

SCRIPTS = next(ROOT.glob('ttmp/2026/12/01/EPSON-001*/scripts'))
FILES = epson.FILES
pytestmark = pytest.mark.skipif(not all(Path(FILES[n]).exists() for n in ('ESCPLib', 'EPConvertManager', 'rastertoescpII', 'PIC3', 'ppd')),
                                reason='Epson driver not installed')
needs_app = pytest.mark.skipif(not Path(FILES['NativeEngine']).exists(), reason='Print Layout not installed')


def port(number, *args, allow_fail=False):
    script = next((SCRIPTS / 'js').glob(f'{number}-*.js'))
    done = subprocess.run([sys.executable, str(ROOT / 'tools/binq.py'), 'run', str(script), *args], capture_output=True, text=True, cwd=ROOT)
    if done.returncode:
        if allow_fail: return ('failed', done.stderr)
        raise AssertionError(done.stderr)
    return json.loads(done.stdout)


def python(number, *args):
    script = next(SCRIPTS.glob(f'{number}-*.py'))
    done = subprocess.run([sys.executable, str(script), *args], capture_output=True, text=True, cwd=ROOT)
    assert done.returncode == 0, done.stderr
    try: return json.loads(done.stdout)
    except ValueError: return done.stdout


def rows(table, key, value='output'): return {r[key]: r[value] for r in table}


# --- agreement: (python result, port result) -> pairs that must be equal ---------------------------------------------
def agree_11(p, j):
    yield [(r['key'], r['call_address'], r['return_offset']) for r in p['setting_lookups']], [(r['key'], r['call'], r['returns']) for r in j['reads']]
    yield [p['matching_setting_lookup']], j['crashed_in']


def agree_16(p, j):
    yield 'long long' in p, j['producer']['writes'] == ['CCFMutableDictionary::SetValue(void const*, long long)']
    for name in ('HardwareOption', 'PMCopies', 'PMCopyCollate'):
        yield name in p, any(name in k for k in j['producer']['reads'])
    yield 'force CopyMode=3' in p, j['forced']['value'] == 3
    yield 'copies the converter' in p, j['handoff'] == 1


def agree_17(p, j):
    yield 'manager offset 0x850' in p, (j['kept_in'], j['copied_back_to'], j['returned_from'][0]['output']) == (0x850, 0x850, 'arg0 + 2128')
    yield 'message 0xC1C' in p, 'SendOperateMessageToConvertManager' in j['ask'][1]['name'] and j['ask'][1]['b'] == '3100'
    yield 'mutable-copies it' in p, j['fetch'][-1] == 'CFDictionaryCreateMutableCopy'


def agree_25(p, j):
    for color, row in p['controls'].items():
        yield (row['private_setting'], row['escpage_s04_parameter_id']), (j[color]['setting'], j[color]['parameter'])
        yield row['ticket'], {'base': j[color]['ticket']['base'], 'byte_length': j[color]['ticket']['bytes'], 'item_id': j[color]['ticket']['item']}
        yield row['serializer_transform'] == '(-slider) mod 256', j[color]['sample'] == [25, 1, 0, 255, 231]


def agree_26(p, j):
    yield (p['machine_bundle'], p['command_type'], p['s04_selected']), (j['bundle'], j['command_type'], j['s04_selected'])
    yield [p['command_manager']], j['selected']
    yield p['active_page_quality_path'] == 'CESCPRPageQuality p-setq', j['builds'] == ['CESCPRPageQuality::OnInitialize']


def fields(p, j):
    for name, row in p['fields'].items():
        got = j[name]
        yield (row['parameter_id'], row['payload_offset'], row['encoding']), (got['id'], got['offset'], got['width'])
        yield row.get('settings', [row.get('setting')]), got['settings']
    yield p['frame'], f"ESC {j['command']['class']} {j['command']['length']:02x} 00 00 00 {j['command']['name']}"


def agree_28(p, j):
    yield p['color_control_ticket']['ppd_value_to_ticket_value'], j['ticket']['values']
    yield (p['color_control_ticket']['item_id'], p['color_control_ticket']['byte_length']), (j['ticket']['item'], j['ticket']['bytes'])
    yield p['halftone_rules'], j['halftone_rules']
    yield p['printing_mode_rules'], j['printing_mode_rules']
    for ours, theirs in ((j['color_controls'], p['ppd_color_controls']), (j['printing_controls'], p['ppd_printing_controls'])):
        yield theirs, {o: {k: v.replace('<2E>', '.') for k, v in c.items()} for o, c in ours.items()}


def agree_30(p, j):
    stores = {name: {r['at'] for r in j['bridge'][name]} for name in ('media', 'ink', 'quality')}
    yield stores, {'media': {0x348, 0x350}, 'ink': {0x2d0, 0x2d8}, 'quality': {0x3c0, 0x3c8}}
    yield all('d2i' in j['bridge'][n][0]['value'] for n in ('media', 'ink')), p['bridge']['media']['app_value_converted_to_pic_data']
    yield len(j['bridge']['quality_uses_range']) == 2, p['bridge']['quality']['resolved_through_current_printer_range']
    for name in ('media_query', 'grayscale', 'vibrant', 'matching', 'abwp', 'vibrant_image'):
        yield (j[name]['has_keys'], j[name]['missing_calls']), (True, [])
    for name in ('media_query', 'grayscale'): yield j[name]['no_print_call']['answer'], 'yes'
    for name in ('vibrant', 'matching'): yield j[name]['no_print_call']['answer'], 'unknown'       # Python claimed more than it showed


def agree_32(p, j):
    yield (j['common']['api'], len(j['common']['picks_module']), j['common']['calls_through_pointer']), (['CPicCommon::PIC_SetToDriver'], 1, 1)
    yield len(j['pic3']['steps']), 2
    yield j['ticket']['slot_is'], 'CCacaoPICSetting::SyncPICDataWithPrintSessionData()'
    yield (len(j['setup']['context']), len(j['setup']['plugin']), len(j['database']['lookup']), len(j['database']['build'])), (4, 3, 3, 5)
    yield all(p['pic3_printer_setup_contract'].values()), True


def agree_37(p, j):
    yield {'controls': p['controls'], 'job_attribute_handoff': p['job_attribute_handoff']}, j


def agree_38(p, j):
    yield int(p['vtable'], 16) + 16, int(j['vtable'], 16)
    for part in ('job', 'page'):
        yield [(int(r['vtable_offset'], 16), r['target']) for r in p['virtual_calls'][part]], [(r['slot'], r['sends']) for r in j[part]]
    yield rows(j['abw_sent'], 'ColorID'), {n: 'reached' if n == p['abw_guard']['required_value'] else 'not reached' for n in range(5)}


def agree_39(p, j):
    yield p['copied_settings'], [f"{r['from']} → {r['to']}" for r in j['copies']]
    yield {p['halftone_intent_required']: p['color_id_set']}, {k: v for k, v in rows(j['color_id'], 'intent').items() if v != 'not reached'}
    yield p['machine_flag'], j['machine_flag']
    yield p['machine_flag_value'] is not None, j['flag_in_machine']
    yield rows(j['flag_returns'], 'flag'), {0: 0, 1: 1, 2: 0}


def agree_41(p, j):
    yield {p['intermediate_ink_setting']}, {r['output'] for r in j['ink'] if r['type'] == p['app_color_type']}
    yield int(p['current_setting_field_offset'], 16), j['current_setting_offset']
    yield [int(p['pic_datainf_value_offset'], 16), int(p['pic_datainf_presence_flag_offset'], 16)], [r['to'] for r in j['pic_stores']]


def agree_42(p, j):
    yield (p['setting_identifier'], int(p['setting_id'], 16), p['pic_item']), (j['option'], j['option_id'], j['key'])
    yield p['setting_value'], rows(j['values'], 'ink')[p['pic_ink_value']]
    yield [{'ink': 4, 'output': 4}], j['item_number']


def agree_43(p, j):
    yield p['vendor_key'], j['key']
    yield (['arg1'], ['arg2'], ['%qi'], 1), (j['key_from'], j['value_from'], j['value_format'], j['appends_letters'])


def agree_44(p, j):
    yield (p['pair_count'], p['ink_mapping']), (j['count'], list(j['ink'].values()))
    yield p['abwp_mappings'], [list(r.values()) for r in j['abwp']]
    yield p['conversion_special_cases'], j['special']
    yield 1, len(set(j['same_converter']))
    yield 0, j['writes']


def agree_45(p, j):
    got = rows(j['tone_to_gamma'], 'menu')
    yield {int(k): v for k, v in p['tone_to_gamma'].items()}, {k: v for k, v in got.items() if v != 'throws'}
    yield (p['serializer_setting'], p['serializer_parameter']), (j['setting'], j['puts']['id'])


def agree_46(p, j):
    yield {int(k): v for k, v in p['gamma_to_tone'].items()}, {r['gamma']: {'pic_tone': r['pic_tone'], 'ppd_tone': r['ppd_tone']} for r in j['steps']}
    yield p['vendor_identifier'], j['option']
    yield True, j['class_uses_this_table']


def agree_47(p, j):
    yield [(r['pic_id'], r['vendor_key'], r['filter_key'], r['command_parameter']) for r in p['fields']], \
        [(r['number'], r['option'], r['setting'], r['parameter']) for r in j]
    yield [['0x20'], ['0x28'], ['0x30'], ['0x38'], ['0x40']], [r['app_field'] for r in j]
    yield [True] * 5, [r['sent_as_is'] for r in j]


def agree_48(p, j):
    yield j['same']['answer'], 'yes'
    table = {(r['ColorID'], r['compress']): r['output'] for r in j['page']}
    for name, row in p['mapping'].items():
        for color in map(int, re.findall(r'\d', name)):
            yield {int(k): v for k, v in row.items()}, {c: table[color, c] for c in (0, 1, 2)}


CASES = {11: (agree_11, []), 16: (agree_16, []), 17: (agree_17, []), 25: (agree_25, []), 26: (agree_26, []), 27: (fields, []), 28: (agree_28, []),
         29: (fields, []), 30: (agree_30, []), 32: (agree_32, []), 37: (agree_37, []), 38: (agree_38, []), 39: (agree_39, []), 41: (agree_41, []),
         42: (agree_42, []), 43: (agree_43, []), 44: (agree_44, []), 45: (agree_45, []), 46: (agree_46, []), 47: (agree_47, []), 48: (agree_48, [])}
APP = {30, 41, 46, 47}


@pytest.mark.parametrize('number', CASES)
def test_port_agrees_with_python(number):
    if number in APP and not Path(FILES['NativeEngine']).exists(): pytest.skip('Print Layout not installed')
    if number == 37 and not (ROOT / 'upstream/epson-inkjet-printer-escpr2/src/filter.c').exists(): pytest.skip('no Linux sources')
    check, args = CASES[number]
    pairs = list(check(python(number, *args), port(number)))
    assert pairs
    for theirs, ours in pairs: assert ours == theirs


def test_port_36_agrees_with_python(tmp_path):
    import gzip
    ppd = tmp_path / 'et8550.ppd'
    ppd.write_bytes(gzip.open(FILES['ppd'], 'rb').read())
    p, j = python(36, '--ppd', str(ppd), '--verify-abi'), port(36)
    assert (j['version'], j['framework']) == (p['ppd_apf_metadata']['EPIJAPFVersion'], p['ppd_apf_metadata']['EPIJAPFFrameworkName'])
    assert j['exports'] == p['framework_evidence']['lifecycle']
    assert j['calls'] == {'create': ['NewCPhotoMan'], 'source_add': ['CPMSrcAdd'], 'sample': ['CPMDoSamp', 'HDR_Samp', 'HDR_CalcParam'],
                          'enhance': ['CPMDoEnhance'], 'destination_get': ['CPMDestGet'], 'destroy': ['DelCPhotoMan']}


def test_port_34_reads_saved_settings(tmp_path):
    for name, n in {'before': 0, 'abwp': 2, 'icc': 3, 'restored': 0}.items():
        (tmp_path / f'picInfo-{name}.json').write_text(json.dumps({'JKEY_PRINTER_CURRENTSET': {'JKEY_PAGE_COLOR_TYPE': n}}))
    j = port(34, '--param', f'folder={tmp_path}', '--allow-read', str(tmp_path))
    assert j == {'modes': {'printer_manages_color': 0, 'advanced_black_and_white_photo': 2, 'use_icc_profile': 3}, 'all_different': True, 'restored': True}


def test_port_35_reads_screen_code(tmp_path):
    sys.path.insert(0, str(ROOT / 'tests'))
    from test_epl_air_abwp_analysis import analysis, source_fixture
    abwp, lut = source_fixture()
    for path, text in ((analysis.ABWP_VO, abwp), (analysis.COLOR_LUT_PROXY, lut)):
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_text(text)
    j = port(35, '--param', f'root={tmp_path}', '--allow-read', str(tmp_path))
    assert j.pop('defaults') == analysis.EXPECTED_DEFAULTS
    assert set(j.values()) == {True}


def test_command_log_leaves_out_one_name():
    table = {r['command']: r for r in port(53)}
    assert [r['same_count'] for r in table.values()] == [True, True, False]
    abw = table['q-setb']
    assert len(abw['names']) == 8 and abw['offsets'] == [0, 4, 8, 12, 16, 20, 24, 28, 32] and not any('Contrast' in n for n in abw['names'])


# --- sabotage: damage a copy, and the port must fail or answer differently ----------------------------------------------
def slice_offset(data, arch):
    """Where a processor's part starts in the file."""
    if data[:4] != b'\xca\xfe\xba\xbe': return 0
    want = {'arm64': 0x100000c, 'x86_64': 0x1000007}[arch]
    for i in range(struct.unpack_from('>I', data, 4)[0]):
        cpu, _, offset, _, _ = struct.unpack_from('>IIIII', data, 8 + 20 * i)
        if cpu == want: return offset
    raise AssertionError(arch)


def file_offset(data, arch, address):
    base, at = slice_offset(data, arch), slice_offset(data, arch) + 32
    for _ in range(struct.unpack_from('<I', data, base + 16)[0]):
        command, size = struct.unpack_from('<II', data, at)
        if command == 0x19:
            vm, length, offset = struct.unpack_from('<QQQ', data, at + 24)
            if vm <= address < vm + length: return base + offset + address - vm
        at += size
    raise AssertionError(hex(address))


def damage(name, arch, where, old, new, folder, nth=0):
    """Change one instruction (found by its text) or some data in a copy of the file."""
    data = bytearray(Path(FILES[name]).read_bytes())
    if where is None:                               # some text, everywhere in the file
        assert old in data
        data = bytearray(bytes(data).replace(old, new))
    else:
        binary = MachFile(FILES[name]).arch(arch)
        flow = analyze(binary, binary.function(where))
        found = [i for b in sorted(flow.blocks) for i in flow.blocks[b].insns if f'{i.mnemonic} {i.op_str}' == old]
        assert found, [f'{i.mnemonic} {i.op_str}' for b in sorted(flow.blocks) for i in flow.blocks[b].insns]
        insn = found[nth]
        at = file_offset(data, arch, insn.address)
        assert data[at:at + insn.size] == insn.bytes
        if isinstance(new, bytes): data[at:at + insn.size] = new
        elif arch == 'arm64':
            word = struct.unpack_from('<I', data, at)[0]
            low, width = (5, 16) if insn.mnemonic == 'mov' else (10, 12)
            struct.pack_into('<I', data, at, word & ~(((1 << width) - 1) << low) | new << low)
        else:
            struct.pack_into('<I', data, at + insn.size - 4, new)
    out = folder / Path(FILES[name]).name
    out.write_bytes(data)
    return out


SABOTAGE = [
    (11, 'rastertoescpII', None, None, b'AutoCut\0', b'AutoCuz\0'),
    (16, 'EPConvertManager', 'arm64', 'CERCMRasterToESCPFilterConvertManagerSystem::UpdateCopyMode', 'mov w2, #3', 4),
    (17, 'rastertoescpII', 'arm64', 'CERCMConvertManagerFramework::SendGetFilterParameterMessage', 'mov w1, #0xc1c', 0xc1d),
    (17, 'rastertoescpII', 'arm64', 'CRasterDataManager::GetPrintSetting', 'add x0, x0, #0x850', 0x860),
    (25, 'ESCPLib', 'arm64', 'CESCPageS04SetColorControl::SetRStrength', 'mov w1, #0x11', 0x14),
    (27, 'ESCPLib', 'arm64', 'CESCPRPageQuality::SetLUT', 'mov w1, #0xc', 0xe),
    (27, 'ESCPLib', 'arm64', 'CESCPRPageQuality::InitializeClass', 'mov w1, #0xc', 0xd),
    (29, 'ESCPLib', 'arm64', 'CESCPRPrintQuality::SetColor', 'mov w2, #1', 2),
    (29, 'ESCPLib', 'arm64', 'CESCPRPrintQuality::SetPaletteSize', 'mov w1, #0x11', 0x12),
    (36, 'ECXVp', None, None, b'_HDR_Samp\0', b'_HDR_Sxmp\0'),
    (38, 'ESCPLib', 'arm64', 'CConsumerESCPRLv1CommandManager::SendABWPSettingCommand', 'cmp w8, #3', 2),
    (39, 'EPConvertManager', 'arm64', 'CERCMColorMode::OnConvertColorMode', 'mov w2, #3', 1),
    (41, 'NativeEngine', 'x86_64', 'ParameterConditioner::ParseInkSetting', 'mov ecx, 4', 5),
    (42, 'PIC3', 'x86_64', 'CCacaoInkSetting::CreateSettingData', 'mov qword ptr [rax], 3', 7),
    (43, 'EPIJOpener', None, None, b'EPIJ_\0', b'EPIX_\0'),
    (44, 'EPConvertManager', None, None, b'EPIJ_Ink_\0', b'EPIJ_Inx_\0'),
    (45, 'EPConvertManager', 'arm64', 'CERCMUIDataConverter::ConvertFilterABWPGammaParameterValue', 'mov w8, #0xdc', 0xdd),
    (46, 'NativeEngine', 'x86_64', 'EPPI::Printer::SetABWPToneSetting', 'mov ecx, 4', 3),
    (47, 'PIC3', 'x86_64', 'CCacaoExtendedABWPBrightness::CCacaoExtendedABWPBrightness', None, b'Mobx'),
    (47, 'ESCPLib', 'arm64', 'CESCPRABWPSetting::SetContrast', 'mov w1, #0x1a', 0x1e),
    (48, 'ESCPLib', 'arm64', 'CESCPRPageQuality::SetColorPlane', 'mov w8, #3', 4),
    (53, 'ESCPLib', None, None, b'[MonoGamma]', b'[MonoGammz]'),
]


@pytest.mark.parametrize('number,name,arch,where,old,new', SABOTAGE, ids=[f'{c[0]}-{i}' for i, c in enumerate(SABOTAGE)])
def test_port_notices_damage(number, name, arch, where, old, new, tmp_path):
    if not Path(FILES[name]).exists(): pytest.skip(f'{name} is not installed')
    if number in APP and not Path(FILES['NativeEngine']).exists(): pytest.skip('Print Layout not installed')
    if old is None:                                 # a four-letter code inside an instruction
        data = bytearray(Path(FILES[name]).read_bytes())
        binary = MachFile(FILES[name]).arch(arch)
        # there are two copies of a constructor; the short one only jumps to the other
        insn = next(i for f in binary.find_functions(where) for b in analyze(binary, f).blocks.values() for i in b.insns if '0x4d6f6272' in i.op_str)
        at = file_offset(data, arch, insn.address)
        data[at:at + insn.size] = bytes(insn.bytes).replace(b'rboM', new[::-1])
        copy = tmp_path / name
        copy.write_bytes(data)
    else:
        copy = damage(name, arch, where, old, new, tmp_path)
    assert port(number, '--swap', f'{name}={copy}', allow_fail=True) != port(number)


def test_ports_notice_changed_settings_files(tmp_path):
    import plistlib
    info = plistlib.loads(Path(FILES['PrinterInfo']).read_bytes())
    info['CommandInfo']['CommandType'] = 8
    (tmp_path / 'info.xml').write_bytes(plistlib.dumps(info))
    j = port(26, '--swap', f"PrinterInfo={tmp_path / 'info.xml'}")
    assert j['command_type'] == 8 and j['selected'] == ['CESCPageS04CommandManager'] and j['s04_selected']
    ticket = plistlib.loads(Path(FILES['ticket']).read_bytes())
    ticket['IDInfo']['EPIJ_Cyan']['ItemID'] = 99
    (tmp_path / 'ticket.plist').write_bytes(plistlib.dumps(ticket))
    assert port(25, '--swap', f"ticket={tmp_path / 'ticket.plist'}")['cyan']['ticket']['item'] == 99
    table = plistlib.loads(Path(FILES['ConvertTable']).read_bytes())
    table['HT_Intent']['ConvertTable'][0]['ConvertParam']['SetParam']['HalftoneGamma'] = 180
    (tmp_path / 'table.xml').write_bytes(plistlib.dumps(table))
    assert port(28, '--swap', f"ConvertTable={tmp_path / 'table.xml'}")['halftone_rules'][0]['sets']['HalftoneGamma'] == 180


# --- derived, not typed: change one constant in a copy, and exactly that answer must follow -------------------------------
def leaves(v, path=''):
    """{'.a[0].b': value} for every plain value in a report."""
    if isinstance(v, dict): return {k: x for a in v for k, x in leaves(v[a], f'{path}.{a}').items()} or {path: {}}
    if isinstance(v, list): return {k: x for i, a in enumerate(v) for k, x in leaves(a, f'{path}[{i}]').items()} or {path: []}
    return {path: v}


def changes(before, after):
    a, b = leaves(before), leaves(after)
    return {k: (a.get(k), b.get(k)) for k in [*a, *b] if a.get(k) != b.get(k)}


# Not here: 32 and 36 only list names of functions. 34, 35 and 37 read saved settings and source code, not a program.
# 31, 40, 50, 51 and 52 ask Epson's program, which must run unchanged. (26 and 28 read settings files: see above.)
DERIVED = [
    (11, 'rastertoescpII', None, None, b'AutoCut\0', b'AutoCuz\0', {'.reads[3].key': ('AutoCut', 'AutoCuz')}),
    (16, 'EPConvertManager', 'arm64', 'CERCMRasterToESCPFilterConvertManagerSystem::UpdateCopyMode', 'mov w2, #3', 4,
     {'.forced.value': (3, 4), '.forced.by_collate[0].output.either[1]': (3, 4)}),
    (17, 'rastertoescpII', 'arm64', 'CERCMConvertManagerFramework::SendGetFilterParameterMessage', 'mov w1, #0xc1c', 0xc1d, {'.ask[1].b': ('3100', '3101')}),
    (17, 'rastertoescpII', 'arm64', 'CRasterDataManager::GetPrintSetting', 'add x0, x0, #0x850', 0x860,
     {'.returned_from[0].output': ('arg0 + 2128', 'arg0 + 2144')}),
    (25, 'ESCPLib', 'arm64', 'CESCPageS04SetColorControl::SetRStrength', 'mov w1, #0x11', 0x14, {'.cyan.parameter': (17, 20)}),
    (27, 'ESCPLib', 'arm64', 'CESCPRPageQuality::SetLUT', 'mov w1, #0xc', 0xe,
     {'.lut.id': (12, 14), '.lut.offset': (2, 4), '.lut.log_name': ('LUT', None)}),
    (27, 'ESCPLib', 'arm64', 'CESCPRPageQuality::InitializeClass', 'mov w1, #0xc', 0xd,
     {'.command.length': (12, 13), '.command.header': (10, 9), '.lut.offset': (2, 3), '.gamma_correct.offset': (3, 4), '.print_duty.offset': (5, 6)}),
    (29, 'ESCPLib', 'arm64', 'CESCPRPrintQuality::SetColor', 'mov w2, #1', 2,
     {'.color_mono.value': ('one of(0, 1)', 'one of(0, 2)'), '.color_mono_table[0].output': (1, 2)}),
    (29, 'ESCPLib', 'arm64', 'CESCPRPrintQuality::SetPaletteSize', 'mov w1, #0x11', 0x12,
     {'.palette_size.id': (17, 18), '.palette_size.offset': (7, 8), '.palette_size.log_name': ('PaletteSize', None)}),
    (30, 'NativeEngine', None, None, b'JKEY_ABWP_CIRCLE_X\0', b'JKEY_ABWP_CIRCLE_Q\0', {'.abwp_values[1]': ('JKEY_ABWP_CIRCLE_X', 'JKEY_ABWP_CIRCLE_Q')}),
    (38, 'ESCPLib', 'arm64', 'CConsumerESCPRLv1CommandManager::SendABWPSettingCommand', 'cmp w8, #3', 2,
     {'.abw_sent[2].output': ('not reached', 'reached'), '.abw_sent[3].output': ('reached', 'not reached')}),
    (39, 'EPConvertManager', 'arm64', 'CERCMColorMode::OnConvertColorMode', 'mov w2, #3', 1, {'.stores[0].value': ('3', '1'), '.color_id[2].output': (3, 1)}),
    (41, 'NativeEngine', 'x86_64', 'ParameterConditioner::ParseInkSetting', 'mov ecx, 4', 5, {'.ink[2].output': (4, 5), '.ink[3].output': (4, 5)}),
    (42, 'PIC3', 'x86_64', 'CCacaoInkSetting::CreateSettingData', 'mov qword ptr [rax], 3', 7, {'.values[3].output': (3, 7)}),
    (43, 'EPIJOpener', None, None, b'EPIJ_\0', b'EPIX_\0', {'.prefix': ('EPIJ_', 'EPIX_'), '.key': ('EPIJ_Ink_', 'EPIX_Ink_')}),
    (44, 'EPConvertManager', None, None, b'EPIJ_CirX\0', b'EPIJ_CirQ\0', {'.abwp[0].option': ('EPIJ_CirX', 'EPIJ_CirQ')}),
    (45, 'EPConvertManager', 'arm64', 'CERCMUIDataConverter::ConvertFilterABWPGammaParameterValue', 'mov w8, #0xdc', 0xdd,
     {'.tone_to_gamma[1].output': (220, 221)}),
    (46, 'NativeEngine', 'x86_64', 'EPPI::Printer::SetABWPToneSetting', 'mov ecx, 4', 3,
     {'.sent[3].output': (4, 3), '.steps[3].pic_tone': (4, 3), '.steps[3].ppd_tone': (1, 2)}),
    (47, 'ESCPLib', 'arm64', 'CESCPRABWPSetting::SetContrast', 'mov w1, #0x1a', 0x1e, {'[1].parameter': (26, 30)}),
    (48, 'ESCPLib', 'arm64', 'CESCPRPageQuality::SetColorPlane', 'mov w8, #3', 4,
     {'.same.answer': ('yes', 'no'), '.same.example.first': (None, 3), '.same.example.second': (None, 4),
      **{f'.page[{i}].output': (3, 4) for i in (5, 6, 13, 14)}}),
    (53, 'ESCPLib', None, None, b'[MonoGamma]', b'[MonoGammz]', {'[2].names[2]': ('MonoGamma', 'MonoGammz')}),
]


@pytest.mark.parametrize('number,name,arch,where,old,new,want', DERIVED, ids=[f'{c[0]}-{i}' for i, c in enumerate(DERIVED)])
def test_answers_are_derived(number, name, arch, where, old, new, want, tmp_path):
    if not Path(FILES[name]).exists(): pytest.skip(f'{name} is not installed')
    if number in APP and not Path(FILES['NativeEngine']).exists(): pytest.skip('Print Layout not installed')
    copy = damage(name, arch, where, old, new, tmp_path)
    found = changes(port(number), port(number, '--swap', f'{name}={copy}'))
    if number == 48: found = {k: v for k, v in found.items() if not k.startswith(('.same.basis', '.same.how', '.same.not_checked', '.same.example.input'))}
    assert found == want


@needs_app
def test_grayscale_proof_is_derived(tmp_path):
    """Script 49, without the part that asks Epson's program: 59% green becomes 60%."""
    import shutil
    script = next((SCRIPTS / 'js').glob('49-*.js'))
    lines = [x for x in script.read_text().splitlines() if 'oracle' not in x]
    assert len(lines) == len(script.read_text().splitlines()) - 1
    shutil.copytree(script.parent / 'lib', tmp_path / 'lib')
    (tmp_path / '49.js').write_text('\n'.join(lines))
    copy = damage('NativeEngine', 'x86_64', 'ColorChange::GetAppliedGrayScaleImpl', 'imul eax, ecx, 0x3b', b'\x6b\xc1\x3c', tmp_path)

    def ask(*more):
        done = subprocess.run([sys.executable, str(ROOT / 'tools/binq.py'), 'run', str(tmp_path / '49.js'), *more], capture_output=True, text=True, cwd=ROOT)
        assert done.returncode == 0, done.stderr
        return json.loads(done.stdout)['proved']['answer']
    assert (ask(), ask('--swap', f'NativeEngine={copy}')) == ('yes', 'no')



def test_an_undamaged_copy_gives_the_same_answer(tmp_path):
    copy = tmp_path / 'ESCPLib'
    copy.write_bytes(Path(FILES['ESCPLib']).read_bytes())
    assert port(27, '--swap', f'ESCPLib={copy}') == port(27)


def test_every_port_has_a_python_original():
    numbers = {p.name.split('-')[0] for p in (SCRIPTS / 'js').glob('*.js')}
    originals = {p.name.split('-')[0] for p in SCRIPTS.glob('*.py')}
    assert numbers - {'53', '55'} <= originals      # written in JavaScript first, so not ports
    assert {'11', '16', '17', *map(str, range(25, 33)), *map(str, range(34, 53))} - {'33'} <= numbers
