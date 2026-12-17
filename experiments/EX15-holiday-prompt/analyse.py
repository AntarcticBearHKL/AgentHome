"""Pair the exploratory holiday prompts with the original same-date EX1 runs."""
from collections import defaultdict
import json
from pathlib import Path

import numpy as np


HERE = Path(__file__).resolve().parent
ORIGINAL = HERE.parent / 'exp' / 'T1' / 'jobs'
NEW = HERE / 'output' / 'T1' / 'jobs'
ARMS = ('none', 'name', 'public', 'full')
COMPARISONS = [('name', 'none'), ('public', 'name'), ('full', 'public'), ('full', 'none')]
SEED = 20241124


def read(file):
    return json.loads(file.read_text(encoding='utf-8'))


def jsonl(file):
    with file.open(encoding='utf-8') as stream:
        yield from map(json.loads, stream)


def measures(folder):
    outing_purpose = {}
    for event in jsonl(folder / 'events.jsonl'):
        action = event.get('payload', {}).get('action', {})
        if event['type'] == 'action' and event.get('ok') and action.get('type') == 'go_out':
            outing_purpose[event['personId'], event['t']] = action['purpose']
    minutes = defaultdict(int)
    for row in jsonl(folder / 'activity.jsonl'):
        activity, start, end = (row[key] for key in ('activity', 'start', 'end'))
        if activity == 'out':
            purpose = outing_purpose[row['personId'], start]
            bucket = 'work_away_min' if purpose in ('work', 'school') else 'nonwork_away_min'
            minutes[bucket] += end - start
            minutes['all_away_min'] += end - start
        if activity == 'work_or_study_at_home':
            minutes['work_home_min'] += end - start
    power = {r['minute']: r['w'] for r in jsonl(folder / 'power_total.jsonl')}
    assert set(power) == set(range(1440))
    profile = (np.array([power[m] for m in range(1440)]).reshape(48, 30).sum(axis=1) / 60000).tolist()
    return {
        'daytime_kwh': float(sum(profile[10:24])),
        'daily_kwh': float(sum(profile)),
        **{k: minutes[k] for k in ('work_away_min', 'nonwork_away_min', 'all_away_min', 'work_home_min')},
        'any_work_away': int(minutes['work_away_min'] > 0),
        'no_outings': int(minutes['all_away_min'] == 0),
    }


def summarize(rows, fields):
    array = np.asarray([[row[field] for field in fields] for row in rows], float)
    rng = np.random.default_rng(SEED)
    picks = rng.integers(0, len(rows), (2000, len(rows)))
    ci = np.quantile(array[picks].mean(axis=1), [0.025, 0.975], axis=0)
    return {field: {'mean': float(array[:, i].mean()), 'ci95': ci[:, i].tolist(),
                    'n_above_zero': int((array[:, i] > 0).sum()), 'n_below_zero': int((array[:, i] < 0).sum())}
            for i, field in enumerate(fields)}


def main():
    rows, invalid = {}, {}
    jobs = read(HERE / 'design.json')
    stems = {job['houseId']: job['id'].split('__holiday_')[0] for job in jobs}
    for home, stem in stems.items():
        for arm, folder in {
            'none': ORIGINAL / stem,
            'name': NEW / (stem + '__holiday_name_only'),
            'public': NEW / (stem + '__holiday_public_only'),
            'full': ORIGINAL / (stem + '__hol'),
        }.items():
            summary = read(folder / 'summary.json')
            if not summary['valid'] or not summary['replay']:
                invalid[folder.name] = summary['reasons']
                continue
            rows.setdefault(home, {})[arm] = measures(folder)
    houses = sorted(h for h, arms in rows.items() if len(arms) == len(ARMS))
    fields = list(rows[houses[0]]['none'])
    effects = {}
    for a, b in COMPARISONS:
        effects[f'{a}_minus_{b}'] = summarize([{k: rows[h][a][k] - rows[h][b][k] for k in fields} for h in houses], fields)
    comparisons_all_available = {}
    for a, b in COMPARISONS:
        keys = [h for h, arms in rows.items() if a in arms and b in arms]
        comparisons_all_available[f'{a}_minus_{b}'] = {'n': len(keys), 'outcomes': summarize([
            {k: rows[h][a][k] - rows[h][b][k] for k in fields} for h in keys], fields)}
    names_without_category = [h for h in rows if stems[h].split('__')[-1] in ('2013-03-29', '2013-04-01')]
    result = {
        'n_complete_four_way_households': len(houses),
        'n_per_arm': {a: sum(a in r for r in rows.values()) for a in ARMS},
        'invalid': invalid,
        'arm_means_complete_households': {a: {k: float(np.mean([rows[h][a][k] for h in houses])) for k in fields} for a in ARMS},
        'paired_effects_complete_households': effects,
        'paired_effects_all_available': comparisons_all_available,
        'good_friday_and_easter_monday_without_category_in_name': {
            'n': len(names_without_category),
            'name_minus_none': summarize([{k: rows[h]['name'][k] - rows[h]['none'][k] for k in fields}
                                          for h in names_without_category], fields),
        },
        'per_household': {home: {'date': stems[home].split('__')[-1], 'arm_outcomes': arms} for home, arms in rows.items()},
    }
    (HERE / 'results.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
