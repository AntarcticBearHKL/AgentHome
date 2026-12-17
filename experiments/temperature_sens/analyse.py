"""温度敏感性分析（PLAN.md）。只读运行包，只写本文件夹的 results.json。

在 GridHome/analysis 下运行：
  PYTHONPATH=. .venv/Scripts/python.exe -B ../runs/temperature_sens/analyse.py
估计量与论文 EX3 相同：户效应 = 假日 − 同日不提示，09:00–16:00，原始核算；按户 2,000 次重抽。
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import numpy as np

from eval import events_eval as E
from eval import exp_eval as X

HERE = Path(__file__).resolve().parent
DD = HERE.parent  # experiments
NEW = HERE / "output" / "T5" / "jobs"
EX1 = DD / "exp" / "T1" / "jobs"
OLD = DD / "exp" / "T5" / "jobs"
D0, D1 = 300, 720  # 09:00–16:00 in minutes after 04:00
AT_HOME = {x["houseId"] for x in json.loads((DD / "magnitude_calib" / "n1" / "households.json").read_text(encoding="utf-8"))["t1"] if x["atHome"]}
CLASSES = ("hob", "oven", "kettle", "dishwasher", "washer", "dryer", "tv")


def read_jsonl(p: Path):
    with p.open(encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def run_metrics(d: Path) -> dict:
    s = json.loads((d / "summary.json").read_text(encoding="utf-8"))
    v = json.loads((d / "validity.json").read_text(encoding="utf-8"))["metrics"]
    day = X.sim_house_day(d)  # total as in the paper; per-class read directly (helper keeps REFIT classes only)
    cls = dict.fromkeys(CLASSES, 0.0)
    for r in read_jsonl(d / "power.jsonl"):
        c = "washer" if r["deviceClass"] == "washer_dryer" else r["deviceClass"]
        if c in cls and D0 <= r["minute"] < D1:
            cls[c] += float(r["w"]) / 60000
    out_min = 0
    for r in read_jsonl(d / "activity.jsonl"):
        if r["activity"] == "out":
            out_min += max(0, min(r["end"], D1) - max(r["start"], D0))
    work_out = 0
    for r in read_jsonl(d / "events.jsonl"):
        if r.get("type") == "action" and r.get("action") == "go_out" and r.get("ok"):
            a = (r.get("payload") or {}).get("action") or {}
            if a.get("purpose") == "work":
                work_out += 1
    return {
        "valid": bool(s["valid"]), "replay": bool(s.get("replay")), "failed_calls": int(s.get("failedCalls") or 0),
        "calls": int(s.get("calls") or 0), "tokens": int(s.get("tokens") or 0),
        "day_kwh": float(day["half"][E.DAYTIME_T1].sum()),
        "rejections": int(v.get("rejections", 0)), "actions": int(v.get("actions", 0)),
        "out_min": out_min, "work_outings": work_out, **{f"kwh_{c}": x for c, x in cls.items()},
    }


def collect() -> dict:
    """{house: {(draw, arm): metrics}}; draw in t03, t07, t1, t07_ex1, t03_old, t1_old."""
    by: dict[str, dict] = defaultdict(dict)
    dates = {}
    for d in sorted(NEW.iterdir()):
        if not (d / "summary.json").exists():
            continue
        _, house, date, *rest = d.name.split("__")
        arm = "H" if rest[0] == "hol" else "P"
        by[house][(rest[-1], arm)] = run_metrics(d)
        dates[house] = date
    for house, date in dates.items():
        for arm, name in (("H", f"Ours__{house}__{date}__hol"), ("P", f"Ours__{house}__{date}")):
            if (EX1 / name / "summary.json").exists():
                by[house][("t07_ex1", arm)] = run_metrics(EX1 / name)
        for tag in ("t03", "t1"):
            for arm, name in (("H", f"Ours__{house}__{date}__hol__{tag}"), ("P", f"Ours__{house}__{date}__{tag}")):
                if (OLD / name / "summary.json").exists():
                    by[house][(f"{tag}_old", arm)] = run_metrics(OLD / name)
    return by


def effects(by: dict, draw: str, houses=None) -> dict[str, float]:
    out = {}
    for h, v in by.items():
        if houses is not None and h not in houses:
            continue
        if (draw, "H") in v and (draw, "P") in v and v[(draw, "H")]["valid"] and v[(draw, "P")]["valid"]:
            out[h] = v[(draw, "H")]["day_kwh"] - v[(draw, "P")]["day_kwh"]
    return out


def paired(a: dict, b: dict) -> dict:
    keys = sorted(set(a) & set(b))
    return E.boot_mean([a[k] - b[k] for k in keys], boot=2000)


def mechanism(by: dict, draw: str, arm: str) -> dict:
    rs = [v[(draw, arm)] for v in by.values() if (draw, arm) in v]
    if not rs:
        return {}
    away = [h for h, v in by.items() if (draw, arm) in v and h not in AT_HOME]
    m = {
        "n": len(rs), "valid": sum(r["valid"] for r in rs), "failed_calls": sum(r["failed_calls"] for r in rs),
        "rejection_rate": sum(r["rejections"] for r in rs) / max(1, sum(r["actions"] for r in rs)),
        "out_min_mean": float(np.mean([r["out_min"] for r in rs])),
        "days_with_work_outing": sum(r["work_outings"] > 0 for r in rs),
        "day_kwh_mean": float(np.mean([r["day_kwh"] for r in rs])),
        "calls_mean": float(np.mean([r["calls"] for r in rs])),
        **{f"kwh_{c}_mean": float(np.mean([r[f"kwh_{c}"] for r in rs])) for c in CLASSES},
    }
    if arm == "P":
        m["missed_commute"] = sorted(h for h in away if by[h][(draw, arm)]["work_outings"] == 0)
        m["n_away_households"] = len(away)
    return m


def main() -> None:
    by = collect()
    invalid_dir = HERE / "invalid"
    retries = sorted(p.name for p in invalid_dir.iterdir()) if invalid_dir.exists() else []
    eff = {d: effects(by, d) for d in ("t03", "t07", "t1", "t07_ex1", "t03_old", "t1_old")}
    away = {h for h in by if h not in AT_HOME}
    res = {
        "households": len(by),
        "invalid_retried": retries,
        "effect": {d: E.boot_mean(list(e.values()), boot=2000) for d, e in eff.items()},
        "effect_away_only": {d: E.boot_mean([x for h, x in e.items() if h in away], boot=2000) for d, e in eff.items()},
        "paired": {
            "t1_minus_t07": paired(eff["t1"], eff["t07"]),
            "t03_minus_t07": paired(eff["t03"], eff["t07"]),
            "t1_minus_t03": paired(eff["t1"], eff["t03"]),
            "t07_minus_t07_ex1 (redraw)": paired(eff["t07"], eff["t07_ex1"]),
        },
        "redraw_noise": {},
        "mechanism": {d: {a: mechanism(by, d, a) for a in ("H", "P")} for d in ("t03", "t07", "t1", "t07_ex1")},
        "per_household": {h: {d: round(e[h], 3) for d, e in eff.items() if h in e} for h in sorted(by, key=lambda x: int(x.split("-")[1]))},
        "at_home_households": sorted(AT_HOME),
    }
    k = sorted(set(eff["t07"]) & set(eff["t07_ex1"]))
    if len(k) > 2:
        a, b = np.array([eff["t07"][h] for h in k]), np.array([eff["t07_ex1"][h] for h in k])
        res["redraw_noise"] = {"n": len(k), "sd_of_difference": float(np.std(a - b, ddof=1)),
                               "corr_between_draws": float(np.corrcoef(a, b)[0, 1]),
                               "sd_effect_t07": float(np.std(a, ddof=1)), "sd_effect_t07_ex1": float(np.std(b, ddof=1))}
    (HERE / "results.json").write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")

    f = lambda r: f"{r['mean']:+.2f} [{r['ci'][0]:+.2f}, {r['ci'][1]:+.2f}] n={r['n']}" if r.get("n") else "—"
    print("effect (H − P, 09–16, kWh):")
    for d in ("t03", "t07", "t1", "t07_ex1", "t03_old", "t1_old"):
        print(f"  {d:9} all {f(res['effect'][d]):40} away-only {f(res['effect_away_only'][d])}")
    print("paired:")
    for name, r in res["paired"].items():
        print(f"  {name:28} {f(r)}")
    print("redraw noise:", {k2: round(v2, 2) if isinstance(v2, float) else v2 for k2, v2 in res["redraw_noise"].items()})
    print("mechanism:")
    for d, arms in res["mechanism"].items():
        for a, m in arms.items():
            if m:
                extra = f" missed_commute={m['missed_commute']}/{m['n_away_households']}" if a == "P" else ""
                print(f"  {d:8} {a} n={m['n']} valid={m['valid']} failed={m['failed_calls']} rej={m['rejection_rate']:.1%} "
                      f"out={m['out_min_mean']:.0f} work_days={m['days_with_work_outing']} kWh={m['day_kwh_mean']:.2f} "
                      f"hob={m['kwh_hob_mean']:.2f} oven={m['kwh_oven_mean']:.2f} dish={m['kwh_dishwasher_mean']:.2f} "
                      f"wash={m['kwh_washer_mean'] + m['kwh_dryer_mean']:.2f}{extra}")
    print("retries:", retries or "none")
    print("per household:")
    for h, v in res["per_household"].items():
        print(f"  {h:6} " + "  ".join(f"{d}={x:+.2f}" for d, x in v.items()))


if __name__ == "__main__":
    main()
