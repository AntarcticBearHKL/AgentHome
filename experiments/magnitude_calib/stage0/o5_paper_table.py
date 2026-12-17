"""论文"幅度分解表"的数值（版本 B，2026-12-09）。只用 O1、O1-P、O3，不用做饭能耗缩放（O2 来源不一致）。

列：原始倍数 | 拥有率 + 常开负荷（O3） | O3 且真实侧换成可比家庭。
可比家庭：EX1 取外出指数 Q1；EX5/EX6 取模拟家庭 O3 后普通日晚间超额（去冰箱）均值所在的四分位层。
"""
from __future__ import annotations

import json

from common0 import OUT, dump

o1 = json.loads((OUT / "o1_holiday.json").read_text())
o1p = json.loads((OUT / "o1p_policy.json").read_text())
lad = json.loads((OUT / "o4_ladder.json").read_text())

sim_ev = o1p["sim_EV"]["EX5 M2 normal O3"]["mean"]


def layer(exp):
    for q in ("Q1", "Q2", "Q3", "Q4"):
        if sim_ev < o1p[exp][q]["EV_range"][1] or q == "Q4":
            return q


rows = {}
for k, v in lad["ladder"].items():
    eff = lad and json.loads((OUT / "o4_ladder.json").read_text())["effects"][k]
    if k.startswith("EX1"):
        lab, real = "Q1", o1["by_A_quartile"]["Q1"]["effect"]["mean"]
    else:
        exp = k[:3]; lab = layer(exp); real = o1p[exp][lab]["effect"]["mean"]
    rows[k] = {"raw": v["x0"], "O3": v["x1"], "O3_vs_comparable": eff["step1_O3"] / real,
               "comparable_layer": lab, "real_comparable": real, "sim_O3": eff["step1_O3"]}
res = {"sim_EV_O3": sim_ev, "rows": rows}
dump("o5_paper_table.json", res)
for k, r in rows.items():
    print(f"{k:28s} {r['raw']:5.1f} {r['O3']:5.1f} {r['O3_vs_comparable']:5.1f}  ({r['comparable_layer']}, real {r['real_comparable']:+.3f}, sim {r['sim_O3']:+.3f})")
