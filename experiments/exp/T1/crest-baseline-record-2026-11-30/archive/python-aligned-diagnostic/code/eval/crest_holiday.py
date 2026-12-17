"""T1 CREST holiday baseline (M2).

CREST v2.3.3 has no holiday input.  An analyst who wants a public-holiday
forecast must first map the holiday onto an existing day type.  This script
runs the CREST port in the repository on the same 25 T1 household-days and
reports three mappings:

``full``
    Holiday simulated as a weekend day, controls as normal weekdays.  This is
    the same holiday/control design used for the LCL comparison.
``same_date``
    Holiday date simulated as a weekend day against the same date simulated
    as a weekday.  This isolates the day-type mapping from calendar noise.
``nomap``
    Holiday date simulated as a weekday, controls as weekdays.  This measures the date-to-date variation under the same day-type input.

The output is ``T1/CREST.json`` and ``T1/CREST.md``; no model calls are made.
"""

from __future__ import annotations

import argparse
import functools
import json
import os
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from common import ROOT
from eval import crest_full

SEED = 20241124
REPS = 100
START_HOUR = 4
PROFILE_SLOTS = (24 - START_HOUR) * 2
DAYTIME = slice((9 - START_HOUR) * 2, (16 - START_HOUR) * 2)
BOOT_DRAWS = 10_000
MODES = ("full", "same_date", "nomap")
LABEL = {
    "full": "CREST weekend mapping (H vs C±)",
    "same_date": "CREST same-date mapping (weekend vs weekday)",
    "nomap": "CREST no mapping (holiday as weekday)",
}


def _exp_root() -> Path:
    env = os.environ.get("GRIDHOME_EXP_DIR")
    return Path(env) if env else ROOT / "" / "runs" / "exp"


def _cache_tables() -> None:
    """CREST reads its parameter CSVs on every call; cache them for the sweep."""
    crest_full._read_csv = functools.lru_cache(maxsize=None)(crest_full._read_csv)
    crest_full.appliances = functools.lru_cache(maxsize=1)(crest_full.appliances)  # type: ignore[method-assign]
    crest_full.activity_table = functools.lru_cache(maxsize=1)(crest_full.activity_table)  # type: ignore[method-assign]
    crest_full.transition_matrix = functools.lru_cache(maxsize=None)(crest_full.transition_matrix)  # type: ignore[method-assign]


def load_t1(exp_root: Path | None = None) -> list[dict]:
    """The 25 T1 households with their holiday date, controls and occupancy."""
    root = (exp_root or _exp_root()) / "T1"
    jobs_file = root / "jobs.list.json"
    if not jobs_file.exists():
        raise FileNotFoundError(f"{jobs_file} is missing; run T1 first.")
    jobs = json.loads(jobs_file.read_text(encoding="utf-8"))
    by_house: dict[str, list[dict]] = defaultdict(list)
    for job in jobs:
        by_house[job["houseId"]].append(job)

    sizes: dict[str, int] = {}
    for job_dir in (root / "jobs").iterdir():
        summary_file = job_dir / "summary.json"
        if not summary_file.exists():
            continue
        summary = json.loads(summary_file.read_text(encoding="utf-8"))
        if summary.get("valid"):
            sizes[summary["houseId"]] = len(summary.get("people", []))

    homes: list[dict] = []
    for house in sorted(by_house):
        if house not in sizes:
            continue
        jobs_for_house = by_house[house]
        holidays = [j["date"] for j in jobs_for_house if j.get("event") == "holiday"]
        if not holidays:
            continue
        holiday = holidays[0]
        controls = sorted({j["date"] for j in jobs_for_house if j["date"] != holiday})
        if len(controls) != 2:
            raise ValueError(f"{house}: expected two control days, found {controls}")
        homes.append({"house": house, "n": sizes[house], "holiday": holiday, "controls": controls})
    return homes


def real_daytime_reference(archive: Path | None, benchmark: dict) -> dict:
    """Recreate the published LCL pairs; resample complete meter households."""
    from eval import events_eval as E

    dates = sorted({x for h in E.HOLIDAYS_2013 for x in (h, E.shift(h, -7), E.shift(h, 7))})
    if archive is None:
        real = E.lcl_days(dates, tag="x1")
    else:
        real = json.loads(archive.read_text(encoding="utf-8"))
    totals = {}
    date_differences = defaultdict(list)
    for house, days in real.items():
        pairs = []
        for holiday in E.HOLIDAYS_2013:
            before, after = E.shift(holiday, -7), E.shift(holiday, 7)
            if not all(d in days for d in (holiday, before, after)):
                continue
            h, b, a = (np.asarray(days[d], dtype=float) for d in (holiday, before, after))
            control = (b + a) / 2
            pairs.append((h[DAYTIME].sum(), control[DAYTIME].sum()))
            date_differences[holiday].append((h - control)[:PROFILE_SLOTS])
        if pairs:
            totals[house] = (len(pairs), np.sum(pairs, axis=0))
    n_pairs = sum(count for count, _ in totals.values())
    if n_pairs != benchmark["n_real_household_days"]:
        raise ValueError("LCL archive does not match the saved T1 comparison count.")
    count = np.array([n for n, _ in totals.values()])
    levels = np.asarray([v for _, v in totals.values()])
    holiday, control = levels.sum(axis=0) / n_pairs
    if not np.isclose(holiday - control, benchmark["H1a_daytime"]["real"]["mean"], atol=1e-8, rtol=0):
        raise ValueError("LCL archive does not match the saved T1 mean.")
    profile = np.mean([np.mean(v, axis=0) for v in date_differences.values()], axis=0)
    if not np.allclose(profile, np.array(benchmark["profiles"]["real"])[:PROFILE_SLOTS], atol=5.1e-5, rtol=0):
        raise ValueError("LCL archive does not match the saved T1 profile.")
    rng = np.random.default_rng(SEED)
    delta_sums = levels[:, 0] - levels[:, 1]
    indices = rng.integers(0, len(totals), (BOOT_DRAWS, len(totals)))
    means = delta_sums[indices].sum(axis=1) / count[indices].sum(axis=1)
    return {
        "daytime": float(holiday - control),
        "ci": np.quantile(means, [0.025, 0.975]).tolist(),
        "n_houses": len(totals),
        "n_pairs": n_pairs,
        "profile": profile.tolist(),
        "level": float(control),
        "holiday_level": float(holiday),
        "by_date": {d: float(np.mean(v, axis=0)[DAYTIME].sum()) for d, v in date_differences.items()},
    }


def half_profile(date: str, weekend: bool, n: int, seed: int) -> np.ndarray:
    """Return 40 half-hour kWh values at local 04:00 through 24:00."""
    day_index = int(np.datetime64(date, "D").astype("datetime64[D]").view("int64")) % 365
    day = crest_full.simulate_day(max(1, min(6, n)), seed, day_index, weekend)
    minute = np.zeros(1440, dtype=float)
    for row in day["total"]:
        minute[int(row["minute"])] = float(row["w"])
    return minute[START_HOUR * 60:].reshape(PROFILE_SLOTS, 30).sum(axis=1) / 60000


def boot_mean(values: np.ndarray, draws: int = BOOT_DRAWS) -> dict:
    rng = np.random.default_rng(SEED)
    indices = rng.integers(0, len(values), (draws, len(values)))
    means = values[indices].mean(axis=1)
    return {
        "n": int(len(values)),
        "mean": float(values.mean()),
        "ci": np.quantile(means, [0.025, 0.975]).tolist(),
        "p_gt0": float((means <= 0).mean()),
        "p_lt0": float((means >= 0).mean()),
    }


def profile_metrics(profile: np.ndarray, real_profile: np.ndarray) -> dict:
    return {
        "rmse_real": float(np.sqrt(np.mean((profile - real_profile) ** 2))),
        "corr_real": float(np.corrcoef(profile, real_profile)[0, 1])
        if np.std(profile) and np.std(real_profile) else None,
    }


def analyse_home(task: tuple[int, dict, int]) -> tuple[dict, dict, dict]:
    hi, home, reps = task
    holiday, controls, n = home["holiday"], home["controls"], home["n"]
    h_weekend, h_weekday, control_days = [], [], []
    for rep in range(reps):
        seed = SEED + hi * 1000 + rep
        h_weekend.append(half_profile(holiday, True, n, seed))
        h_weekday.append(half_profile(holiday, False, n, seed))
        before, after = (half_profile(day, False, n, seed) for day in controls)
        control_days.append((before + after) / 2)
    hw, hn, cc = map(np.asarray, (h_weekend, h_weekday, control_days))
    operands = {"full": (hw, cc), "same_date": (hw, hn), "nomap": (hn, cc)}
    profiles, levels, effects = {}, {}, {}
    for mode, (target, baseline) in operands.items():
        diff = target - baseline
        profiles[mode] = diff.mean(axis=0)
        levels[mode] = (
            float(target[:, DAYTIME].sum(axis=1).mean()),
            float(baseline[:, DAYTIME].sum(axis=1).mean()),
        )
        stats = boot_mean(diff[:, DAYTIME].sum(axis=1), draws=2000)
        effects[mode] = {
            "house": home["house"],
            "n": n,
            "holiday": holiday,
            "daytime": stats["mean"],
            "daytime_mc_ci": stats["ci"],
            "shared_window_kwh": float(profiles[mode].sum()),
        }
    return profiles, levels, effects


def analyse(homes: list[dict], reps: int, workers: int) -> tuple[dict, dict, dict]:
    tasks = [(hi, home, reps) for hi, home in enumerate(homes)]
    if workers == 1:
        _cache_tables()
        results = list(map(analyse_home, tasks))
    else:
        with ProcessPoolExecutor(max_workers=workers, initializer=_cache_tables) as pool:
            results = list(pool.map(analyse_home, tasks))
    return (
        {m: np.array([r[0][m] for r in results]) for m in MODES},
        {m: np.array([r[1][m] for r in results]).mean(axis=0).tolist() for m in MODES},
        {m: [r[2][m] for r in results] for m in MODES},
    )


def summarize(diffs: np.ndarray, real_profile: np.ndarray, real_daytime: float) -> dict:
    profile = diffs.mean(axis=0)
    daytime = boot_mean(diffs[:, DAYTIME].sum(axis=1))
    return {
        "daytime": daytime,
        "shared_window_kwh": boot_mean(diffs.sum(axis=1)),
        "profile": profile.tolist(),
        "abs_error_daytime": abs(daytime["mean"] - real_daytime),
        **profile_metrics(profile, real_profile),
    }


def comparison_rows(result: dict) -> list[tuple]:
    r, a = result["real"], result["agent"]
    rows = [
        ("LCL", r["daytime"], r["ci"], None, None, None),
        ("AgentHome", a["daytime"], a["ci"], a["abs_error_daytime"], a["rmse_real"], a["corr_real"]),
    ]
    for mode in MODES:
        x = result["modes"][mode]
        full = mode == "full"
        rows.append((LABEL[mode], x["daytime"]["mean"], x["daytime"]["ci"],
                     x["abs_error_daytime"] if full else None,
                     x["rmse_real"] if full else None, x["corr_real"] if full else None))
    return rows


def write_markdown(path: Path, result: dict) -> None:
    meta = result["meta"]
    real = result["real"]
    lines = [
        "# Public holiday CREST benchmark (T1)",
        "",
        f"CREST v2.3.3-parameter Python implementation. {meta['n_houses']} T1 households, "
        f"{meta['reps']} seeds per date, {real['n_houses']} LCL households and {real['n_pairs']} matched comparisons.",
        "Daytime is 09:00–16:00 local time. Profile metrics use the shared 04:00–24:00 window.",
        "",
        "| Contrast | Daytime change (kWh) | 95% CI | Absolute error (kWh) | Profile RMSE (kWh/half-hour) | Profile r |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for name, value, ci, error, rmse, corr in comparison_rows(result):
        metrics = [f"{x:.3f}" if x is not None else "—" for x in (error, rmse, corr)]
        lines.append(f"| {name} | {value:+.3f} | [{ci[0]:+.3f}, {ci[1]:+.3f}] | " + " | ".join(metrics) + " |")
    lines += [
        "",
        "The LCL interval resamples meter households with all their dates. AgentHome uses the saved T1 household bootstrap. "
        "CREST averages the seed repetitions within each household before resampling households. "
        "The JSON also records within-household Monte Carlo intervals across paired seeds.",
        "",
        "Only the weekend mapping uses the same contrast as LCL. The same-date and unmapped contrasts are diagnostic.",
        "Within this implementation, weekend represents both Saturday and Sunday. The simulator fixes appliance cycle counts "
        "by a calendar index and uses fixed lighting hours. Its dates can therefore produce differences without event input.",
        "",
        "| Model or contrast | Holiday-date daytime kWh | Comparator daytime kWh |",
        "|---|---:|---:|",
        f"| LCL | {real['holiday_level']:.3f} | {real['level']:.3f} |",
    ]
    for mode in MODES:
        h, c = result["levels"][mode]
        lines.append(f"| {LABEL[mode]} | {h:.3f} | {c:.3f} |")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def write_figure(path: Path, result: dict) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    edges = START_HOUR + np.arange(PROFILE_SLOTS + 1) / 2
    colors = ["#22597E", "#B64F39", "#317361", "#65767B", "#65767B"]
    fig, (profile_ax, contrast_ax) = plt.subplots(
        1, 2, figsize=(8.0, 3.35), gridspec_kw={"width_ratios": [1.19, 1]}, layout="constrained",
    )
    profile_ax.axvspan(9, 16, color="#EEEEEE", lw=0)
    profile_ax.axhline(0, color="#555555", lw=0.6)
    main_profiles = [
        ("LCL", result["real"]["profile"]),
        ("AgentHome", result["agent"]["profile"]),
        ("CREST weekend mapping", result["modes"]["full"]["profile"]),
    ]
    for (label, profile), color, style in zip(main_profiles, colors, ("-", "-", "--")):
        profile_ax.stairs(profile, edges, baseline=None, color=color, linestyle=style, linewidth=1.45, label=label)
    profile_ax.set(xlim=(4, 24), xticks=[4, 8, 12, 16, 20, 24], xlabel="Local time",
                   ylabel="Change (kWh per half-hour)", title="(a) Holiday load response")
    profile_ax.set_xticklabels(["04:00", "08:00", "12:00", "16:00", "20:00", "24:00"], fontsize=8)
    profile_ax.legend(fontsize=7, frameon=False, loc="upper left")
    contrast_ax.axvline(0, color="#555555", lw=0.6)
    labels = ["LCL", "AgentHome", "CREST weekend mapping", "CREST same-date switch", "CREST no mapping"]
    for i, ((_, mean, ci, _, _, _), color) in enumerate(zip(comparison_rows(result), colors)):
        contrast_ax.errorbar(mean, i, xerr=[[mean - ci[0]], [ci[1] - mean]], marker="o", markersize=4,
                             linestyle="none", color=color, capsize=3, linewidth=1.2, zorder=3)
    contrast_ax.set(yticks=np.arange(len(labels)), yticklabels=labels,
                    xlabel="Daytime change (kWh per household)", title="(b) 09:00–16:00 contrasts")
    contrast_ax.tick_params(axis="y", labelsize=7)
    contrast_ax.invert_yaxis()
    for ax in (profile_ax, contrast_ax):
        ax.spines[["right", "top"]].set_visible(False)
        ax.title.set_fontsize(10)
    fig.savefig(path)
    fig.savefig(path.with_suffix(".png"), dpi=220)
    plt.close(fig)


def main() -> dict:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reps", type=int, default=REPS)
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--lcl-cache", type=Path,
                        help="Existing LCL date-profile cache; verified against the saved T1 benchmark")
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--no-fig", action="store_true")
    args = parser.parse_args()
    if args.reps < 1 or args.workers < 1:
        parser.error("reps and workers must be positive")

    exp_root = _exp_root()
    homes = load_t1(exp_root)
    events = json.loads((exp_root / "EVENTS.json").read_text(encoding="utf-8"))["T1"]
    if len(homes) != events["n_sim_households"]:
        raise ValueError("CREST homes do not match the saved T1 household count.")
    real = real_daytime_reference(args.lcl_cache, events)
    real_profile = np.asarray(real["profile"])
    agent_profile = np.asarray(events["profiles"]["sim"][:PROFILE_SLOTS], dtype=float)
    agent_daytime = events["H1a_daytime"]["sim"]
    print(f"Aligned and verified LCL reference. Running {len(homes)} homes × {4 * args.reps} CREST days.", flush=True)
    diffs, levels, effects = analyse(homes, args.reps, args.workers)
    modes = {m: summarize(v, real_profile, real["daytime"]) for m, v in diffs.items()}
    result = {
        "meta": {
            "n_houses": len(homes), "reps": args.reps, "seed": SEED,
            "window": "09:00-16:00", "profile_window": "04:00-24:00 local", "profile_slots": PROFILE_SLOTS,
            "model": "Python implementation using CREST v2.3.3 parameters",
            "note": "No LLM calls. Non-holiday CREST model inputs and power algorithms are unchanged.",
        },
        "real": real,
        "agent": {
            "daytime": agent_daytime["mean"], "ci": agent_daytime["ci"], "profile": agent_profile.tolist(),
            "abs_error_daytime": abs(agent_daytime["mean"] - real["daytime"]),
            **profile_metrics(agent_profile, real_profile),
        },
        "modes": modes,
        "levels": levels,
        "effects": effects,
    }
    out = args.out or exp_root / "T1"
    out.mkdir(parents=True, exist_ok=True)
    (out / "CREST.json").write_text(json.dumps(result, indent=1, allow_nan=False) + "\n", encoding="utf-8")
    write_markdown(out / "CREST.md", result)
    if not args.no_fig:
        write_figure(out / "fig_crest_baseline.pdf", result)
    print((out / "CREST.md").read_text(encoding="utf-8"), flush=True)
    return result


if __name__ == "__main__":
    main()
