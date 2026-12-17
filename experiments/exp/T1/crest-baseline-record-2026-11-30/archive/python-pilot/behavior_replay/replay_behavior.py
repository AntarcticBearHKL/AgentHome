"""Replay archived T1 device schedules using CREST-based electrical parameters."""
import argparse
from collections import Counter, defaultdict
import csv
import math
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from run_comparison import (DAYTIME, DRAWS, SEED, contrast, digest, interval,
                            job_records, metrics, peak_change, read_lines,
                            read_object, reference, save, to_half)


# For duration-driven appliances, the original reference is the model's
# default wattage. Preserve the ratio for every recorded minute (hob settings).
DURATION = {"hob": ("HOB", 1800.0), "oven": ("OVEN", 2200.0), "tv": ("TV1", 90.0)}
CYCLES = {"kettle": "KETTLE", "washer": "WASHING_MACHINE",
          "dryer": "TUMBLE_DRYER", "dishwasher": "DISH_WASHER"}
DEVICES = tuple(DURATION) + tuple(CYCLES)
STANDBY_W = {"hob": 0.5, "oven": 0.5, "tv": 6.0, "kettle": 0.5,
             "washer": 1.2, "dryer": 1.0, "dishwasher": 1.2}


def get_parameters(table_path):
    with table_path.open(encoding="utf-8", newline="") as source:
        table = {r["short"]: r for r in csv.DictReader(source)}
    params = {}
    for obj, (short, original_w) in DURATION.items():
        row = table[short]
        new_w = 60000 * float(row["cycle_kwh"]) / float(row["cycle_minutes"])
        assert np.isfinite(new_w) and new_w > 0
        params[obj] = dict(crest_appliance=short, watts_at_reference=new_w,
                           agenthome_reference_w=original_w, scale=new_w / original_w)
    for obj, short in CYCLES.items():
        kwh = float(table[short]["cycle_kwh"])
        assert np.isfinite(kwh) and kwh > 0
        params[obj] = dict(crest_appliance=short, kwh_per_complete_cycle=kwh)
    return params


def device_runs(event_rows):
    by_object = defaultdict(list)
    for event in event_rows:
        payload = event["payload"]
        if event["type"] == "device_start":
            obj = payload["objectId"]
            if obj not in DEVICES:
                continue
            start = payload.get("start", event["t"])
            duration = payload["durationMin"]
            assert isinstance(start, int) and 0 <= start < 1440
            assert math.isfinite(duration) and duration > 0
            by_object[obj].append(dict(start=start, duration=duration, payload=payload))
        elif event["type"] == "device_stop":
            obj = payload["objectId"]
            if obj not in DEVICES:
                continue
            at = payload.get("at", event["t"])
            run = next((r for r in reversed(by_object[obj]) if r["start"] <= at), None)
            assert run is not None and run["payload"]["traceId"] == payload["traceId"]
            # Mirror the integer-minute exported power and stop semantics.
            run["duration"] = max(1, min(run["duration"], at - run["start"]))
    return by_object


def replay_day(folder, original, params):
    measured = {obj: np.full(1440, np.nan) for obj in DEVICES}
    archived_total = np.zeros(1440)
    for row in read_lines(folder / "power.jsonl"):
        minute = row["minute"]
        obj = row["deviceId"]
        assert isinstance(minute, int) and 0 <= minute < 1440
        w = row["w"]
        assert np.isfinite(w) and w >= 0
        archived_total[minute] += w
        if obj in measured:
            assert not np.isfinite(measured[obj][minute])
            measured[obj][minute] = w
    np.testing.assert_allclose(archived_total, original, atol=1e-8, rtol=0)
    runs = device_runs(read_lines(folder / "events.jsonl"))
    changes = {}
    counts = Counter()
    partial_cycles = Counter()
    for obj, old in measured.items():
        if np.isnan(old).all():
            assert not runs[obj]
            changes[obj] = np.zeros(1440)
            continue
        assert np.isfinite(old).all()
        # Last visible run wins if runs share a minute, just as in the kernel.
        owner = np.full(1440, -1, dtype=int)
        for i, trace in enumerate(runs[obj]):
            start = trace["start"]
            end = min(1440, math.ceil(start + trace["duration"]))
            owner[start:end] = i
        np.testing.assert_allclose(old[owner < 0], STANDBY_W[obj], atol=0.00051, rtol=0)
        updated = old.copy()
        for i, trace in enumerate(runs[obj]):
            minutes = np.flatnonzero(owner == i)
            if not minutes.size:
                continue
            starts = trace["start"]
            source = trace["payload"]
            counts[obj] += 1
            if obj in DURATION:
                assert source["kind"] == "constant" and (old[minutes] > 0).all()
                if obj != "hob":
                    np.testing.assert_allclose(old[minutes], source["constantW"], atol=0.00051, rtol=0)
                updated[minutes] *= params[obj]["scale"]
            else:
                assert source["kind"] == "trace"
                full = np.array(source["powerW"], dtype=float)
                indices = minutes - starts
                assert full.size and indices[0] >= 0 and indices[-1] < full.size
                assert np.isfinite(full).all() and (full >= 0).all() and full.sum() > 0
                np.testing.assert_allclose(old[minutes], full[indices], atol=0.00051, rtol=0)
                scale = params[obj]["kwh_per_complete_cycle"] * 60000 / full.sum()
                updated[minutes] = old[minutes] * scale
                if minutes.size == full.size:
                    np.testing.assert_allclose(updated[minutes].sum() / 60000,
                                               params[obj]["kwh_per_complete_cycle"], atol=1e-6)
                else:
                    partial_cycles[obj] += 1
        changes[obj] = updated - old
        assert not changes[obj][owner < 0].any()
    delta = np.sum(list(changes.values()), axis=0)
    updated = original + delta
    assert np.isfinite(updated).all() and (updated >= 0).all()
    return updated, changes, counts, partial_cycles


def run(repo, out):
    table = repo / "data/processed/crest/appliances.csv"
    params = get_parameters(table)
    profiles, output, counts, partial = {}, {}, Counter(), Counter()
    all_deltas, all_peaks = defaultdict(list), defaultdict(list)
    by_device = defaultdict(list)
    file_hashes = {}
    for house, records, hashes in job_records(repo):
        profiles[house] = {"holiday": records[0]["date"], "days": []}
        original, updated = [], []
        device_days = defaultdict(list)
        for row in records:
            folder = repo / "runs/exp/T1/jobs" / row["job_id"]
            for name in ("events.jsonl", "power.jsonl"):
                path = folder / name
                file_hashes[path.relative_to(repo).as_posix()] = digest(path)
            fresh, changes, c, p = replay_day(folder, row["original_w"], params)
            counts.update(c)
            partial.update(p)
            original.append(to_half(row["original_w"]))
            updated.append(to_half(fresh))
            for obj, w in changes.items():
                device_days[obj].append(to_half(w))
            profiles[house]["days"].append({
                "date": row["date"], "job_id": row["job_id"],
                "minute_w_04_to_04": fresh.round(6).tolist(),
                "change_from_original_daytime_kwh_by_device":
                    {obj: float(np.sum(to_half(w)[DAYTIME])) for obj, w in changes.items()},
            })
        for name, days in (("agenthome", original), ("crest_power_replay", updated)):
            all_deltas[name].append(contrast(days))
            all_peaks[name].append(peak_change(days))
        for obj in DEVICES:
            by_device[obj].append(float(contrast(device_days[obj])[DAYTIME].sum()))
        profiles[house]["half_hour_holiday_delta_kwh"] = contrast(updated).tolist()
        output[house] = {"per_device_delta_change_kwh": {k: v[-1] for k, v in by_device.items()}}

    assert len(profiles) == 25 and sum(len(x["days"]) for x in profiles.values()) == 75
    holidays = sorted({x["holiday"] for x in profiles.values()})
    ref_file, ids, real_deltas, real_peaks, real_profile = reference(repo, holidays)
    real_day_values = real_deltas[:, DAYTIME].sum(axis=1)
    ref_day, ref_peak = float(real_day_values.mean()), float(real_peaks.mean())
    prior_file = out.parent / "summary.json"
    prior = read_object(prior_file)
    np.testing.assert_allclose(prior["reference"]["daytime_delta_kwh"], ref_day, atol=1e-10)
    np.testing.assert_allclose(prior["reference"]["peak_shift_hours"], ref_peak, atol=1e-10)
    np.testing.assert_allclose(prior["reference"]["half_hour_delta_kwh"], real_profile, atol=1e-10)
    np.testing.assert_allclose(prior["models"]["agenthome"]["half_hour_delta_kwh"],
                               np.mean(all_deltas["agenthome"], axis=0), atol=1e-10)

    # Paired household bootstrap and LCL meter-cluster bootstrap as in test 1.
    rng = np.random.default_rng(SEED)
    ix = rng.integers(0, 25, (DRAWS, 25))
    meters, inv = np.unique(ids, return_inverse=True)
    meter_ix = rng.integers(0, len(meters), (DRAWS, len(meters)))
    denom = np.bincount(inv)[meter_ix].sum(axis=1)
    ref_day_boot = np.bincount(inv, weights=real_day_values)[meter_ix].sum(axis=1) / denom
    ref_peak_boot = np.bincount(inv, weights=real_peaks)[meter_ix].sum(axis=1) / denom
    models, errors = {}, {}
    for name in ("agenthome", "crest_power_replay"):
        data = np.array(all_deltas[name])
        peaks = np.array(all_peaks[name])
        bday = data[:, DAYTIME].sum(axis=1)[ix].mean(axis=1)
        bpeak = peaks[ix].mean(axis=1)
        models[name] = metrics(data, peaks, real_profile, ref_day, ref_peak)
        models[name].update(daytime_delta_95pct_ci_kwh=interval(bday),
                            peak_shift_95pct_ci_hours=interval(bpeak))
        errors[name] = (np.abs(bday - ref_day_boot), np.abs(bpeak - ref_peak_boot))
    changes = {}
    keys = ("daytime_absolute_error_kwh", "peak_absolute_error_hours")
    for i, key in enumerate(keys):
        diffs = errors["agenthome"][i] - errors["crest_power_replay"][i]
        changes[key] = {"error_reduction": models["agenthome"][key] - models["crest_power_replay"][key],
                        "error_reduction_95pct_ci": interval(diffs)}
    contribution = {obj: float(np.mean(deltas)) for obj, deltas in by_device.items()}
    np.testing.assert_allclose(sum(contribution.values()),
                               models["crest_power_replay"]["daytime_delta_kwh"] -
                               models["agenthome"]["daytime_delta_kwh"], atol=1e-10)
    save(out / "summary.json", {
        "method": "Frozen executed AgentHome device schedules, CREST v2.3.3 appliance parameters, existing off-state power and unmapped appliances",
        "scope": "25 households, 75 archived simulated household-days, existing T1 LCL complete meter-event triplets",
        "duration_driven": "CREST typical kWh divided by typical duration. Scale archive active watts relative to original default appliance wattage to retain relative heat settings. Same active minutes.",
        "cycle_driven": "Rescale original complete trace to CREST cycle kWh. Apply the same scale to recorded minutes only when trimmed. Same start and duration.",
        "appliance_parameters": params,
        "visible_runs": dict(counts),
        "partial_cycle_runs": dict(partial),
        "mean_change_to_daytime_holiday_contrast_by_appliance_kwh": contribution,
        "reference": prior["reference"],
        "models": models,
        "reduction_of_error_vs_agenthome": changes,
    })
    save(out / "profiles.json", profiles)
    save(out / "device_attribution_by_household.json", output)
    save(out / "input_manifest.json", {"source": str(repo), "source_files_sha256": {
        **hashes, **file_hashes, table.relative_to(repo).as_posix(): digest(table),
        ref_file.relative_to(repo).as_posix(): digest(ref_file),
    }, "prior_comparison_sha256": digest(prior_file)})
    print(f"Validated {len(profiles)} households, 75 household-days and {sum(counts.values())} mapped runs.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    args = parser.parse_args()
    run(args.source.resolve(), Path(__file__).resolve().parent)

