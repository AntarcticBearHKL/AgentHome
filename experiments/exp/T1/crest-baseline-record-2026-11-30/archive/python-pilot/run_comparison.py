"""Offline T1 CREST comparison. Reads original data and writes only here."""
import argparse
from collections import defaultdict
from contextlib import contextmanager
from datetime import date, timedelta
from functools import cache
import hashlib
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import sys
from types import ModuleType

import numpy as np

ARMS = ("agenthome", "crest_calendar", "agenthome_crest", "crest_holiday_weekend")
SIMULATED = ARMS[1:]
DAYTIME = slice(10, 24)  # 09:00-16:00 on the 04:00 clock.
MORNING = slice(2, 14)   # 05:00-11:00 on the 04:00 clock.
DRAWS = 2000
SEED = 20261129


def digest(path):
    return hashlib.file_digest(path.open("rb"), "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(path.read_bytes()).hexdigest()


def read_object(path):
    return json.loads(path.read_text(encoding="utf-8"))


def read_lines(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream if line.strip()]


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def to_half(watts):
    return np.asarray(watts, dtype=float).reshape(48, 30).sum(axis=1) / 60000


def peak(half):
    return 5.25 + 0.5 * float(np.argmax(half[MORNING]))


def shift(d, by):
    return (date.fromisoformat(d) + timedelta(days=by)).isoformat()


def contrast(profiles):
    holiday, before, after = [np.asarray(x) for x in profiles]
    return holiday - (before + after) / 2


def peak_change(profiles):
    holiday, before, after = profiles
    return peak(holiday) - (peak(before) + peak(after)) / 2


def job_records(root):
    groups = defaultdict(dict)
    inputs = {}
    job_list = root / "runs/exp/T1/jobs.list.json"
    inputs[job_list.relative_to(root).as_posix()] = digest(job_list)
    for job in read_object(job_list):
        key = (job["date"], job.get("event") == "holiday")
        if key in groups[job["houseId"]]:
            raise ValueError(f"duplicate T1 case {job['houseId']} {key}")
        groups[job["houseId"]][key] = job["id"]
    assert len(groups) == 25
    for house, group in sorted(groups.items(), key=lambda pair: int(pair[0].split("-")[-1])):
        (holiday,) = (d for d, with_event in group if with_event)
        selected = [(holiday, True), (shift(holiday, -7), False), (shift(holiday, 7), False)]
        records = []
        for d, with_event in selected:
            folder = root / "runs/exp/T1/jobs" / group[(d, with_event)]
            activity_file = folder / "activity.jsonl"
            power_file = folder / "power_total.jsonl"
            summary_file = folder / "summary.json"
            for p in (activity_file, power_file, summary_file):
                inputs[p.relative_to(root).as_posix()] = digest(p)
            summary = read_object(summary_file)
            assert summary["houseId"] == house and summary["date"] == d
            people = {p["id"]: np.full(1440, -1, dtype=np.int8) for p in summary["people"]}
            for row in read_lines(activity_file):
                start, end = row["start"], row["end"]
                assert isinstance(start, int) and isinstance(end, int) and 0 <= start <= end <= 1440
                segment = people[row["personId"]][start:end]
                assert (segment == -1).all(), (folder, row)
                segment[:] = int(row["activity"] not in {"sleep", "out"})
            signed = np.array(list(people.values()))
            assert (signed >= 0).all(), folder
            active = signed[:, 5::10].sum(axis=0)
            assert active.shape == (144,)
            watts = np.full(1440, np.nan)
            for row in read_lines(power_file):
                m = row["minute"]
                assert 0 <= m < 1440 and np.isnan(watts[m])
                watts[m] = row["w"]
            assert np.isfinite(watts).all() and (watts >= 0).all()
            records.append({"date": d, "job_id": folder.name, "n": len(people),
                            "active": active.tolist(), "original_w": watts})
        assert len({r["n"] for r in records}) == 1
        yield house, records, inputs


@contextmanager
def attributes(obj, replacements):
    originals = {key: getattr(obj, key) for key in replacements}
    try:
        for key, value in replacements.items():
            setattr(obj, key, value)
        yield
    finally:
        for key, value in originals.items():
            setattr(obj, key, value)


def load_port(root):
    path = root / "pipeline/eval/crest_full.py"
    spec = spec_from_file_location("t1_readonly_crest", path)
    port = module_from_spec(spec)
    # The port imports only this path from common, which also imports pandas.
    if "common" in sys.modules:
        raise RuntimeError("unexpected common module present")
    paths = ModuleType("common")
    paths.PROCESSED = root / "data/processed"
    sys.modules["common"] = paths
    try:
        spec.loader.exec_module(port)
    finally:
        del sys.modules["common"]
    return port


def simulate_calendar_day(port, d, n, seed, external, weekend_override=False):
    weekend = weekend_override or d.weekday() >= 5
    day_index = d.timetuple().tm_yday - 1
    if external is None:
        result = port.simulate_day(n, seed, day_index, weekend)
    else:
        lo, hi, replacement = external
        original_sampler = port.sample_occupancy

        def supplied_occupancy(residents, is_weekend, rng):
            baseline = original_sampler(residents, is_weekend, rng)
            baseline[lo:hi] = replacement
            return baseline

        assert len(replacement) == hi - lo
        with attributes(port, {"sample_occupancy": supplied_occupancy}):
            result = port.simulate_day(n, seed, day_index, weekend)
    power = np.array([row["w"] for row in result["total"]], dtype=float)
    assert power.shape == (1440,) and np.isfinite(power).all() and (power >= 0).all()
    return power


def paired_calendar(port, row, seed, is_holiday):
    d = date.fromisoformat(row["date"])
    next_day = d + timedelta(days=1)
    n = row["n"]
    active = row["active"]

    def active_power(day, external=None, weekend=False):
        return simulate_calendar_day(port, day, n, seed, external, weekend)

    calendar_today = active_power(d)
    calendar_tomorrow = active_power(next_day)
    hybrid_today = active_power(d, (24, 144, active[:120]))
    hybrid_tomorrow = active_power(next_day, (0, 24, active[120:]))
    weekend_today = active_power(d, weekend=True) if is_holiday else calendar_today
    return {
        "crest_calendar": np.r_[calendar_today[240:], calendar_tomorrow[:240]],
        "agenthome_crest": np.r_[hybrid_today[240:], hybrid_tomorrow[:240]],
        "crest_holiday_weekend": np.r_[weekend_today[240:], calendar_tomorrow[:240]],
    }


def reference(root, holidays):
    caches = sorted((root / "tmp/evalcache").glob("lcl_x1_600_*.json"))
    required = {d for h in holidays for d in (h, shift(h, -7), shift(h, 7))}
    for path in caches:
        data = read_object(path)
        if required <= {d for dates in data.values() for d in dates}:
            break
    else:
        raise RuntimeError("the existing T1 LCL source was not found")
    index = {h: i for i, h in enumerate(holidays)}
    ids = []
    increments = []
    peaks = []
    by_event = [[] for _ in holidays]
    for meter, dates in data.items():
        for h in holidays:
            days = (h, shift(h, -7), shift(h, 7))
            if all(d in dates for d in days):
                vectors = np.asarray([dates[d] for d in days], dtype=float)
                assert vectors.shape == (3, 48) and np.isfinite(vectors).all()
                delta = contrast(vectors)
                ids.append(meter)
                increments.append(delta)
                peaks.append(peak_change(vectors))
                by_event[index[h]].append(delta)
    return (path, np.asarray(ids), np.array(increments), np.array(peaks),
            np.mean([np.mean(rows, axis=0) for rows in by_event], axis=0))


def interval(draws):
    return [float(x) for x in np.quantile(draws, (0.025, 0.975))]


def metrics(rows, peaks, ref_profile, ref_day, ref_peak):
    profile = rows.mean(axis=0)
    blocks = profile.reshape(8, 6).sum(axis=1)
    reference_blocks = ref_profile.reshape(8, 6).sum(axis=1)
    agrees = (np.sign(blocks) == np.sign(reference_blocks)).tolist()
    daytime = float(rows[:, DAYTIME].sum(axis=1).mean())
    morning = float(np.mean(peaks))
    return {
        "daytime_delta_kwh": daytime,
        "daytime_absolute_error_kwh": abs(daytime - ref_day),
        "peak_shift_hours": morning,
        "peak_absolute_error_hours": abs(morning - ref_peak),
        "matched_3h_directions": sum(agrees),
        "matched_3h_mask_04_to_04": agrees,
        "response_rmse_kwh_per_half_hour": float(np.sqrt(np.mean((profile - ref_profile) ** 2))),
        "half_hour_delta_kwh": profile.tolist(),
        "three_hour_delta_kwh": blocks.tolist(),
    }


def run(root, out, repeats, smoke):
    port = load_port(root)
    source_files = [root / "pipeline/eval/crest_full.py"]
    source_files += sorted(port.CREST.glob("*.csv"))
    source_hashes = {path.relative_to(root).as_posix(): digest(path) for path in source_files}
    expected = port.simulate_day(3, 42, 87, False)["total"]

    # Each cache wraps a pure read-only table load. No simulation math changes.
    cached_tables = {name: cache(getattr(port, name))
                     for name in ("appliances", "activity_table", "transition_matrix", "_bulbs_for")}
    result_rows = {arm: [] for arm in ARMS}
    peak_rows = {arm: [] for arm in ARMS}
    stored_profiles = {arm: {} for arm in ARMS}
    logged_inputs = {}
    with attributes(port, cached_tables):
        assert expected == port.simulate_day(3, 42, 87, False)["total"]
        for i, (house, records, input_hashes) in enumerate(job_records(root)):
            d = records[0]["date"]
            n = records[0]["n"]
            seeds = [int(x) for x in np.random.SeedSequence([SEED, i]).generate_state(repeats)]
            logged_inputs[house] = {"n": n, "holiday": d, "seeds": seeds, "days": [
                {"date": row["date"], "job_id": row["job_id"], "active_occupants_04_to_04": row["active"]}
                for row in records]}
            mean_w = {arm: np.zeros((3, 1440)) for arm in SIMULATED}
            all_deltas = {arm: [] for arm in ARMS}
            all_peaks = {arm: [] for arm in ARMS}
            original = np.array([row["original_w"] for row in records])
            original_half = np.array([to_half(w) for w in original])
            all_deltas["agenthome"].append(contrast(original_half))
            all_peaks["agenthome"].append(peak_change(original_half))

            if i == 0:
                # Supplying a model's own series back into the same day must preserve power.
                day = date.fromisoformat(d)
                day_index = day.timetuple().tm_yday - 1
                rng = np.random.default_rng(np.random.SeedSequence([seeds[0], day_index, n]))
                native = port.sample_occupancy(n, day.weekday() >= 5, rng)
                a = simulate_calendar_day(port, day, n, seeds[0], None)
                b = simulate_calendar_day(port, day, n, seeds[0], (0, 144, native))
                np.testing.assert_array_equal(a, b)

            for s in seeds:
                by_day = [paired_calendar(port, row, s, j == 0) for j, row in enumerate(records)]
                for arm in SIMULATED:
                    vectors = np.array([day[arm] for day in by_day])
                    mean_w[arm] += vectors / repeats
                    half = np.array([to_half(w) for w in vectors])
                    all_deltas[arm].append(contrast(half))
                    all_peaks[arm].append(peak_change(half))
            mean_w["agenthome"] = original
            for arm in ARMS:
                d_rows = np.array(all_deltas[arm])
                p_rows = np.array(all_peaks[arm])
                d_mean, p_mean = d_rows.mean(axis=0), float(p_rows.mean())
                np.testing.assert_allclose(d_mean, contrast([to_half(w) for w in mean_w[arm]]),
                                           atol=1e-12)
                result_rows[arm].append(d_mean)
                peak_rows[arm].append(p_mean)
                stored_profiles[arm][house] = {
                    "holiday": d,
                    "days": [
                        {"date": row["date"], "mean_minute_w_04_to_04": w.round(6).tolist()}
                        for row, w in zip(records, mean_w[arm])
                    ],
                    "replicates_daytime_delta_kwh": d_rows[:, DAYTIME].sum(axis=1).tolist(),
                    "replicates_peak_delta_hours": p_rows.tolist(),
                    "mean_half_hour_delta_kwh": d_mean.tolist(),
                }
            print(f"Processed household {i + 1}/25 ({house})", flush=True)
            if smoke:
                return

    assert len(logged_inputs) == 25
    holidays = sorted({v["holiday"] for v in logged_inputs.values()})
    lcl_path, ids, refs, raw_lcl_peak, ref_profile = reference(root, holidays)
    ref_day_arr = refs[:, DAYTIME].sum(axis=1)
    ref_day = float(ref_day_arr.mean())
    ref_peak = float(raw_lcl_peak.mean())
    paper_file = root / "runs/exp/EVENTS.json"
    prior = read_object(paper_file)["T1"]
    for actual, expected_stat in [
        (len(refs), prior["n_real_household_days"]),
        (ref_day, prior["H1a_daytime"]["real"]["mean"]),
        (ref_peak, prior["H1b_peak_shift_h"]["real"]["mean"]),
        (np.mean(result_rows["agenthome"], axis=0)[DAYTIME].sum(),
         prior["H1a_daytime"]["sim"]["mean"]),
        (np.mean(peak_rows["agenthome"]), prior["H1b_peak_shift_h"]["sim"]["mean"]),
    ]:
        np.testing.assert_allclose(actual, expected_stat, atol=1e-8)
    np.testing.assert_allclose(ref_profile, prior["profiles"]["real"], atol=5.01e-5)

    # Resample simulated households paired across models and real meters across
    # the holiday strata they occur in. Repeats are averaged within household.
    rng = np.random.default_rng(SEED)
    x = rng.integers(0, 25, (DRAWS, 25))
    meters, inv = np.unique(ids, return_inverse=True)
    lcl_count = np.bincount(inv)
    meter_boot = rng.integers(0, len(meters), (DRAWS, len(meters)))
    denom = lcl_count[meter_boot].sum(axis=1)
    lcl_day_boot = np.bincount(inv, weights=ref_day_arr)[meter_boot].sum(axis=1) / denom
    lcl_peak_boot = np.bincount(inv, weights=raw_lcl_peak)[meter_boot].sum(axis=1) / denom
    stats = {}
    boot_errors = {}
    for arm in ARMS:
        curves = np.array(result_rows[arm])
        peaks = np.array(peak_rows[arm])
        d_boot = curves[:, DAYTIME].sum(axis=1)[x].mean(axis=1)
        p_boot = peaks[x].mean(axis=1)
        summary = metrics(curves, peaks, ref_profile, ref_day, ref_peak)
        summary.update({"daytime_delta_95pct_ci_kwh": interval(d_boot),
                        "peak_shift_95pct_ci_hours": interval(p_boot)})
        stats[arm] = summary
        boot_errors[arm] = (np.abs(d_boot - lcl_day_boot), np.abs(p_boot - lcl_peak_boot))

    gains = {}
    hybrid = stats["agenthome_crest"]
    for rival in ("agenthome", "crest_calendar", "crest_holiday_weekend"):
        day_boot = boot_errors[rival][0] - boot_errors["agenthome_crest"][0]
        peak_boot = boot_errors[rival][1] - boot_errors["agenthome_crest"][1]
        gains[rival] = {
            "hybrid_reduction_in_daytime_absolute_error_kwh":
                stats[rival]["daytime_absolute_error_kwh"] - hybrid["daytime_absolute_error_kwh"],
            "daytime_error_reduction_95pct_ci_kwh": interval(day_boot),
            "hybrid_reduction_in_peak_absolute_error_hours":
                stats[rival]["peak_absolute_error_hours"] - hybrid["peak_absolute_error_hours"],
            "peak_error_reduction_95pct_ci_hours": interval(peak_boot),
        }
    for arm in ARMS:
        save(out / arm / "profiles.json", stored_profiles[arm])
    save(out / "agenthome_crest" / "occupancy_inputs.json", logged_inputs)
    save(out / "input_manifest.json", {"repo": str(root), "sha256": {
        **source_hashes, **input_hashes, paper_file.relative_to(root).as_posix(): digest(paper_file),
        lcl_path.relative_to(root).as_posix(): digest(lcl_path),
    }})
    save(out / "summary.json", {
        "implementation": "existing repository Python CREST v2.3.3-based electrical implementation",
        "seed": SEED,
        "repeats_per_household_day": repeats,
        "calendar": "04:00-04:00 local clocks and true zero-based day-of-year. For a hybrid run, local 00:00-04:00 before the start of the log is initialized with the same CREST-sampled occupancy as the matched independent run. No simulated cycle carries over midnight in this implementation.",
        "comparisons": "holiday minus mean of the same weekday plus/minus seven days. The weekend sensitivity changes only the holiday date to a weekend-type input in standalone CREST.",
        "inventory": "fixed across arms and three dates for each household and seed. It varies across seeds.",
        "reference": {
            "meter_count_with_complete_triplets": len(meters), "meter_event_triplets": len(refs),
            "daytime_delta_kwh": ref_day, "daytime_delta_95pct_ci_kwh": interval(lcl_day_boot),
            "peak_shift_hours": ref_peak, "peak_shift_95pct_ci_hours": interval(lcl_peak_boot),
            "half_hour_delta_kwh": ref_profile.tolist(), "three_hour_delta_kwh": ref_profile.reshape(8, 6).sum(axis=1).tolist(),
        },
        "no_response_sanity_check_daytime_absolute_error_kwh": abs(ref_day),
        "models": stats,
        "hybrid_gains_relative_to_other_models": gains,
        "python": sys.version,
        "numpy": np.__version__,
    })


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--repeats", type=int, default=24)
    parser.add_argument("--smoke", action="store_true")
    args = parser.parse_args()
    assert args.repeats >= 1
    run(args.source.resolve(), Path(__file__).resolve().parent, args.repeats, args.smoke)

