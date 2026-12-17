"""验证 data/raw 中各数据集是否可用。只用标准库 + openpyxl。

用法: python -I verify_datasets.py <raw_dir> <dataset> [<dataset> ...]
dataset 可选: atus lcl crest ons openmeteo refit ukdale
每个数据集输出 JSON 到 stdout，供 MANIFEST 汇总。
"""
import csv
import hashlib
import io
import json
import os
import sys
import zipfile
from collections import Counter, defaultdict

RAW = sys.argv[1]
csv.field_size_limit(10**9)


def sha256(path, limit=None):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def files_info(sub):
    d = os.path.join(RAW, sub)
    out = []
    for fn in sorted(os.listdir(d)):
        p = os.path.join(d, fn)
        if os.path.isfile(p):
            out.append({'file': f'{sub}/{fn}', 'bytes': os.path.getsize(p), 'sha256': sha256(p)})
    return out


def zip_csv_reader(zpath, member_suffix):
    z = zipfile.ZipFile(zpath)
    name = next(n for n in z.namelist() if n.lower().endswith(member_suffix))
    return name, csv.reader(io.TextIOWrapper(z.open(name), encoding='utf-8', errors='replace'))


def atus():
    d = os.path.join(RAW, 'atus')
    res = {'files': files_info('atus')}
    need = {
        'atusresp-0324.zip': ['TUCASEID', 'TUYEAR', 'TUDIARYDAY', 'TRHOLIDAY', 'TELFS', 'TEHRUSLT', 'TRCHILDNUM', 'TUFNWGTP'],
        'atusrost-0324.zip': ['TUCASEID', 'TULINENO', 'TEAGE', 'TESEX', 'TERRP'],
        'atusact-0324.zip': ['TUCASEID', 'TUACTIVITY_N', 'TRCODEP', 'TUSTARTTIM', 'TUSTOPTIME', 'TUACTDUR24', 'TEWHERE'],
        'atuswho-0324.zip': ['TUCASEID', 'TUACTIVITY_N', 'TULINENO', 'TUWHO_CODE'],
        'atuscps-0324.zip': ['TUCASEID', 'GEREG', 'GESTFIPS'],
    }
    years = {}
    for zf, cols in need.items():
        name, r = zip_csv_reader(os.path.join(d, zf), '.dat')
        header = next(r)
        missing = [c for c in cols if c not in header]
        info = {'member': name, 'n_columns': len(header), 'missing_required': missing}
        if zf.startswith('atusresp'):
            iy, ih = header.index('TUYEAR'), header.index('TRHOLIDAY')
            c = Counter()
            for row in r:
                c[(row[iy], row[ih])] += 1
            for y in ('2019', '2020', '2021', '2024'):
                years[y] = {'respondents': c[(y, '0')] + c[(y, '1')], 'non_holiday': c[(y, '0')]}
        else:
            n = sum(1 for _ in r)
            info['rows'] = n
        res[zf] = info
    res['respondents_by_year'] = years
    return res


def lcl():
    d = os.path.join(RAW, 'lcl')
    res = {'files': files_info('lcl')}
    z = zipfile.ZipFile(os.path.join(d, 'Partitioned_LCL_Data.zip'))
    members = [n for n in z.namelist() if n.lower().endswith('.csv')]
    res['csv_members'] = len(members)
    households = defaultdict(set)
    acorn = Counter()
    rows = 0
    t_min, t_max = 'z', ''
    header = None
    for m in members:
        r = csv.reader(io.TextIOWrapper(z.open(m), encoding='utf-8', errors='replace'))
        h = next(r)
        if header is None:
            header = h
        ii, it, idt = h.index('LCLid'), h.index('stdorToU'), h.index('DateTime')
        ia = h.index('Acorn_grouped') if 'Acorn_grouped' in h else None
        seen = set()
        for row in r:
            rows += 1
            households[row[it]].add(row[ii])
            if row[ii] not in seen and ia is not None:
                seen.add(row[ii])
                acorn[row[ia]] += 1
            dt = row[idt]
            if dt < t_min:
                t_min = dt
            if dt > t_max:
                t_max = dt
    res['header'] = header
    res['rows'] = rows
    res['households'] = {k: len(v) for k, v in households.items()}
    res['acorn_grouped_households'] = dict(acorn)
    res['datetime_range'] = [t_min, t_max]
    wb = openpyxl_load(os.path.join(d, 'Tariffs.xlsx'))
    ws = wb[wb.sheetnames[0]]
    vals = list(ws.iter_rows(values_only=True))
    res['tariffs'] = {'sheets': wb.sheetnames, 'header': list(vals[0]), 'rows': len(vals) - 1,
                      'levels': dict(Counter(str(v[1]) for v in vals[1:])),
                      'first': str(vals[1][0]), 'last': str(vals[-1][0])}
    return res


def openpyxl_load(p, **kw):
    import openpyxl
    return openpyxl.load_workbook(p, read_only=True, data_only=True, **kw)


def crest():
    p = os.path.join(RAW, 'crest', 'CREST_Demand_Model_v2.3.3.xlsm')
    wb = openpyxl_load(p, keep_vba=False)
    sheets = {}
    for s in wb.sheetnames:
        ws = wb[s]
        sheets[s] = {'max_row': ws.max_row, 'max_col': ws.max_column}
    return {'files': files_info('crest'), 'sheets': sheets}


def ons():
    res = {'files': files_info('ons')}
    for fn in ('census2021-ts003.zip', 'census2021-ts017.zip'):
        z = zipfile.ZipFile(os.path.join(RAW, 'ons', fn))
        members = z.namelist()
        info = {'members': members}
        ew = [m for m in members if m.endswith('-ctry.csv')]
        if ew:
            r = csv.reader(io.TextIOWrapper(z.open(ew[0]), encoding='utf-8-sig'))
            info['ctry_header'] = next(r)
            info['ctry_rows'] = [row[:3] + row[3:6] for row in r]
        res[fn] = info
    return res


def openmeteo():
    res = {'files': files_info('openmeteo')}
    for fn in ('london_2013.json', 'loughborough_2013_2015.json'):
        d = json.load(open(os.path.join(RAW, 'openmeteo', fn), encoding='utf-8'))
        h = d['hourly']
        res[fn] = {'hours': len(h['time']), 'first': h['time'][0], 'last': h['time'][-1],
                   'variables': [k for k in h if k != 'time'],
                   'nulls': {k: sum(v is None for v in h[k]) for k in h if k != 'time'}}
    return res


def refit():
    d = os.path.join(RAW, 'refit_zenodo')
    res = {'files': files_info('refit_zenodo')}
    for fn in sorted(os.listdir(d)):
        if not fn.endswith('.csv'):
            continue
        with open(os.path.join(d, fn), encoding='utf-8', errors='replace') as f:
            r = csv.reader(f)
            header = next(r)
            first = next(r)
            n = 1
            last = first
            for row in r:
                n += 1
                last = row
        res[fn] = {'header': header, 'rows': n, 'first_time': first[0], 'last_time': last[0],
                   'approx_days': round(n * 8 / 86400, 1)}
    return res


def ukdale():
    p = os.path.join(RAW, 'ukdale', 'ukdale.zip')
    z = zipfile.ZipFile(p)
    names = z.namelist()
    houses = defaultdict(dict)
    for n in names:
        parts = n.strip('/').split('/')
        if len(parts) >= 2 and parts[-2].startswith('house_'):
            if parts[-1] == 'labels.dat':
                houses[parts[-2]]['labels'] = z.read(n).decode('utf-8', 'replace').split('\n')
            elif parts[-1].startswith('channel_') and parts[-1].endswith('.dat'):
                houses[parts[-2]].setdefault('channels', 0)
                houses[parts[-2]]['channels'] += 1
    meta_text = open(os.path.join(RAW, 'ukdale', 'metadata.json'), encoding='utf-8').read()
    licence_hits = sorted({meta_text[max(0, i - 80):i + 160].replace('\n', ' ')
                           for i in range(len(meta_text)) if meta_text.startswith('icen', i)})
    return {'files': [{'file': 'ukdale/ukdale.zip', 'bytes': os.path.getsize(p), 'sha256': sha256(p)}],
            'members': len(names),
            'houses': {h: {'channels': v.get('channels'), 'labels': [l for l in v.get('labels', []) if l.strip()]}
                       for h, v in sorted(houses.items())},
            'metadata_licence_context': licence_hits[:3]}


if __name__ == '__main__':
    out = {}
    for ds in sys.argv[2:]:
        try:
            out[ds] = globals()[ds]()
        except Exception as e:  # 记录失败而不是中断
            out[ds] = {'error': repr(e)}
    json.dump(out, sys.stdout, ensure_ascii=False, indent=1, default=str)
