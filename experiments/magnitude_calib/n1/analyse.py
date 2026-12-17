"""N1 分析（见 PLAN.md）。在 GridHome/analysis 下运行：
    PYTHONPATH=".;../runs/magnitude_calib/stage0" .venv/Scripts/python.exe -B ../runs/magnitude_calib/n1/analyse.py
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import numpy as np

from common0 import BOOT, SEED, E, W_DAY, load_accounting

HERE = Path(__file__).resolve().parent
J = HERE / "output" / "T1" / "jobs"
acct = load_accounting()
OWN = acct.OWN
AT_HOME_T1 = {"t1-8", "t1-16"}          # households.json 中 EX1 的无在外成年人家庭
P = json.loads((HERE / "households.json").read_text())["share_at_home_households"]
REAL_ALL = json.loads((HERE.parent / "results" / "o1_holiday.json").read_text())
WIN = (300, 720)                          # 内核分钟（0 = 04:00）：09:00–16:00


def ok(job: Path) -> bool:
    f = job / "summary.json"
    if not f.exists():
        return False
    s = json.loads(f.read_text())
    return bool(s.get("valid") and s.get("replay"))


def home_minutes(job: Path) -> float:
    acts = [json.loads(l) for l in (job / "activity.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    people = sorted({a["personId"] for a in acts})
    away = {p: np.zeros(1440, bool) for p in people}
    for a in acts:
        if a["activity"] == "out":
            away[a["personId"]][max(0, a["start"]):min(1440, a["end"])] = True
    empty = np.logical_and.reduce([away[p] for p in people]) if people else np.zeros(1440, bool)
    return float(WIN[1] - WIN[0] - empty[WIN[0]:WIN[1]].sum())


def n1_effects():
    eff, plc, rows = acct.Effects(), acct.Effects(), []
    for hol in sorted(J.glob("*__hol")):
        _, house, date, _ = hol.name.split("__")
        cs = [J / f"Ours__{house}__{E.shift(date, k)}" for k in (-7, 7)]
        cs = [c for c in cs if ok(c)]
        if not ok(hol) or not cs:
            continue
        H = acct.device_halfhours(hol); C = [acct.device_halfhours(c) for c in cs]
        keys = sorted(set(H) | set().union(*C))
        d = {k: float(H.get(k, np.zeros(48))[W_DAY].sum() - np.mean([c.get(k, np.zeros(48))[W_DAY].sum() for c in C])) for k in keys}
        eff.add(house, d)
        pl = J / f"Ours__{house}__{date}"
        if ok(pl):
            plc.add(house, acct.diff_by_device(hol, pl, W_DAY))
        rows.append({"house": house, "date": date, "d": d,
                     "home_hol": home_minutes(hol), "home_ctrl": float(np.mean([home_minutes(c) for c in cs])),
                     "ctrl_day_kwh": float(np.mean([sum(v[W_DAY].sum() for v in c.values()) for c in C])),
                     "hol_day_kwh": float(sum(v[W_DAY].sum() for v in H.values()))})
    return eff, plc, rows


def t1_split():
    e = acct.ex1()
    emp, home = acct.Effects(), acct.Effects()
    for h, rs in e.by_house.items():
        for r in rs:
            (home if h in AT_HOME_T1 else emp).add(h, r)
    return e, emp, home


def ph(eff, own):
    return eff.per_house(own)


def boot_diff(a: np.ndarray, b: np.ndarray):
    rng = np.random.default_rng(SEED)
    d = [a[rng.integers(0, len(a), len(a))].mean() - b[rng.integers(0, len(b), len(b))].mean() for _ in range(BOOT)]
    return {"mean": float(a.mean() - b.mean()), "ci95": np.quantile(d, [.025, .975]).tolist()}


def boot_mean(a):
    rng = np.random.default_rng(SEED)
    m = [a[rng.integers(0, len(a), len(a))].mean() for _ in range(BOOT)]
    return {"n": int(len(a)), "mean": float(a.mean()), "ci95": np.quantile(m, [.025, .975]).tolist(),
            "share_lower": float((a < 0).mean())}


def main():
    n1, plc, rows = n1_effects()
    t1all, emp, home_t1 = t1_split()
    res = {"n_jobs_valid": sum(ok(j) for j in J.iterdir()), "n_jobs": len(list(J.iterdir())), "p_at_home": P}
    for lab, own in (("raw", None), ("O3", OWN)):
        a, b = ph(n1, own), ph(emp, own)
        comb = P * a.mean() + (1 - P) * b.mean()
        rng = np.random.default_rng(SEED)
        cb = [P * a[rng.integers(0, len(a), len(a))].mean() + (1 - P) * b[rng.integers(0, len(b), len(b))].mean() for _ in range(BOOT)]
        res[lab] = {"N1_at_home": boot_mean(a), "EX1_employed": boot_mean(b),
                    "EX1_at_home_t1_8_16": [float(x) for x in ph(home_t1, own)],
                    "N1_minus_employed": boot_diff(a, b),
                    "N1_placebo_hol_minus_same_day": boot_mean(ph(plc, own)),
                    "combined_population": {"mean": float(comb), "ci95": np.quantile(cb, [.025, .975]).tolist(),
                                            "real_all": REAL_ALL["all"]["mean"], "ratio": float(comb / REAL_ALL["all"]["mean"])},
                    "EX1_as_run_ratio": float(ph(t1all, own).mean() / REAL_ALL["all"]["mean"])}
    # 判断（PLAN.md）
    r = res["O3"]
    res["verdict"] = {"1_smaller_than_employed_ci_excludes_0": bool(r["N1_minus_employed"]["ci95"][1] < 0),
                      "2_point_le_0.5": bool(r["N1_at_home"]["mean"] <= 0.5),
                      "2b_negative_like_real_at_home": bool(r["N1_at_home"]["mean"] < 0)}
    # 机制
    dev = defaultdict(list)
    for x in rows:
        for k, v in x["d"].items():
            dev[k].append(v)
    res["mechanism"] = {
        "home_minutes_ctrl": float(np.mean([x["home_ctrl"] for x in rows])),
        "home_minutes_hol": float(np.mean([x["home_hol"] for x in rows])),
        "ctrl_day_kwh_09_16": float(np.mean([x["ctrl_day_kwh"] for x in rows])),
        "hol_day_kwh_09_16": float(np.mean([x["hol_day_kwh"] for x in rows])),
        "device_delta_kwh": {k: float(np.sum(v) / len(rows)) for k, v in sorted(dev.items(), key=lambda kv: np.sum(kv[1])) if abs(np.sum(v)) > 1e-6},
        "per_house": [{"house": x["house"], "date": x["date"], "delta_raw": float(sum(x["d"].values())),
                       "home_ctrl": x["home_ctrl"], "home_hol": x["home_hol"]} for x in rows],
    }
    res["real_strata"] = {k: v["effect"]["mean"] for k, v in REAL_ALL["by_A_quartile"].items()}
    (HERE / "results.json").write_text(json.dumps(res, indent=1, default=float) + "\n", encoding="utf-8")
    print(json.dumps({k: res[k] for k in ("n_jobs_valid", "n_jobs", "p_at_home", "verdict")}, indent=1))
    for lab in ("raw", "O3"):
        r = res[lab]
        print(lab, "N1", r["N1_at_home"], "| emp", r["EX1_employed"]["mean"], "| diff", r["N1_minus_employed"],
              "| placebo", r["N1_placebo_hol_minus_same_day"]["mean"], "| combined", r["combined_population"], "| as run", r["EX1_as_run_ratio"])
    m = res["mechanism"]
    print("home min", m["home_minutes_ctrl"], "->", m["home_minutes_hol"], "| kWh", m["ctrl_day_kwh_09_16"], "->", m["hol_day_kwh_09_16"])
    print("devices", {k: round(v, 3) for k, v in m["device_delta_kwh"].items()})
    print("per house", [(x["house"], round(x["delta_raw"], 2), round(x["home_ctrl"]), round(x["home_hol"])) for x in m["per_house"]])


if __name__ == "__main__":
    main()
