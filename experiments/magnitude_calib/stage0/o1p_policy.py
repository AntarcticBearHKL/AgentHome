"""O1-P：LCL 分时电价家庭按普通日晚间超额用电 EV 分层，重算 EX5、EX6 真实效应。见 PLAN.md。

同时做 O1 的安慰剂检查（标明为计划外的稳健性检查）。
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta

import numpy as np
import pandas as pd

from common0 import (E, HOLIDAYS, W_DAY, W_EVE, boot_mean, boot_cluster, dump, house_matrix, load_accounting)

acct = load_accounting()
ISEV = acct.ISEV
BASE_DEVS = {"fridge", "freezer"}


def ev_of(lclid: str):
    got = house_matrix(lclid)
    if got is None:
        return None
    days, m = got
    ok = np.isfinite(m).all(axis=1)
    if ok.sum() < 60:
        return None
    base = float(np.percentile(m[ok], 10)) * 2
    wk = np.array([d.weekday() < 5 and d.strftime("%Y-%m-%d") not in ISEV for d in days]) & ok
    if wk.sum() < 30:
        return None
    return {"base_kw": base, "EV": float(m[wk][:, W_EVE].sum(axis=1).mean() - base * 3),
            "eve_level": float(m[wk][:, W_EVE].sum(axis=1).mean())}


def ex5_real_by_house(dates):
    out = {}
    for lclid, f in acct.lcl_frames("ToU", 150):
        per = []
        for hd in dates:
            w = acct.R.lcl_window(f, hd)
            if w is None:
                continue
            base = []
            for k in range(1, 6):
                for sg in (-1, 1):
                    nd = E.shift(hd, 7 * k * sg)
                    if nd in ISEV or not nd.startswith("2013"):
                        continue
                    bw = acct.R.lcl_window(f, nd)
                    if bw is not None:
                        base.append(bw)
                if len(base) >= 2:
                    break
            if base:
                per.append(float(w[W_EVE].sum() - np.mean(base, axis=0)[W_EVE].sum()))
        if per:
            out[lclid] = float(np.mean(per))
    return out


def ex6_real_by_house(pairs, a6):
    import pyarrow.parquet as pq
    split = {r["id"] for r in a6.csv_rows(a6.DATA / "splits" / "lcl_split.csv") if r["split"] == "test"}
    people = pq.ParquetFile(a6.DATA / "lcl_households.parquet").read(columns=["lclid", "group"]).to_pylist()
    ids = [r["lclid"] for r in people if r["lclid"] in split and r["group"] == "ToU"]
    sample = np.random.default_rng(a6.SEED).permutation(ids)[:80]
    wanted = {p[s] for p in pairs for s in ("event", "normal")}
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
    return {h: float(np.mean(v)) for h, v in field.items() if v}


def strata(eff: dict[str, float], ev: dict[str, dict], q=4):
    hs = [h for h in sorted(eff) if h in ev]
    x = np.array([ev[h]["EV"] for h in hs])
    cuts = np.quantile(x, np.linspace(0, 1, q + 1))
    out = {}
    for k in range(q):
        lo, hi = cuts[k], cuts[k + 1]
        g = [h for h in hs if (lo <= ev[h]["EV"] <= hi if k == q - 1 else lo <= ev[h]["EV"] < hi)]
        out[f"Q{k + 1}"] = {"EV_range": [float(lo), float(hi)], "effect": boot_mean([eff[h] for h in g]),
                            "eve_level": float(np.mean([ev[h]["eve_level"] for h in g]))}
    out["all"] = {"effect": boot_mean([eff[h] for h in hs])}
    return out


def sim_ev(rows, own=None):
    """模拟家庭普通日晚间超额：17–20 用电去掉冰箱类常开设备（模拟中没有其他常开负荷）。"""
    w = (lambda k: 1.0) if own is None else (lambda k: own.get(k, 1.0))
    return [sum(v * w(k) for k, v in r.items() if k not in BASE_DEVS) for r in rows]


def placebo_holiday():
    """O1 安慰剂（计划外）：用普通周一代替假日，按同一外出指数分层，效应应接近 0。"""
    import json
    from common0 import OUT
    o1 = json.loads((OUT / "o1_holiday.json").read_text())
    # 重新计算外出指数（与 o1_holiday 一致），并取普通周一
    from o1_holiday import sample_ids
    excl = {pd.Timestamp(x) for h in HOLIDAYS for x in (h, E.shift(h, -7), E.shift(h, 7))}
    rows = []
    for lclid in sample_ids():
        got = house_matrix(lclid)
        if got is None:
            continue
        days, m = got
        di = {d.strftime("%Y-%m-%d"): i for i, d in enumerate(days)}
        ordin = [i for i, d in enumerate(days) if pd.Timestamp("2013-03-01") <= d <= pd.Timestamp("2013-09-30")
                 and d not in excl and np.isfinite(m[i]).all()]
        if len(ordin) < 30:
            continue
        mo = m[ordin]; base = float(np.percentile(mo, 10)) * 2
        wk = np.array([days[i].weekday() < 5 for i in ordin])
        dk = mo[:, W_DAY].sum(axis=1) - base * 7
        WE = float(dk[~wk].mean())
        if WE < 0.1:
            continue
        A = float(dk[wk].mean()) / WE
        effs = []
        for i in ordin:
            d = days[i]
            if d.weekday() != 0:
                continue
            a, b = E.shift(d.strftime("%Y-%m-%d"), -7), E.shift(d.strftime("%Y-%m-%d"), 7)
            if a in di and b in di and pd.Timestamp(a) not in excl and pd.Timestamp(b) not in excl \
                    and np.isfinite(m[di[a]]).all() and np.isfinite(m[di[b]]).all():
                effs.append(float(m[i][W_DAY].sum() - ((m[di[a]] + m[di[b]]) / 2)[W_DAY].sum()))
        if effs:
            rows.append((lclid, A, effs))
    out = {}
    for k, v in o1["by_A_quartile"].items():
        lo, hi = v["range"]
        g = [(h, e) for h, A, es in rows if (lo <= A <= hi if k == "Q4" else lo <= A < hi) for e in es]
        out[k] = boot_cluster(g)
    return out


def main():
    res = {}
    # EX5
    ex5_dates = sorted({d for d in (p.name.split("__")[2] for p in (acct.EXP / "T7" / "jobs").iterdir()) if d in ISEV})
    e5 = ex5_real_by_house(ex5_dates)
    # EX6
    a6arms, pairs, a6 = acct.ex6()
    e6 = ex6_real_by_house(pairs, a6)
    ev = {}
    for h in sorted(set(e5) | set(e6)):
        x = ev_of(h)
        if x:
            ev[h] = x
    res["EX5"] = strata(e5, ev)
    res["EX6"] = strata(e6, ev)
    res["n_ev"] = len(ev)
    allev = np.array([v["EV"] for v in ev.values()])
    res["real_EV_quantiles"] = {str(q): float(np.quantile(allev, q)) for q in (0.1, 0.25, 0.5, 0.75, 0.9)}
    res["real_eve_level_mean"] = float(np.mean([v["eve_level"] for v in ev.values()]))

    # 模拟侧 EV（普通日）：EX5 M2 普通日、EX7 对照
    _, _, lv5 = acct.ex5()
    _, lv7 = acct.ex7()
    sims = {"EX5 M2 normal": lv5["M2 normal"], "EX7 control": lv7["P1C"]}
    res["sim_EV"] = {}
    for tag, rows in sims.items():
        for lab, own in (("raw", None), ("O3", acct.OWN)):
            v = np.array(sim_ev(rows, own))
            res["sim_EV"][f"{tag} {lab}"] = {"mean": float(v.mean()), "median": float(np.median(v)),
                                             "percentile_in_real": float((allev < v.mean()).mean())}
    res["placebo_O1_monday"] = placebo_holiday()
    dump("o1p_policy.json", res)
    for k in ("EX5", "EX6"):
        print(k, {q: (round(v["effect"]["mean"], 3), v["effect"]["n"], [round(x, 2) for x in v.get("EV_range", [])]) for q, v in res[k].items()})
    print(res["real_EV_quantiles"], res["sim_EV"])
    print("placebo", {k: (round(v["mean"], 3), [round(x, 3) for x in v["ci95"]]) for k, v in res["placebo_O1_monday"].items()})


if __name__ == "__main__":
    main()
