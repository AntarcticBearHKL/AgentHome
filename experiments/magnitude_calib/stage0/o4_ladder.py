"""O4：倍数阶梯。步骤 0 原始 → 1 +O3 → 2 +O3+O2 → 3 真实侧换成可比分层。见 PLAN.md。

点估计用期望拥有率 × O2 缩放；95% 区间按户重抽并为每户重新抽电器（同 accounting_correction）。
"""
from __future__ import annotations

import json

import numpy as np

from common0 import OUT, SEED, BOOT, dump, load_accounting

acct = load_accounting()
O2 = json.loads((OUT / "o2_cooking.json").read_text())
O1 = json.loads((OUT / "o1_holiday.json").read_text())
O1P = json.loads((OUT / "o1p_policy.json").read_text())
ACCT = json.loads((acct.HERE / "results.json").read_text())   # 只读：论文所用真实值
SCALE = {"hob": O2["hob"]["scale_center"], "oven": O2["oven"]["scale_center"]}
SCALE_DUTY = {"hob": O2["hob"]["scale_sens_duty"], "oven": O2["oven"]["scale_sens_duty"]}


def per_house(eff, own, scale):
    out = []
    for h in sorted(eff.by_house):
        out.append(np.mean([sum(v * own.get(k, 1.0) * scale.get(k, 1.0) for k, v in r.items()) for r in eff.by_house[h]]))
    return np.array(out)


def ci(eff, scale):
    rng = np.random.default_rng(SEED); hs = sorted(eff.by_house); own = acct.OWN
    b = []
    for _ in range(BOOT):
        vals = []
        for i in rng.integers(0, len(hs), len(hs)):
            draw = {k: float(rng.random() < own[k]) for k in own}
            vals.append(np.mean([sum(v * draw.get(k, 1.0) * scale.get(k, 1.0) for k, v in r.items()) for r in eff.by_house[hs[i]]]))
        b.append(np.mean(vals))
    return np.quantile(b, [.025, .975]).tolist()


def main():
    e1 = acct.ex1(); m1, m2, _ = acct.ex5(); a6, _, _ = acct.ex6(); a7, lv7 = acct.ex7()
    eff = {"EX1 holiday daytime": e1, "EX5 display + money (M1)": m1, "EX5 display only (M2)": m2,
           "EX6 standard (I1)": a6["I1"], "EX6 placebo (I2)": a6["I2"], "EX6 stronger (I3)": a6["I3"],
           "EX7 appeal": a7["P1A"], "EX7 price": a7["P1P"], "EX7 reward": a7["P1R"]}
    real_all = {"EX1 holiday daytime": O1["all"]["mean"], "EX5 display + money (M1)": ACCT["real"]["EX5 ToU"]["mean"],
                "EX5 display only (M2)": ACCT["real"]["EX5 ToU"]["mean"], "EX6 standard (I1)": ACCT["real"]["EX6 ToU"]["mean_kwh"],
                "EX6 stronger (I3)": ACCT["real"]["EX6 ToU"]["mean_kwh"]}
    # 计划：真实侧取"与模拟最可比的一层"。EX1 取 Q1；EX5/EX6 取模拟家庭（第 2 步核算后）普通日 EV 均值所在的四分位层
    _, _, lv5 = acct.ex5()
    sim_ev2 = float(np.mean([sum(v * acct.OWN.get(k, 1.0) * SCALE.get(k, 1.0) for k, v in r.items() if k not in ("fridge", "freezer"))
                             for r in lv5["M2 normal"]]))
    def pick(exp):
        for q in ("Q1", "Q2", "Q3", "Q4"):
            lo, hi = O1P[exp][q]["EV_range"]
            if sim_ev2 < hi or q == "Q4":
                return q
    q5, q6 = pick("EX5"), pick("EX6")
    real_strat = {"EX1 holiday daytime": ("O1 Q1（白天最常不在家）", O1["by_A_quartile"]["Q1"]["effect"]["mean"]),
                  "EX5 display + money (M1)": (f"O1-P EX5 {q5}", O1P["EX5"][q5]["effect"]["mean"]),
                  "EX5 display only (M2)": (f"O1-P EX5 {q5}", O1P["EX5"][q5]["effect"]["mean"]),
                  "EX6 standard (I1)": (f"O1-P EX6 {q6}", O1P["EX6"][q6]["effect"]["mean"]),
                  "EX6 stronger (I3)": (f"O1-P EX6 {q6}", O1P["EX6"][q6]["effect"]["mean"])}
    res = {"sim_EV_step2_EX5_M2_normal": sim_ev2, "scale_O2": SCALE, "scale_duty_sens": SCALE_DUTY, "effects": {}, "ladder": {}}
    for k, e in eff.items():
        s0 = per_house(e, {}, {}).mean(); s1 = per_house(e, acct.OWN, {}).mean()
        s2 = per_house(e, acct.OWN, SCALE).mean(); s2d = per_house(e, acct.OWN, SCALE_DUTY).mean()
        res["effects"][k] = {"step0_raw": float(s0), "step1_O3": float(s1), "step2_O3_O2": float(s2),
                             "step2_ci95": ci(e, SCALE), "step2_duty_sens": float(s2d), "n": len(e.by_house),
                             "share_houses_lower_step2": float((per_house(e, acct.OWN, SCALE) < 0).mean())}
        if k in real_all:
            r, (lab, rs) = real_all[k], real_strat[k]
            res["ladder"][k] = {"real_all": r, "real_stratum": rs, "stratum": lab,
                                "x0": s0 / r, "x1": s1 / r, "x2": s2 / r, "x3": s2 / rs, "x2_duty_sens": s2d / r,
                                "same_sign_all_steps": bool(np.sign(s0) == np.sign(s1) == np.sign(s2) == np.sign(r) == np.sign(rs))}
    # 排序检查
    E = res["effects"]
    for step in ("step0_raw", "step1_O3", "step2_O3_O2"):
        res.setdefault("order", {})[step] = {
            "EX6 (most negative first)": sorted(("I1", "I2", "I3"), key=lambda a: E[f"EX6 {dict(I1='standard (I1)', I2='placebo (I2)', I3='stronger (I3)')[a]}"][step]),
            "EX7 (most negative first)": sorted(("appeal", "price", "reward"), key=lambda a: E[f"EX7 {a}"][step])}
    # EX7 百分比降幅：期望拥有 + O2 + 常开负荷
    on3h = ACCT["real"]["LCL ToU always-on kW (10th pct)"]["mean"] * 3
    def lvl(rows, own, scale, add):
        return float(np.mean([sum(v * own.get(k, 1.0) * scale.get(k, 1.0) for k, v in r.items()) for r in rows]) + add)
    L = {c: {"raw": lvl(lv7[c], {}, {}, 0), "O3+on": lvl(lv7[c], acct.OWN, {}, on3h), "O3+O2+on": lvl(lv7[c], acct.OWN, SCALE, on3h)}
         for c in ("P1C", "P1A", "P1P", "P1R")}
    res["EX7_levels"] = L
    res["EX7_pct"] = {c: {s: 1 - L[c][s] / L["P1C"][s] for s in ("raw", "O3+on", "O3+O2+on")} for c in ("P1A", "P1P", "P1R")}
    dump("o4_ladder.json", res)
    for k, v in res["ladder"].items():
        print(f"{k:28s} x0 {v['x0']:5.1f}  x1 {v['x1']:5.1f}  x2 {v['x2']:5.1f}  x3 {v['x3']:5.1f}  (duty {v['x2_duty_sens']:4.1f})  sign {v['same_sign_all_steps']}")
    print(json.dumps(res["order"], ensure_ascii=False))
    print(json.dumps(res["EX7_pct"]), json.dumps(L))


if __name__ == "__main__":
    main()
