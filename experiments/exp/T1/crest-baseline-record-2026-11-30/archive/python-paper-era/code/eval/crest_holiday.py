"""T1 CREST holiday baseline (M2).

CREST v2.3.3 has no holiday input.  An analyst who wants a bank-holiday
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
    Holiday date simulated as a weekday, controls as weekdays.  A naive
    analyst who does not map the event gets CREST's date-to-date variation.

The output is ``T1/CREST.json`` and ``T1/CREST.md``; no model calls are made.
"""

from __future__ import annotations

import argparse
import functools
import json
import os
from collections import defaultdict
from pathlib import Path

import numpy as np

from common import ROOT
from eval import crest_full

SEED = 20241124
REPS = 100
DAYTIME = slice(10, 24)  # 09:00-16:00 on the 04:00->04:00 kernel day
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


def real_daytime_level() -> float:
    """Mean LCL control-day 09:00--16:00 level for the T1 holiday dates."""
    from eval import events_eval as E

    dates = sorted({x for h in E.HOLIDAYS_2013 for x in (h, E.shift(h, -7), E.shift(h, 7))})
    real = E.lcl_days(dates, tag="x1")
    levels: list[float] = []
    for days in real.values():
        for holiday in E.HOLIDAYS_2013:
            before, after = E.shift(holiday, -7), E.shift(holiday, 7)
            if not all(d in days for d in (holiday, before, after)):
                continue
            control = (np.array(days[before]) + np.array(days[after])) / 2.0
            levels.append(float(control[E.DAYTIME_T1].sum()))
    return float(np.mean(levels)) if levels else float("nan")


def _minute_load(day: dict) -> np.ndarray:
    minute = np.zeros(1440, dtype=float)
    for row in day["total"]:
        minute[int(row["minute"])] = float(row["w"])
    return minute


def _actual_weekend(date: str) -> bool:
    weekday = (int(np.datetime64(date, "D").view("int64")) + 4) % 7
    return weekday in (0, 6)


def _next_date(date: str) -> str:
    return str((np.datetime64(date, "D") + np.timedelta64(1, "D")).astype("datetime64[D]"))


def half_profile(date: str, weekend: bool, n: int, seed: int) -> np.ndarray:
    """One CREST day as 48 half-hour kWh values on the 04:00->04:00 day.

    CREST returns 00:00--24:00.  The rest of the project (and the LCL data)
    uses the 04:00--04:00 diary day, so the first four hours of the next
    calendar day are appended, exactly as in ``exp_eval.crest_items``.
    """
    day_index = int(np.datetime64(date, "D").astype("datetime64[D]").view("int64")) % 365
    next_date = _next_date(date)
    today = _minute_load(crest_full.simulate_day(max(1, min(6, n)), seed, day_index, weekend))
    tomorrow = _minute_load(crest_full.simulate_day(
        max(1, min(6, n)), seed, (day_index + 1) % 365, _actual_weekend(next_date)
    ))
    minute = np.r_[today[240:], tomorrow[:240]]
    return minute.reshape(48, 30).mean(axis=1) * 0.5 / 1000.0


def boot_mean(values: np.ndarray, draws: int = 10_000) -> dict:
    rng = np.random.default_rng(SEED)
    means = np.array([values[rng.integers(0, len(values), len(values))].mean() for _ in range(draws)])
    return {
        "n": int(len(values)),
        "mean": float(values.mean()),
        "ci": [float(np.quantile(means, 0.025)), float(np.quantile(means, 0.975))],
        "p_gt0": float((means <= 0).mean()),
        "p_lt0": float((means >= 0).mean()),
    }


def summarize(diffs: np.ndarray, real_profile: np.ndarray, real_daytime: float) -> dict:
    mean_profile = diffs.mean(axis=0)
    daytime = diffs[:, DAYTIME].sum(axis=1)
    daily = diffs.sum(axis=1)
    return {
        "daytime": boot_mean(daytime),
        "daily": boot_mean(daily),
        "profile": mean_profile.round(6).tolist(),
        "rmse_real": float(np.sqrt(np.mean((mean_profile - real_profile) ** 2))),
        "corr_real": float(np.corrcoef(mean_profile, real_profile)[0, 1]),
        "ratio_real": float(daytime.mean() / real_daytime) if real_daytime else None,
    }


def analyse(homes: list[dict], reps: int) -> tuple[dict, dict]:
    """Return (mode summaries, household-level effects)."""
    mode_diffs: dict[str, list[np.ndarray]] = {m: [] for m in MODES}
    levels: dict[str, list[tuple[float, float]]] = {m: [] for m in MODES}
    effects: dict[str, list[dict]] = {m: [] for m in MODES}

    for hi, home in enumerate(homes):
        holiday, controls, n = home["holiday"], home["controls"], home["n"]
        h_weekend: list[np.ndarray] = []
        h_weekday: list[np.ndarray] = []
        control_days: list[np.ndarray] = []
        for rep in range(reps):
            seed = SEED + hi * 1000 + rep
            h_weekend.append(half_profile(holiday, True, n, seed))
            h_weekday.append(half_profile(holiday, False, n, seed))
            control_days.extend(half_profile(day, False, n, seed) for day in controls)
        hw = np.mean(h_weekend, axis=0)
        hn = np.mean(h_weekday, axis=0)
        cc = np.mean(control_days, axis=0)

        diffs = {"full": hw - cc, "same_date": hw - hn, "nomap": hn - cc}
        for mode in MODES:
            mode_diffs[mode].append(diffs[mode])
            effects[mode].append({
                "house": home["house"],
                "n": n,
                "holiday": holiday,
                "daytime": float(diffs[mode][DAYTIME].sum()),
                "daily": float(diffs[mode].sum()),
            })
        levels["full"].append((float(hw[DAYTIME].sum()), float(cc[DAYTIME].sum())))
        levels["same_date"].append((float(hw[DAYTIME].sum()), float(hn[DAYTIME].sum())))
        levels["nomap"].append((float(hn[DAYTIME].sum()), float(cc[DAYTIME].sum())))

    return {"_diffs": {m: np.array(v) for m, v in mode_diffs.items()},
            "_levels": levels, "effects": effects}


def metrics_for_modes(diffs: dict[str, np.ndarray], real_profile: np.ndarray, real_daytime: float) -> dict:
    return {m: summarize(v, real_profile, real_daytime) for m, v in diffs.items()}


def write_markdown(path: Path, result: dict) -> None:
    meta = result["meta"]
    lines = [
        "# T1 CREST holiday baseline",
        "",
        f"CREST v2.3.3 port; {meta['n_houses']} T1 households; {meta['reps']} seeds per day; "
        "daytime window 09:00--16:00.",
        "",
        "| Model | Daytime change (kWh) | Ratio to real | Profile RMSE | Profile r |",
        "|---|---:|---:|---:|---:|",
        f"| Real LCL | {result['real']['daytime']:+.3f} | 1.00 | -- | -- |",
        f"| AgentHome | {result['agent']['daytime']:+.3f} | {result['agent']['ratio_real']:.2f} | "
        f"{result['agent']['rmse_real']:.3f} | {result['agent']['corr_real']:+.2f} |",
    ]
    for mode in MODES:
        row = result["modes"][mode]
        lines.append(
            f"| {LABEL[mode]} | {row['daytime']['mean']:+.3f} | {row['ratio_real']:.2f} | "
            f"{row['rmse_real']:.3f} | {row['corr_real']:+.2f} |"
        )
    lines += [
        "",
        "`full`: holiday as weekend, controls as weekdays (same design as the LCL comparison). "
        "`same_date`: holiday date as weekend versus the same date as weekday (pure mapping effect). "
        "`nomap`: holiday as weekday, controls as weekdays (no mapping; CREST's date-to-date variation).",
        "",
        "CREST has one weekday and one weekend matrix; it cannot distinguish Saturday from Sunday.",
        "",
        "| CREST level (09:00--16:00) | Holiday kWh | Control kWh |",
        "|---|---:|---:|",
    ]
    for mode in MODES:
        levels = result["levels"][mode]
        lines.append(f"| {LABEL[mode]} | {levels['holiday']:.3f} | {levels['control']:.3f} |")
    lines += [
        "",
        "The real daytime level is "
        f"{result['real']['level']:.3f} kWh; the AgentHome level is not used here because the "
        "paper reports it separately.",
        "",
    ]
    path.write_text("\n".join(lines), encoding="utf-8")


def write_figure(path: Path, result: dict) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    hours = 4 + np.arange(48) * 0.5 + 0.25
    real = np.array(result["real"]["profile"])
    agent = np.array(result["agent"]["profile"])
    crest = np.array(result["modes"]["full"]["profile"])
    fig, axes = plt.subplots(1, 2, figsize=(7.2, 2.8))
    ax = axes[0]
    ax.axvspan(9, 16, color="#EEEEEE", lw=0)
    ax.axhline(0, color="black", lw=0.5)
    ax.plot(hours, real, color="#2F6690", lw=1.6, label="Real LCL")
    ax.plot(hours, agent, color="#C8553D", lw=1.6, label="AgentHome")
    ax.plot(hours, crest, color="#7A9E7E", lw=1.6, label="CREST weekend")
    ax.set_xlim(4, 28)
    ax.set_xticks([4, 8, 12, 16, 20, 24, 28], ["04", "08", "12", "16", "20", "00", "04"])
    ax.set_ylabel("Δ kWh / half-hour")
    ax.set_xlabel("Time of day")
    ax.set_title("(a) Holiday profile", fontsize=8, loc="left")
    ax.legend(fontsize=6, frameon=False)
    ax = axes[1]
    labels = ["Real", "AgentHome", "CREST"]
    values = [result["real"]["daytime"], result["agent"]["daytime"], result["modes"]["full"]["daytime"]["mean"]]
    colors = ["#2F6690", "#C8553D", "#7A9E7E"]
    ax.bar(labels, values, color=colors, width=0.6)
    ax.axhline(0, color="black", lw=0.5)
    ax.set_ylabel("09:00–16:00 Δ kWh")
    ax.set_title("(b) Mean daytime change", fontsize=8, loc="left")
    fig.tight_layout()
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path, bbox_inches="tight")
    fig.savefig(path.with_suffix(".png"), dpi=200, bbox_inches="tight")
    plt.close(fig)


def main() -> dict:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reps", type=int, default=REPS)
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--no-fig", action="store_true")
    args = parser.parse_args()

    _cache_tables()
    exp_root = _exp_root()
    homes = load_t1(exp_root)
    events_file = exp_root / "EVENTS.json"
    if not events_file.exists():
        raise FileNotFoundError(f"{events_file} is missing; run eval.events_eval first.")
    events = json.loads(events_file.read_text(encoding="utf-8"))
    real_profile = np.array(events["T1"]["profiles"]["real"], dtype=float)
    agent_profile = np.array(events["T1"]["profiles"]["sim"], dtype=float)
    real_daytime = float(real_profile[DAYTIME].sum())
    agent_daytime = float(agent_profile[DAYTIME].sum())
    real_level = real_daytime_level()

    raw = analyse(homes, args.reps)
    modes = metrics_for_modes(raw["_diffs"], real_profile, real_daytime)
    levels = {
        mode: {
            "holiday": float(np.mean([a for a, _ in raw["_levels"][mode]])),
            "control": float(np.mean([b for _, b in raw["_levels"][mode]])),
        }
        for mode in MODES
    }
    result = {
        "meta": {
            "n_houses": len(homes),
            "reps": args.reps,
            "seed": SEED,
            "window": "09:00-16:00",
            "model": "CREST v2.3.3 Python port",
            "note": "no LLM calls; CREST weekday/weekend matrices only",
        },
        "real": {
            "daytime": real_daytime,
            "profile": real_profile.round(6).tolist(),
            "level": real_level,
        },
        "agent": {
            "daytime": agent_daytime,
            "profile": agent_profile.round(6).tolist(),
            "ratio_real": agent_daytime / real_daytime,
            "rmse_real": float(np.sqrt(np.mean((agent_profile - real_profile) ** 2))),
            "corr_real": float(np.corrcoef(agent_profile, real_profile)[0, 1]),
        },
        "modes": modes,
        "levels": levels,
        "effects": raw["effects"],
    }
    out = args.out or exp_root / "T1"
    out.mkdir(parents=True, exist_ok=True)
    (out / "CREST.json").write_text(json.dumps(result, indent=1, default=float), encoding="utf-8")
    write_markdown(out / "CREST.md", result)
    if not args.no_fig:
        write_figure(out / "fig_crest_baseline.pdf", result)
    print(json.dumps({
        "n_houses": len(homes),
        "reps": args.reps,
        "real": round(real_daytime, 3),
        "agent": round(agent_daytime, 3),
        "crest": {m: round(modes[m]["daytime"]["mean"], 3) for m in MODES},
    }, indent=1))
    return result


if __name__ == "__main__":
    main()
