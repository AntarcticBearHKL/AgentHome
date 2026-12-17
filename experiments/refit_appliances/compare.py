"""Appliance use on the EX1 holidays against appliance submeter records (the two REFIT tables of the paper).

Needs the raw REFIT and UK-DALE data and the cache written by GridHome/analysis/eval/refdata.py.
results.json holds every metric that was compared; the tables list those within the stated limits at both thresholds.
"""
from collections import Counter, defaultdict
import csv
from datetime import date, datetime, timedelta, timezone
import json
import mmap
import os
from pathlib import Path
from zipfile import ZipFile

import numpy as np


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / 'GridHome' / 'data'
RAW = Path(os.environ.get('GRIDHOME_RAW') or ROOT / 'data' / 'raw')
WORK = Path(os.environ.get('GRIDHOME_WORK') or ROOT / 'data' / 'work')
JOBS = HERE.parent / 'exp' / 'T1' / 'jobs'
REFIT_CACHE = WORK / 'evalcache'
HOLIDAYS = (
    '2013-03-29', '2013-04-01', '2013-05-06', '2013-05-27', '2013-08-26',
    '2014-04-18', '2014-04-21', '2014-05-05', '2014-05-26', '2014-08-25',
    '2015-04-03', '2015-04-06', '2015-05-04', '2015-05-25', '2015-08-31',
)
# Thresholds tested, gap for separating bouts, shortest retained bout, duration under agent control.
RULES = {
    'tv': ((20, 30), 10, 5, True),
    'kettle': ((20, 30), 2, 1, False),
    'washer': ((20, 30), 30, 10, False),
    'dishwasher': ((20, 30), 30, 10, False),
    'dryer': ((20, 30), 10, 10, False),
    'hob': ((20, 30), 5, 5, True),
    'oven': ((20, 30), 10, 5, True),
    'hair_dryer': ((20, 30), 2, 1, False),
    'light_kitchen': ((3, 5), 5, 2, True),
    'light_living': ((3, 5), 5, 2, True),
    'light_bed1': ((3, 5), 5, 2, True),
}
DALE_LABELS = {
    (1, 'kitchen_lights'): 'light_kitchen',
    (1, 'livingroom_s_lamp'): 'light_living',
    (1, 'bedroom_d_lamp'): 'light_bed1',
    (1, 'hair_dryer'): 'hair_dryer',
    (5, 'hairdryer'): 'hair_dryer',
    (5, 'oven'): 'oven',
    (5, 'electric_hob'): 'hob',
}
REFIT_CLASSES = ('tv', 'kettle', 'washer', 'dishwasher')


def read_csv(path):
    with path.open(encoding='utf-8', newline='') as stream:
        return list(csv.DictReader(stream))


def day_start(label):
    d = date.fromisoformat(label)
    march, october = date(d.year, 3, 31), date(d.year, 10, 31)
    summer = march - timedelta(days=(march.weekday() + 1) % 7) <= d < october - timedelta(days=(october.weekday() + 1) % 7)
    return int(datetime(d.year, d.month, d.day, 4 - summer, tzinfo=timezone.utc).timestamp())


def day_array(sums, counts):
    good = np.flatnonzero(counts > 0)
    if len(good) < 1320 or np.max(np.diff(np.r_[-1, good, 1440])) > 31:
        return None
    return np.interp(np.arange(1440), good, sums[good] / counts[good])


def collect_simulation():
    power = defaultdict(dict)
    actions = Counter()
    starts = Counter()
    covered = Counter()
    activity = Counter()
    residents = 0
    days = sorted(JOBS.glob('*__hol'))
    for folder in days:
        cfg = json.loads((folder / 'config.json').read_text(encoding='utf-8'))
        summary = json.loads((folder / 'summary.json').read_text(encoding='utf-8'))
        assert summary['valid'] and summary['replay']
        residents += sum(p['age'] >= 15 for p in cfg['people'])
        case = (summary['houseId'], summary['date'])
        objects = {o['id']: o['type'] for o in cfg['objects']}
        bins = {obj: np.zeros(1440) for obj in objects if obj in RULES}
        with (folder / 'power.jsonl').open(encoding='utf-8') as stream:
            for row in map(json.loads, stream):
                if row['deviceId'] in bins:
                    bins[row['deviceId']][row['minute']] = row['w']
        for obj, values in bins.items():
            power[obj][case] = values
        with (folder / 'events.jsonl').open(encoding='utf-8') as stream:
            events = list(map(json.loads, stream))
        successful = set()
        for event in events:
            p = event['payload']
            obj = p.get('objectId')
            group = objects.get(obj)
            if event['type'] == 'use_result' and group and p.get('ok'):
                actions[group, str(p['action'])] += 1
                successful.add((event['t'], obj, p.get('personId')))
        for event in events:
            p = event['payload']
            obj = p.get('objectId')
            group = objects.get(obj)
            if event['type'] == 'device_start' and group and p.get('personId'):
                starts[group] += 1
                if (event['t'], obj, p['personId']) in successful:
                    covered[group] += 1
        with (folder / 'activity.jsonl').open(encoding='utf-8') as stream:
            for row in map(json.loads, stream):
                activity[row['activity']] += row['end'] - row['start']
    return power, {'household_days': len(days), 'people_15_or_over': residents,
                   'successful_tools': {f'{g}.{a}': n for (g, a), n in sorted(actions.items())},
                   'resident_linked_device_starts': {g: {'total': n, 'with_successful_action': covered[g]} for g, n in sorted(starts.items())},
                   'activity_person_minutes': dict(sorted(activity.items()))}


def raw_refit_dryer(house, channel):
    path = WORK / 'refit' / f'CLEAN_House{int(house[5:])}.csv'
    if not path.exists():
        return {}
    with path.open('rb') as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
        first = data.find(b'\n') + 1

        def lower_bound(target):
            lo, hi = first, len(data)
            while lo < hi:
                mid = (lo + hi) // 2
                start = data.rfind(b'\n', first - 1, mid) + 1
                end = data.find(b'\n', mid)
                end = len(data) if end == -1 else end
                value = int(data[start:end].split(b',', 2)[1])
                if value < target:
                    lo = min(len(data), end + 1)
                else:
                    hi = start
            return lo

        values = {}
        for label in HOLIDAYS:
            start = day_start(label)
            sums, counts = np.zeros(1440), np.zeros(1440, dtype=int)
            raw = data[lower_bound(start):lower_bound(start + 86400)]
            for line in raw.splitlines():
                fields = line.split(b',')
                if fields[-1] not in (b'0', b'0.0') or fields[channel + 2] in (b'', b'NaN'):
                    continue
                minute = (int(fields[1]) - start) // 60
                if 0 <= minute < 1440:
                    counts[minute] += 1
                    sums[minute] += float(fields[channel + 2])
            result = day_array(sums, counts)
            if result is not None:
                values[house, label] = result
        return values


def collect_refit():
    split = {r['id']: r['split'] for r in read_csv(DATA / 'splits' / 'refit_split.csv')}
    meta = defaultdict(list)
    for r in read_csv(DATA / 'refit_households.csv'):
        meta[f"REFIT{int(r['house']):02d}"].append(r)
    out, occupancy = defaultdict(dict), {}
    for path in sorted(REFIT_CACHE.glob('refit_REFIT*.npz')):
        house = path.stem.split('_')[1]
        if split.get(house) != 'test':
            continue
        channels = Counter(r['device_class'] for r in meta[house])
        occupancy[house] = int(meta[house][0]['occupancy'])
        included = [c for c in REFIT_CLASSES if channels[c] == 1 and (c != 'washer' or channels['washer_dryer'] == 0)]
        with np.load(path, allow_pickle=True) as cache:  # Produced locally by GridHome/analysis/eval/refdata.py.
            rows = cache['days'].item()
        for day in HOLIDAYS:
            row = rows.get(day)
            if row:
                for c in included:
                    if c in row['classes']:
                        out[c][house, day] = row['classes'][c]
        for r in meta[house]:
            if r['appliance_label'].lower() == 'tumble dryer':
                out['dryer'].update(raw_refit_dryer(house, int(r['channel'])))
    return out, occupancy


def collect_dale():
    out = defaultdict(dict)
    windows = [(label, day_start(label)) for label in HOLIDAYS]
    path = RAW / 'ukdale' / 'ukdale.zip'
    with ZipFile(path) as z:
        for house in sorted({h for h, _ in DALE_LABELS}):
            for row in z.read(f'house_{house}/labels.dat').decode().splitlines():
                channel, label = row.split(maxsplit=1)
                group = DALE_LABELS.get((house, label))
                if not group:
                    continue
                sums = np.zeros((len(windows), 1440))
                counts = np.zeros((len(windows), 1440), dtype=int)
                i = 0
                with z.open(f'house_{house}/channel_{channel}.dat') as raw:
                    for line in raw:
                        stamp = int(line[:10])
                        while i < len(windows) and stamp >= windows[i][1] + 86400:
                            i += 1
                        if i == len(windows):
                            break
                        if stamp >= windows[i][1]:
                            minute = (stamp - windows[i][1]) // 60
                            sums[i, minute] += float(line.split()[1])
                            counts[i, minute] += 1
                for i, (day, _) in enumerate(windows):
                    arr = day_array(sums[i], counts[i])
                    if arr is not None:
                        out[group][f'UKDALE{house}', day] = arr
                print(f'UK-DALE house {house} {group}: {len(out[group])} eligible days pooled', flush=True)
    return out


def summarize(days, threshold, gap, minimum):
    if not days:
        return None
    runs = {}
    for key, p in days.items():
        a = np.flatnonzero(p >= threshold)
        chunks = np.split(a, np.where(np.diff(a) > gap)[0] + 1) if len(a) else []
        runs[key] = [(int(q[0]), int(q[-1]) + 1) for q in chunks if q[-1] + 1 - q[0] >= minimum]
    complete = [(s, e) for eps in runs.values() for s, e in eps if s > 0 and e < 1440]
    starts = np.array([s for s, _ in complete])
    first = [eps[0][0] for eps in runs.values() if eps and eps[0][0] > 0]
    intervals = [b[0] - a[0] for eps in runs.values() for a, b in zip(eps, eps[1:]) if a[0] > 0 and b[1] < 1440]
    med = lambda values: float(np.median(values)) if len(values) else None
    return {
        'measured_homes': len({h for h, _ in days}), 'device_days': len(days), 'bounded_episodes': len(complete), 'repeat_intervals': len(intervals),
        'days_used_pct': 100 * np.mean([bool(eps) for eps in runs.values()]),
        'starts_per_day': float(np.mean([len(eps) for eps in runs.values()])),
        'median_start_minute': med(starts), 'median_first_start_minute': med(first),
        'starts_before_12_pct': float(100 * np.mean(starts < 480)) if len(starts) else None,
        'starts_after_17_pct': float(100 * np.mean(starts >= 780)) if len(starts) else None,
        'median_duration_min': med([e - s for s, e in complete]),
        'median_daily_active_min': med([sum(e - s for s, e in eps) for eps in runs.values()]),
        'median_gap_between_starts_min': med(intervals),
    }


METRICS = {
    'days_used_pct': ('at least one use (%)', 10, 0, 'days'),
    'starts_per_day': ('starts per device-day', .25, .20, 'days'),
    'median_start_minute': ('median clock time of a start', 60, 0, 'events'),
    'median_first_start_minute': ('median clock time of the first start of a day', 60, 0, 'events'),
    'starts_before_12_pct': ('starts before 12:00 (%)', 10, 0, 'events'),
    'starts_after_17_pct': ('starts after 17:00 (%)', 10, 0, 'events'),
    'median_duration_min': ('median on-session duration (minutes)', 15, .20, 'events'),
    'median_daily_active_min': ('median daily active time (minutes)', 15, .20, 'events'),
    'median_gap_between_starts_min': ('median interval between starts (minutes)', 30, .20, 'gaps'),
}


def evaluate(refit, dale, sim, occupancy):
    full, close = {}, []
    for dev, (thresholds, gap, minimum, manual) in RULES.items():
        data = refit if dev in (*REFIT_CLASSES, 'dryer') else dale
        group = 'REFIT' if data is refit else 'UK-DALE'
        actual, virtual = data.get(dev, {}), sim.get(dev, {})
        strata = {'all': actual}
        if data is refit:
            strata['small_households'] = {key: a for key, a in actual.items() if occupancy[key[0]] in (1, 2)}
        per_group = {}
        for sub, reference in strata.items():
            per_group[sub] = [{'threshold_w': t, 'real': summarize(reference, t, gap, minimum),
                               'sim': summarize(virtual, t, gap, minimum)} for t in thresholds]
        full[dev] = {'reference': group, 'agent_controls_duration': manual,
                     'off_gap_min': gap, 'min_session_min': minimum, 'comparison': per_group}
        for metric, (desc, floor, relative, sample) in METRICS.items():
            if metric in ('median_duration_min', 'median_daily_active_min') and not manual:
                continue
            for sub, rows in per_group.items():
                def passes(row):
                    a, b = row['real'], row['sim']
                    nkey = {'days': 'device_days', 'events': 'bounded_episodes', 'gaps': 'repeat_intervals'}[sample]
                    if not a or not b or min(a[nkey], b[nkey]) < 10 or min(a['device_days'], b['device_days']) < 10:
                        return False
                    if a[metric] is None or b[metric] is None:
                        return False
                    return abs(a[metric] - b[metric]) <= max(floor, relative * abs(a[metric]))
                if all(map(passes, rows)):
                    close.append({'device': dev, 'reference': group, 'subset': sub, 'metric': metric, 'metric_label': desc,
                                  'reference_homes': rows[0]['real']['measured_homes'],
                                  'values': [{'threshold_w': r['threshold_w'], 'real': r['real'][metric], 'sim': r['sim'][metric]} for r in rows]})
    return full, close


if __name__ == '__main__':
    sim, audit = collect_simulation()
    refit, occupancy = collect_refit()
    print('REFIT reference device-days', {k: len(v) for k, v in refit.items()}, flush=True)
    dale = collect_dale()
    full, close = evaluate(refit, dale, sim, occupancy)
    result = {'holiday_dates': HOLIDAYS, 'criteria': METRICS, 'simulation_audit': audit, 'device_statistics': full, 'close_metrics': close}
    (HERE / 'results.json').write_text(json.dumps(result, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    print('Robust close matches:', len(close), flush=True)
