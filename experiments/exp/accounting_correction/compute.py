"""实验 A：核算层校正（离线）。见 PLAN.md。

只读 experiments/exp 与 data/processed；只写本文件夹。
在 GridHome/analysis 下运行：
    PYTHONPATH=. .venv/Scripts/python.exe -B ../runs/exp/accounting_correction/compute.py
"""
from __future__ import annotations

import importlib.util
import json
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

from eval import refdata as R
from eval import events_eval as E

HERE = Path(__file__).resolve().parent
EXP = HERE.parent   # runs/exp/accounting_correction -> runs/exp
CACHE = HERE / "cache"
SEED, R_BOOT = 20241124, 2000
OWN = {"hob": 0.40, "oven": 0.70, "kettle": 0.97, "washer": 0.97, "dryer": 0.58, "dishwasher": 0.41}
SENS = {"hob=0.30": {"hob": 0.30}, "hob=0.55": {"hob": 0.55}, "dryer=0.62": {"dryer": 0.62}}
EVENTS = pd.read_csv(R.PROCESSED / "lcl_price_events.csv")
ISEV = set(EVENTS.date)
W_EVE = slice(26, 32)   # 17:00-20:00（半小时槽，0 = 04:00）
W_DAY = slice(10, 24)   # 09:00-16:00


# ------------------------------------------------------------ 读取（带缓存，缓存只写在本文件夹）
def device_halfhours(job: Path) -> dict[str, np.ndarray]:
    f = CACHE / f"{job.parent.parent.name}__{job.parent.name}__{job.name}.json"
    if f.exists():
        return {k: np.array(v) for k, v in json.loads(f.read_text()).items()}
    out: dict[str, np.ndarray] = {}
    with (job / "power.jsonl").open(encoding="utf-8") as fh:
        for line in fh:
            r = json.loads(line)
            dev = str(r.get("deviceId", "")).split(":")[0]
            arr = out.setdefault(dev, np.zeros(48))
            arr[int(r["minute"]) // 30] += float(r["w"]) / 60000
    CACHE.mkdir(exist_ok=True)
    f.write_text(json.dumps({k: v.tolist() for k, v in out.items()}))
    return out


def household(job: Path) -> str:
    return job.name.split("__")[1]


# ------------------------------------------------------------ 校正后的户效应
def diff_by_device(a: Path, b: Path, win) -> dict[str, float]:
    A, B = device_halfhours(a), device_halfhours(b)
    return {k: float(A.get(k, np.zeros(48))[win].sum() - B.get(k, np.zeros(48))[win].sum()) for k in sorted(set(A) | set(B))}


def weight(dev: str, own: dict[str, float]) -> float:
    return own.get(dev, 1.0)


def expected(d: dict[str, float], own) -> float:
    return sum(v * weight(k, own) for k, v in d.items())


class Effects:
    """每户一个（或多个取平均）设备层面差值字典；提供原始值、期望校正值与 bootstrap 区间。"""

    def __init__(self):
        self.by_house: dict[str, list[dict[str, float]]] = defaultdict(list)

    def add(self, house, d):
        self.by_house[house].append(d)

    def per_house(self, own=None):
        out = []
        for h in sorted(self.by_house):
            rows = self.by_house[h]
            out.append(np.mean([sum(r.values()) if own is None else expected(r, own) for r in rows]))
        return np.array(out)

    def summary(self, own=OWN):
        raw, adj = self.per_house(), self.per_house(own)
        rng = np.random.default_rng(SEED)
        houses = sorted(self.by_house)
        devs = sorted({k for rows in self.by_house.values() for r in rows for k in r})
        boot = []
        for _ in range(R_BOOT):
            idx = rng.integers(0, len(houses), len(houses))
            vals = []
            for i in idx:
                draw = {k: float(rng.random() < own[k]) for k in own}
                vals.append(np.mean([expected(r, draw) for r in self.by_house[houses[i]]]))
            boot.append(np.mean(vals))
        return {"n": len(houses), "raw": float(raw.mean()), "corrected": float(adj.mean()),
                "corrected_ci95": np.quantile(boot, [0.025, 0.975]).tolist(),
                "share_lower_raw": float((raw < 0).mean()), "devices": devs}


def contrast(x: Effects, y: Effects) -> Effects:
    """户内对比 x − y：把 y 的设备差值取负后并入同一户。"""
    out = Effects()
    for h in sorted(set(x.by_house) & set(y.by_house)):
        mx = defaultdict(float); my = defaultdict(float)
        for r in x.by_house[h]:
            for k, v in r.items(): mx[k] += v / len(x.by_house[h])
        for r in y.by_house[h]:
            for k, v in r.items(): my[k] += v / len(y.by_house[h])
        out.add(h, {k: mx[k] - my[k] for k in sorted(set(mx) | set(my))})
    return out


# ------------------------------------------------------------ 各实验
def ex1() -> Effects:
    J = EXP / "T1" / "jobs"; e = Effects()
    for hol in sorted(J.glob("*__hol")):
        _, house, date, _ = hol.name.split("__")
        cs = [J / f"Ours__{house}__{E.shift(date, k)}" for k in (-7, 7)]
        cs = [c for c in cs if (c / "summary.json").exists()]
        if not cs:
            continue
        H = device_halfhours(hol); C = [device_halfhours(c) for c in cs]
        keys = sorted(set(H) | set().union(*C))
        e.add(house, {k: float(H.get(k, np.zeros(48))[W_DAY].sum() - np.mean([c.get(k, np.zeros(48))[W_DAY].sum() for c in C])) for k in keys})
    return e


def ex5():
    T7, DO = EXP / "T7" / "jobs", EXP / "T7" / "display_only" / "jobs"
    houses = sorted({p.name.split("__")[1] for p in T7.iterdir() if p.name.startswith("M1__")}, key=lambda h: int(h.split("-")[1]))
    m1, m2 = Effects(), Effects(); levels = defaultdict(list)
    for h in houses:
        ds = sorted(p.name.split("__")[2] for p in T7.iterdir() if p.name.startswith(f"M1__{h}__"))
        ev = next(d for d in ds if d in ISEV); nd = next(d for d in ds if d not in ISEV)
        m1.add(h, diff_by_device(T7 / f"M1__{h}__{ev}", T7 / f"M1__{h}__{nd}", W_EVE))
        m2.add(h, diff_by_device(DO / f"M2__{h}__{ev}", DO / f"M2__{h}__{nd}", W_EVE))
        for tag, job in (("M1 normal", T7 / f"M1__{h}__{nd}"), ("M2 normal", DO / f"M2__{h}__{nd}"), ("no display event", T7 / f"Ours__{h}__{ev}")):
            levels[tag].append({k: float(v[W_EVE].sum()) for k, v in device_halfhours(job).items()})
    return m1, m2, levels


def ex6():
    spec = importlib.util.spec_from_file_location("ex6_analyse", EXP / "T10" / "run" / "analyse.py")
    a6 = importlib.util.module_from_spec(spec); spec.loader.exec_module(a6)
    J = EXP / "T10" / "jobs"
    arms = {c: Effects() for c in ("I1", "I2", "I3")}
    pairs = [p for p in a6.tariff_pairs() if p["full_window"]]
    for p in pairs:
        win = slice(p["start_slot"], p["end_slot"])
        for c in arms:
            a, b = J / f"{c}__{p['houseId']}__{p['event']}", J / f"{c}__{p['houseId']}__{p['normal']}"
            if (a / "summary.json").exists() and (b / "summary.json").exists():
                arms[c].add(p["houseId"], diff_by_device(a, b, win))
    return arms, pairs, a6


def ex7():
    J = EXP / "T14" / "jobs"
    hs = sorted({p.name.split("__")[1] for p in J.iterdir()}, key=lambda h: int(h.split("-")[1]))
    arms = {c: Effects() for c in ("P1A", "P1P", "P1R")}; levels = defaultdict(list)
    for h in hs:
        ctrl = next(J.glob(f"P1C__{h}__*"))
        for c in arms:
            arms[c].add(h, diff_by_device(next(J.glob(f"{c}__{h}__*")), ctrl, W_EVE))
        for c in ("P1C", "P1A", "P1P", "P1R"):
            levels[c].append({k: float(v[W_EVE].sum()) for k, v in device_halfhours(next(J.glob(f"{c}__{h}__*"))).items()})
    return arms, levels


# ------------------------------------------------------------ 真实数据：常开负荷、水平、双重差分
def lcl_frames(group: str, n: int):
    sp = pd.read_csv(R.PROCESSED / "splits" / "lcl_split.csv"); ids = set(sp[sp.split == "test"].id)
    hh = pd.read_parquet(R.PROCESSED / "lcl_households.parquet"); hh = hh[hh.lclid.isin(ids) & (hh.group == group)]
    rng = np.random.default_rng(SEED)
    for lclid in rng.permutation(hh.lclid.to_numpy())[:n]:
        f = R._lcl_house_frame(lclid)
        if f is not None:
            yield lclid, f


def ex5_real(group: str, dates: list[str]):
    """与 t6t7_eval._t7_real 相同的估计，组别可换；同时返回普通日窗口水平与常开负荷。"""
    eff, lvl, base_kw = [], [], []
    for _, f in lcl_frames(group, 150):
        k13 = pd.to_numeric(f[f.DateTime.dt.year == 2013].kwh, errors="coerce").dropna()
        if len(k13):
            base_kw.append(float(np.percentile(k13, 10)) * 2)
        per, bl = [], []
        for hd in dates:
            w = R.lcl_window(f, hd)
            if w is None:
                continue
            base = []
            for k in range(1, 6):
                for sg in (-1, 1):
                    nd = E.shift(hd, 7 * k * sg)
                    if nd in ISEV or not nd.startswith("2013"):
                        continue
                    bw = R.lcl_window(f, nd)
                    if bw is not None:
                        base.append(bw)
                if len(base) >= 2:
                    break
            if base:
                b = np.mean(base, axis=0)
                per.append(w[W_EVE].sum() - b[W_EVE].sum()); bl.append(b[W_EVE].sum())
        if per:
            eff.append(np.mean(per)); lvl.append(np.mean(bl))
    return np.array(eff), np.array(lvl), np.array(base_kw)


def ex6_real(group: str, pairs, a6):
    """与 EX6 analyse.py 相同的抽样与估计（80 户、按户平均），组别可换。"""
    import pyarrow.parquet as pq
    split = {r["id"] for r in a6.csv_rows(a6.DATA / "splits" / "lcl_split.csv") if r["split"] == "test"}
    people = pq.ParquetFile(a6.DATA / "lcl_households.parquet").read(columns=["lclid", "group"]).to_pylist()
    ids = [r["lclid"] for r in people if r["lclid"] in split and r["group"] == group]
    # 与 analyse.read_real_days 相同的步骤，只是组别可换
    sample = np.random.default_rng(a6.SEED).permutation(ids)[:80]
    wanted = {p[s] for p in pairs for s in ("event", "normal")}
    from datetime import datetime, timedelta
    days = defaultdict(dict)
    for house in sample:
        values = {}
        for file in sorted((a6.HALFHOURLY / f"LCLid={house}").glob("*.parquet")):
            t = pq.ParquetFile(file).read(columns=["DateTime", "kwh"])
            for time, kwh in zip(t["DateTime"].to_pylist(), t["kwh"].to_pylist()):
                values.setdefault(time, kwh)
        for date in wanted:
            origin = datetime.fromisoformat(date) + timedelta(hours=4)
            s = np.array([values.get(origin + i * a6.HALF, np.nan) for i in range(1, 49)], float)
            obs = np.flatnonzero(np.isfinite(s))
            if len(obs) >= 46:
                days[house][date] = np.interp(np.arange(48), obs, s[obs])
    field = defaultdict(list)
    for p in pairs:
        win = slice(p["start_slot"], p["end_slot"])
        for h, d in days.items():
            if p["event"] in d and p["normal"] in d:
                field[h].append(float((d[p["event"]][win] - d[p["normal"]][win]).sum()))
    return a6.mean_ci(field)


def boot(v):
    v = np.asarray(v); rng = np.random.default_rng(SEED)
    m = v[rng.integers(0, len(v), (R_BOOT, len(v)))].mean(axis=1)
    return {"n": int(len(v)), "mean": float(v.mean()), "ci95": np.quantile(m, [0.025, 0.975]).tolist()}


def main():
    res = {"ownership": OWN, "sensitivity": SENS}
    e1 = ex1()
    m1, m2, lv5 = ex5()
    a6arms, pairs, a6 = ex6()
    a7arms, lv7 = ex7()
    eff = {
        "EX1 holiday daytime": e1,
        "EX5 display + money (M1)": m1, "EX5 display only (M2)": m2, "EX5 M2 - M1": contrast(m2, m1),
        "EX6 standard (I1)": a6arms["I1"], "EX6 placebo (I2)": a6arms["I2"], "EX6 stronger (I3)": a6arms["I3"],
        "EX6 I3 - I2": contrast(a6arms["I3"], a6arms["I2"]), "EX6 I3 - I1": contrast(a6arms["I3"], a6arms["I1"]),
        "EX6 I1 - I2": contrast(a6arms["I1"], a6arms["I2"]),
        "EX7 appeal - control": a7arms["P1A"], "EX7 price - control": a7arms["P1P"], "EX7 reward - control": a7arms["P1R"],
        "EX7 price - appeal": contrast(a7arms["P1P"], a7arms["P1A"]), "EX7 reward - appeal": contrast(a7arms["P1R"], a7arms["P1A"]),
        "EX7 price - reward": contrast(a7arms["P1P"], a7arms["P1R"]),
    }
    res["effects"] = {k: v.summary() for k, v in eff.items()}
    res["sensitivity_effects"] = {s: {k: float(v.per_house({**OWN, **o}).mean()) for k, v in eff.items()} for s, o in SENS.items()}

    # 真实值
    ex5_dates = sorted({d for d in (p.name.split("__")[2] for p in (EXP / "T7" / "jobs").iterdir()) if d in ISEV})
    tou_eff, tou_lvl, tou_kw = ex5_real("ToU", ex5_dates)
    std_eff, std_lvl, _ = ex5_real("Std", ex5_dates)
    res["real"] = {
        "EX1 holiday daytime": {"mean": 0.21, "ci95": [0.03, 0.36], "source": "paper (events_eval.t1)"},
        "EX5 ToU": boot(tou_eff), "EX5 Std": boot(std_eff),
        "EX5 ToU - Std (DiD, secondary)": {"mean": float(tou_eff.mean() - std_eff.mean())},
        "EX5 ToU window level (ordinary days)": boot(tou_lvl), "EX5 Std window level": boot(std_lvl),
        "EX6 ToU": ex6_real("ToU", pairs, a6), "EX6 Std": ex6_real("Std", pairs, a6),
        "LCL ToU always-on kW (10th pct)": {"mean": float(tou_kw.mean()), "median": float(np.median(tou_kw)),
                                             "p25": float(np.percentile(tou_kw, 25)), "p75": float(np.percentile(tou_kw, 75)), "n": int(len(tou_kw))},
    }
    res["real"]["EX6 ToU - Std (DiD, secondary)"] = {"mean": res["real"]["EX6 ToU"]["mean_kwh"] - res["real"]["EX6 Std"]["mean_kwh"]}

    # 水平与百分比：期望拥有 + 常开负荷（常开负荷均值 × 3 小时）
    on3h = float(tou_kw.mean()) * 3
    def level(rows, own=OWN, add=0.0):
        return float(np.mean([sum(v * weight(k, own) for k, v in r.items()) for r in rows]) + add)
    res["levels_window_kwh"] = {tag: {"raw": level(rows, {}), "ownership": level(rows), "ownership+always_on": level(rows, add=on3h)}
                                for tag, rows in {**{f"EX5 {k}": v for k, v in lv5.items()}, **{f"EX7 {k}": v for k, v in lv7.items()}}.items()}
    c = res["levels_window_kwh"]
    res["EX7_percent_reduction"] = {arm: {
        "raw": 1 - c[f"EX7 {arm}"]["raw"] / c["EX7 P1C"]["raw"],
        "ownership+always_on": 1 - c[f"EX7 {arm}"]["ownership+always_on"] / c["EX7 P1C"]["ownership+always_on"]} for arm in ("P1A", "P1P", "P1R")}

    # 倍数
    real_map = {"EX1 holiday daytime": 0.21, "EX5 display + money (M1)": res["real"]["EX5 ToU"]["mean"],
                "EX5 display only (M2)": res["real"]["EX5 ToU"]["mean"], "EX6 standard (I1)": res["real"]["EX6 ToU"]["mean_kwh"],
                "EX6 stronger (I3)": res["real"]["EX6 ToU"]["mean_kwh"]}
    did_map = {"EX5 display + money (M1)": res["real"]["EX5 ToU - Std (DiD, secondary)"]["mean"],
               "EX5 display only (M2)": res["real"]["EX5 ToU - Std (DiD, secondary)"]["mean"],
               "EX6 standard (I1)": res["real"]["EX6 ToU - Std (DiD, secondary)"]["mean"],
               "EX6 stronger (I3)": res["real"]["EX6 ToU - Std (DiD, secondary)"]["mean"]}
    res["ratios"] = {k: {"real": r, "raw": res["effects"][k]["raw"] / r, "corrected": res["effects"][k]["corrected"] / r,
                         **({"corrected_vs_DiD (secondary)": res["effects"][k]["corrected"] / did_map[k]} if k in did_map else {}),
                         **{f"corrected_{s}": res["sensitivity_effects"][s][k] / r for s in SENS}} for k, r in real_map.items()}

    (HERE / "results.json").write_text(json.dumps(res, indent=1, default=float) + "\n", encoding="utf-8")
    for k, v in res["effects"].items():
        print(f"{k:>28}: raw {v['raw']:+.3f}  corrected {v['corrected']:+.3f} [{v['corrected_ci95'][0]:+.3f}, {v['corrected_ci95'][1]:+.3f}]  n={v['n']}")
    print(json.dumps({"ratios": res["ratios"], "real": res["real"], "levels": res["levels_window_kwh"], "pct": res["EX7_percent_reduction"]}, indent=1, default=float))


if __name__ == "__main__":
    main()
