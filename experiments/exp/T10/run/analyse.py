"""EX6 expansion (copy of EX6-clock-rerun/analyse.py without the 72-job asserts). Analyse verified EX6 runs and LCL meters over identical local-clock windows."""
import csv
from collections import defaultdict
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import sys

import numpy as np
import pyarrow.parquet as pq


HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]  # experiments/exp/T10/run -> repository
DATA = REPO / 'GridHome' / 'data'
HALFHOURLY = Path(os.environ.get('GRIDHOME_WORK') or REPO / 'data' / 'work') / 'lcl_halfhourly'
RUNS = HERE.parent / 'jobs'
ARMS = ('I1', 'I2', 'I3')
SEED = 20241124
N_BOOT = 2000
DAY = timedelta(days=1)
HALF = timedelta(minutes=30)


def read_json(file):
    return json.loads(file.read_text(encoding='utf-8'))


def csv_rows(file):
    with file.open(encoding='utf-8', newline='') as stream:
        return list(csv.DictReader(stream))


def tariff_pairs():
    tariffs = defaultdict(list)
    for row in csv_rows(DATA / 'lcl_price_events.csv'):
        tariffs[row['date']].append(row)
    pairs = []
    for pair in read_json(HERE / 'pairs.json'):
        event_date = pair['event']
        assert len(tariffs[event_date]) == 1
        tariff = tariffs[event_date][0]
        start = datetime.fromisoformat(tariff['start'])
        end = datetime.fromisoformat(tariff['end']) + HALF
        assert (end - start) // HALF == int(tariff['half_hours'])
        origin = datetime.fromisoformat(event_date) + timedelta(hours=4)
        lo, hi = max(start, origin), min(end, origin + DAY)
        assert lo < hi
        first, last = (lo - origin) // HALF, (hi - origin) // HALF
        pairs.append({**pair, 'start_slot': first, 'end_slot': last, 'full_window': lo == start and hi == end})
    return pairs


def simulation_days():
    notices = read_json(HERE / 'expected-notices.json')
    plan = read_json(HERE / 'design.json')
    days = {}
    issues = {}
    for job in plan:
        job_id = job['id']
        folder = RUNS / job_id
        if not (folder / 'summary.json').is_file():
            issues[job_id] = 'missing summary'
            continue
        summary = read_json(folder / 'summary.json')
        if not summary['valid'] or not summary['replay']:
            issues[job_id] = 'failed validity or replay'
            continue
        with (folder / 'llm.jsonl').open(encoding='utf-8') as stream:
            first_call = json.loads(next(stream))
        if not any(notices[job_id] in (message.get('content') or '') for message in first_call['messages']):
            issues[job_id] = 'first model call has the wrong display text'
            continue
        with (folder / 'power_total.jsonl').open(encoding='utf-8') as stream:
            values = {row['minute']: row['w'] for row in map(json.loads, stream)}
        if set(values) != set(range(1440)):
            issues[job_id] = 'incomplete minute load series'
            continue
        series = np.array([values[i] for i in range(1440)]).reshape(48, 30).sum(axis=1) / 60000
        days[job['houseId'], job['condition'], job['date']] = series
    return days, issues


def read_real_days(wanted):
    split = {r['id'] for r in csv_rows(DATA / 'splits' / 'lcl_split.csv') if r['split'] == 'test'}
    people = pq.ParquetFile(DATA / 'lcl_households.parquet').read(columns=['lclid', 'group']).to_pylist()
    ids = [r['lclid'] for r in people if r['lclid'] in split and r['group'] == 'ToU']
    sample = np.random.default_rng(SEED).permutation(ids)[:80]
    days = defaultdict(dict)
    for house in sample:
        values = {}
        for file in sorted((HALFHOURLY / f'LCLid={house}').glob('*.parquet')):
            table = pq.ParquetFile(file).read(columns=['DateTime', 'kwh'])
            for time, kwh in zip(table['DateTime'].to_pylist(), table['kwh'].to_pylist()):
                values.setdefault(time, kwh)
        for date in wanted:
            origin = datetime.fromisoformat(date) + timedelta(hours=4)
            # LCL DateTime marks the end of the interval.
            series = np.array([values.get(origin + i * HALF, np.nan) for i in range(1, 49)], float)
            observed = np.flatnonzero(np.isfinite(series))
            if len(observed) >= 46:
                days[house][date] = np.interp(np.arange(48), observed, series[observed])
    return days


def mean_ci(by_house):
    values = np.array([np.mean(rows) for _, rows in sorted(by_house.items()) if rows])
    if not len(values):
        return {'n': 0}
    draw = np.random.default_rng(SEED).integers(0, len(values), size=(N_BOOT, len(values)))
    ci = np.quantile(values[draw].mean(axis=1), [0.025, 0.975])
    return {'n': len(values), 'mean_kwh': float(values.mean()), 'ci95_kwh': ci.tolist()}


def estimate(pairs, simulation, real):
    contrasts = {arm: defaultdict(list) for arm in ARMS}
    differences = {f'{a}_minus_{b}': defaultdict(list) for a, b in [('I1', 'I2'), ('I3', 'I2'), ('I3', 'I1')]}
    field = defaultdict(list)
    for pair in pairs:
        event, normal, home = (pair[k] for k in ('event', 'normal', 'houseId'))
        win = slice(pair['start_slot'], pair['end_slot'])
        arm_deltas = {}
        for arm in ARMS:
            if (home, arm, event) in simulation and (home, arm, normal) in simulation:
                delta = (simulation[home, arm, event][win] - simulation[home, arm, normal][win]).sum()
                arm_deltas[arm] = float(delta)
                contrasts[arm][home].append(delta)
        for label, homes in differences.items():
            a, b = label.split('_minus_')
            if a in arm_deltas and b in arm_deltas:
                homes[home].append(arm_deltas[a] - arm_deltas[b])
        for real_home, days in real.items():
            if event in days and normal in days:
                field[real_home].append(float((days[event][win] - days[normal][win]).sum()))
    return {
        'simulator_event_normal_pairs_planned': len(pairs),
        'simulator': {arm: mean_ci(homes) for arm, homes in contrasts.items()},
        'same_household_prompt_contrasts': {label: mean_ci(homes) for label, homes in differences.items()},
        'lcl_event_normal_pairs_available': sum(map(len, field.values())),
        'lcl': mean_ci(field),
    }


def main():
    pairs = tariff_pairs()
    complete = [pair for pair in pairs if pair['full_window']]
    wanted = {pair[s] for pair in pairs for s in ('event', 'normal')}
    real = read_real_days(wanted)
    reference_only = '--reference-only' in sys.argv
    if reference_only:
        simulation, issues = {}, {}
    else:
        simulation, issues = simulation_days()
    balanced = [pair for pair in complete if all(
        (pair['houseId'], arm, date) in simulation for arm in ARMS for date in (pair['event'], pair['normal'])
    )]
    results = {
        'provenance': read_json(HERE / 'provenance.json'),
        'verified_simulator_runs': len(simulation),
        'reference_only': reference_only,
        'validation_issues': issues,
        'primary': estimate(complete, simulation, real),
        'sensitivity_observed_portion_of_all_windows': estimate(pairs, simulation, real),
        'early_events_clipped_in_sensitivity': [pair for pair in pairs if not pair['full_window']],
    }
    if not reference_only:
        results['primary_common_household_event_pairs'] = estimate(balanced, simulation, real)
    name = 'lcl-reference.json' if reference_only else 'results.json'
    (HERE / name).write_text(json.dumps(results, indent=2) + '\n', encoding='utf-8')
    print(f'[EX6-expand] {name}, simulation verified {len(simulation)}/{len(read_json(HERE / "design.json"))}, issues {len(issues)}. Primary window pairs {len(complete)}/{len(pairs)}.')
    return int(bool(issues))


if __name__ == '__main__':
    raise SystemExit(main())
