"""O2 第二来源核对（计划外，2026-12-09 补做）：用 CREST 模型的灶台/烤箱参数核对模拟的做饭能耗，
并用 CREST 的每次能耗重算倍数阶梯。

CREST（data/processed/crest/appliances.csv）：灶台每次 0.64 kWh（2,400 W × 16 min），每年 418 次；
烤箱每次 0.57 kWh（27 min），每年 202 次。UK-DALE 5 号户（O2）：灶台每段 0.25 kWh，烤箱 0.68 kWh。

拆成三个因子：每天次数 × 每次时长 × 平均功率。只有"每次能耗"属于核算层，"每天次数"是智能体的行为，
所以倍数阶梯只按每次能耗缩放（与 O2 相同的做法），次数偏多另行报告。
"""
from __future__ import annotations

import csv
import json

import numpy as np

from common0 import EXP, OUT, dump
from o2_cooking import seg_stats
import o4_ladder as L

CREST = {r["short"]: r for r in csv.DictReader(open(L.acct.R.PROCESSED / "crest" / "appliances.csv", encoding="utf-8"))}


def sim_counts(dev):
    per_day, n = [], 0
    jobs = sorted((EXP / "T1" / "jobs").iterdir()) + sorted((EXP / "T14" / "jobs").glob("P1C__*"))
    for j in jobs:
        p = j / "power.jsonl"
        if not p.exists():
            continue
        w = np.zeros(1440)
        with p.open(encoding="utf-8") as fh:
            for line in fh:
                if f'"deviceId":"{dev}"' in line:
                    r = json.loads(line); w[int(r["minute"])] += float(r["w"])
        s = seg_stats(w)
        per_day.append(len(s)); n += 1
    return float(np.mean(per_day)), n


def main():
    o2 = json.loads((OUT / "o2_cooking.json").read_text())
    res = {"factors": {}}
    for dev, key in (("hob", "HOB"), ("oven", "OVEN")):
        c = CREST[key]
        uses_day, n = sim_counts(dev)
        sim_kwh = o2[dev]["sim"]["kwh"]["median"]
        res["factors"][dev] = {
            "sim_uses_per_day": uses_day, "sim_days": n,
            "crest_uses_per_day": float(c["target_cycles_year"]) / 365,
            "ukdale_uses_per_day": len([1]) and None,
            "sim_minutes_median": o2[dev]["sim"]["min"]["median"], "crest_minutes": float(c["cycle_minutes"]),
            "ukdale_minutes_median": o2[dev]["real"]["min"]["median"],
            "sim_kwh_per_use_median": sim_kwh, "crest_kwh_per_use": float(c["cycle_kwh"]),
            "ukdale_kwh_per_use_median": o2[dev]["real"]["kwh"]["median"],
            "sim_daily_kwh": o2[dev]["sim"]["daily_kwh_mean_all_days"],
            "crest_daily_kwh": float(c["target_kwh_year"]) / 365,
            "ukdale_daily_kwh_all_days": o2[dev]["real"]["daily_kwh_use_days_mean"] * o2[dev]["real"]["use_day_share"],
            "scale_crest_per_use": min(1.0, float(c["cycle_kwh"]) / sim_kwh),
        }
    res["factors"]["hob"].pop("ukdale_uses_per_day"); res["factors"]["oven"].pop("ukdale_uses_per_day")
    scale = {d: res["factors"][d]["scale_crest_per_use"] for d in ("hob", "oven")}
    res["scale_crest"] = scale

    e1 = L.acct.ex1(); m1, m2, lv5 = L.acct.ex5(); a6, _, _ = L.acct.ex6(); a7, lv7 = L.acct.ex7()
    eff = {"EX1 holiday daytime": e1, "EX5 display + money (M1)": m1, "EX5 display only (M2)": m2,
           "EX6 standard (I1)": a6["I1"], "EX6 stronger (I3)": a6["I3"],
           "EX7 appeal": a7["P1A"], "EX7 price": a7["P1P"], "EX7 reward": a7["P1R"]}
    lad = json.loads((OUT / "o4_ladder.json").read_text())["ladder"]
    res["ladder_crest"] = {}
    for k, e in eff.items():
        v = float(L.per_house(e, L.acct.OWN, scale).mean())
        row = {"step2_crest": v, "ci95": L.ci(e, scale)}
        if k in lad:
            row["x2_crest"] = v / lad[k]["real_all"]; row["x3_crest"] = v / lad[k]["real_stratum"]
            row["x1"] = lad[k]["x1"]; row["x2_ukdale"] = lad[k]["x2"]; row["x3_ukdale"] = lad[k]["x3"]
        res["ladder_crest"][k] = row
    on3h = L.ACCT["real"]["LCL ToU always-on kW (10th pct)"]["mean"] * 3
    lv = {c: float(np.mean([sum(v * L.acct.OWN.get(k, 1.0) * scale.get(k, 1.0) for k, v in r.items()) for r in lv7[c]]) + on3h)
          for c in ("P1C", "P1A", "P1P", "P1R")}
    res["EX7_pct_crest"] = {c: 1 - lv[c] / lv["P1C"] for c in ("P1A", "P1P", "P1R")}
    dump("o2b_crest.json", res)
    print(json.dumps(res["factors"], indent=1))
    for k, v in res["ladder_crest"].items():
        print(k, {a: (round(b, 2) if isinstance(b, float) else [round(x, 3) for x in b]) for a, b in v.items()})
    print(res["EX7_pct_crest"])


if __name__ == "__main__":
    main()
