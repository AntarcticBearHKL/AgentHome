"""F（有摩擦）条件分析：与原 EX5、EX7 比较，按 PLAN.md 事先写定的标准判断。

在 GridHome/analysis 下运行：
    PYTHONPATH=".;eval" .venv/Scripts/python.exe -B ../runs/friction_F/analyse.py
"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

from eval import events_eval as E
from eval import exp_eval as X
from eval import refdata as R
from eval.t6t7_eval import _price_mentions, _starts_in, _t7_real

HERE = Path(__file__).resolve().parent
RUNS = HERE.parent
W = E.slots(17, 20)
NOTICE = re.compile(r"\b(price|prices|rate|cost|costs|spent|spend|£|HIGH|expensive|cheap|cheaper|grid|strain|reward|postpone|text message|display)\b", re.I)
LEVEL = json.loads((HERE / "attention.json").read_text(encoding="utf-8"))


def day(d: Path) -> dict:
    s = X.summary(d)
    return {"dir": d, "house": s["houseId"], "date": s["date"], "cond": s.get("condition"),
            "valid": bool(s.get("valid") and s.get("replay")), "half": X.sim_house_day(d)["half"]}


def load(folder: Path, ids: list[str]) -> dict[str, dict]:
    out = {}
    for i in ids:
        d = folder / i
        if (d / "summary.json").exists():
            out[i] = day(d)
    return out


def late_mention(d: Path) -> bool:
    """任何成年人在 16:00–20:00（内核分钟 720–959）的回复提到通知或价格。"""
    for r in X.read_jsonl(d / "llm.jsonl"):
        k = str(r.get("key", ""))
        if k.startswith(("compress:", "yesterday:")):
            continue
        parts = k.split(":")
        if len(parts) >= 2 and parts[1].isdigit() and 720 <= int(parts[1]) < 960:
            if NOTICE.search(json.dumps(r.get("response"), ensure_ascii=False)):
                return True
    return False


def summary(diffs: list[float], base: list[float]) -> dict:
    b = E.boot_mean(diffs)
    b["share_lower"] = float(np.mean([x < 0 for x in diffs])) if diffs else None
    b["pct_of_base"] = float(100 * np.mean(diffs) / np.mean(base)) if diffs and np.mean(base) else None
    return b


def by_level(pairs: dict[str, float]) -> dict:
    g = defaultdict(list)
    for h, v in pairs.items():
        g[LEVEL[h]].append(v)
    return {k: {"n": len(v), "mean": float(np.mean(v)), "share_lower": float(np.mean([x < 0 for x in v]))} for k, v in g.items()}


# ------------------------------------------------------------------ EX5
def ex5() -> dict:
    design = json.loads((HERE / "EX5-F" / "design.json").read_text(encoding="utf-8"))
    ev_dates = set(pd.read_csv(R.PROCESSED / "lcl_price_events.csv").date)
    role = {}
    for j in design:
        role[(j["houseId"], "E" if j["date"] in ev_dates else "N")] = j["id"]
    out = {}
    for name, folder, pref in (("original", RUNS / "exp" / "T7" / "jobs", "M1"), ("F", HERE / "EX5-F" / "output" / "T7" / "jobs", "M1F")):
        ids = {k: v.replace("M1F__", pref + "__", 1) for k, v in role.items()}
        days = load(folder, list(ids.values()))
        diffs, base, per, starts, ment, late = [], [], {}, {"E": [], "N": []}, {"E": [0, 0], "N": [0, 0]}, {"E": [], "N": []}
        for h in sorted({k[0] for k in ids}):
            e, n = days.get(ids[(h, "E")]), days.get(ids[(h, "N")])
            for r, x in (("E", e), ("N", n)):
                if x is None:
                    continue
                starts[r].append(_starts_in(x["dir"], 17 * 60, 20 * 60))
                a, t = _price_mentions(x["dir"])
                ment[r][0] += a
                ment[r][1] += t
                late[r].append(late_mention(x["dir"]))
            if e and n:
                v = float(e["half"][W].sum() - n["half"][W].sum())
                diffs.append(v)
                base.append(float(n["half"][W].sum()))
                per[h] = v
        out[name] = {"E_minus_N_window": summary(diffs, base), "n_pairs": len(diffs),
                     "invalid": [i for i, x in days.items() if not x["valid"]],
                     "shiftable_starts_in_window_mean": {k: float(np.mean(v)) if v else None for k, v in starts.items()},
                     "price_mention_share": {k: (v[0] / v[1] if v[1] else None) for k, v in ment.items()},
                     "late_mention_days": {k: f"{sum(v)}/{len(v)}" for k, v in late.items()},
                     "by_attention": by_level(per), "per_house": per}
    edates = sorted({j["date"] for j in design if j["date"] in ev_dates})
    real = _t7_real(edates)
    out["LCL_dToU"] = {**E.boot_mean(real), "share_lower": float(np.mean([x < 0 for x in real]))}
    return out


# ------------------------------------------------------------------ EX7
ARMS = ("P1A", "P1P", "P1R")


def ex7() -> dict:
    design = json.loads((HERE / "EX7-F" / "design.json").read_text(encoding="utf-8"))
    out = {}
    for name, folder, suffix in (("original", RUNS / "exp" / "T14" / "jobs", ""), ("F", HERE / "EX7-F" / "output" / "T14" / "jobs", "F")):
        ids = {}
        for j in design:
            ids[(j["houseId"], j["condition"])] = j["id"].replace(j["condition"] + "F__", j["condition"] + suffix + "__", 1)
        days = load(folder, list(ids.values()))
        res = {"invalid": [i for i, x in days.items() if not x["valid"]]}
        houses = sorted({k[0] for k in ids})
        ctrl = {h: days.get(ids[(h, "P1C")]) for h in houses}
        for arm in ARMS:
            diffs, base, per = [], [], {}
            for h in houses:
                a, c = days.get(ids[(h, arm)]), ctrl[h]
                if a and c:
                    v = float(a["half"][W].sum() - c["half"][W].sum())
                    diffs.append(v)
                    base.append(float(c["half"][W].sum()))
                    per[h] = v
            res[arm] = {"minus_control_window": summary(diffs, base), "by_attention": by_level(per), "per_house": per}
        for arm in ("P1C",) + ARMS:
            xs = [days.get(ids[(h, arm)]) for h in houses]
            xs = [x for x in xs if x]
            res.setdefault(arm, {})["shiftable_starts_in_window"] = int(sum(_starts_in(x["dir"], 17 * 60, 20 * 60) for x in xs))
            res[arm]["late_mention_days"] = f"{sum(late_mention(x['dir']) for x in xs)}/{len(xs)}"
            res[arm]["window_kwh_mean"] = float(np.mean([x["half"][W].sum() for x in xs])) if xs else None
        # 排序：电价、奖励减倡议（同户配对）
        for arm in ("P1P", "P1R"):
            d = [res[arm]["per_house"][h] - res["P1A"]["per_house"][h] for h in houses
                 if h in res[arm]["per_house"] and h in res["P1A"]["per_house"]]
            res[f"{arm}_minus_P1A"] = E.boot_mean(d)
        out[name] = res
    return out


def verdict(r5: dict, r7: dict) -> dict:
    real_share = r5["LCL_dToU"]["share_lower"]
    def closer(o, f):
        return abs(f - real_share) < abs(o - real_share)
    a = [closer(r5["original"]["E_minus_N_window"]["share_lower"], r5["F"]["E_minus_N_window"]["share_lower"])]
    b = [r5["F"]["E_minus_N_window"]["mean"] > r5["original"]["E_minus_N_window"]["mean"]]
    for arm in ("P1P", "P1R"):
        o, f = r7["original"][arm]["minus_control_window"], r7["F"][arm]["minus_control_window"]
        a.append(closer(o["share_lower"], f["share_lower"]))
        b.append(f["mean"] > o["mean"])
    c = r5["F"]["E_minus_N_window"]["ci"][1] < 0
    d = all(r7["F"][arm]["minus_control_window"]["ci"][1] < 0 for arm in ("P1P", "P1R"))
    e = all(r7["F"][arm]["minus_control_window"]["mean"] < r7["F"]["P1A"]["minus_control_window"]["mean"] for arm in ("P1P", "P1R"))
    return {"a_share_closer_to_LCL": a, "b_smaller_reduction": b, "c_EX5_direction": c, "d_EX7_direction": d, "e_EX7_ranking": e,
            "all": all(a) and all(b) and c and d and e}


def fmt(x: dict) -> str:
    if not x or "mean" not in x:
        return "—"
    s = f"{x['mean']:+.2f} [{x['ci'][0]:+.2f}, {x['ci'][1]:+.2f}]"
    if x.get("share_lower") is not None:
        s += f"；降低比例 {100 * x['share_lower']:.0f}%"
    if x.get("pct_of_base") is not None:
        s += f"；相对 {x['pct_of_base']:+.0f}%"
    return s


def main() -> None:
    r5, r7 = ex5(), ex7()
    v = verdict(r5, r7)
    res = {"EX5": r5, "EX7": r7, "verdict": v}
    (HERE / "results.json").write_text(json.dumps(res, indent=1, default=E._json, ensure_ascii=False) + "\n", encoding="utf-8")
    L = ["# F 条件结果（由 analyse.py 生成）", "",
         "窗口 17:00–20:00，单位 kWh/户日，95% 自助法区间（2,000 次，种子 20241124）。", "",
         "## EX5 电价事件日 − 匹配普通日", "",
         "| | 原条件 | F |", "|---|---|---|",
         f"| 窗口变化 | {fmt(r5['original']['E_minus_N_window'])} | {fmt(r5['F']['E_minus_N_window'])} |",
         f"| 配对户数 | {r5['original']['n_pairs']} | {r5['F']['n_pairs']} |",
         f"| 事件日窗口内可移电器启动（户均） | {r5['original']['shiftable_starts_in_window_mean']['E']:.2f} | {r5['F']['shiftable_starts_in_window_mean']['E']:.2f} |",
         f"| 事件日提到价格的回复比例 | {100 * r5['original']['price_mention_share']['E']:.0f}% | {100 * r5['F']['price_mention_share']['E']:.0f}% |",
         f"| 事件日 16–20 点提到价格的户日 | {r5['original']['late_mention_days']['E']} | {r5['F']['late_mention_days']['E']} |",
         "", f"LCL 动态分时电价家庭（同日期）：{fmt(r5['LCL_dToU'])}，n = {r5['LCL_dToU']['n']}", "",
         "F 按关注程度：" + "；".join(f"{k} {x['mean']:+.2f}（降低 {100 * x['share_lower']:.0f}%，n={x['n']}）" for k, x in sorted(r5["F"]["by_attention"].items())), "",
         "## EX7 各组 − 对照组", "",
         "| | 原条件 | F |", "|---|---|---|"]
    names = {"P1A": "倡议", "P1P": "三倍电价", "P1R": "奖励"}
    for arm in ARMS:
        L.append(f"| {names[arm]} | {fmt(r7['original'][arm]['minus_control_window'])} | {fmt(r7['F'][arm]['minus_control_window'])} |")
    for arm in ("P1P", "P1R"):
        L.append(f"| {names[arm]} − 倡议 | {fmt(r7['original'][f'{arm}_minus_P1A'])} | {fmt(r7['F'][f'{arm}_minus_P1A'])} |")
    L += ["", "| | 原条件 | F |", "|---|---|---|"]
    for arm in ("P1C",) + ARMS:
        nm = names.get(arm, "对照")
        o, f = r7["original"][arm], r7["F"][arm]
        L.append(f"| {nm}：窗口用电均值 | {o['window_kwh_mean']:.2f} | {f['window_kwh_mean']:.2f} |")
        L.append(f"| {nm}：窗口内可移电器启动 | {o['shiftable_starts_in_window']} | {f['shiftable_starts_in_window']} |")
        L.append(f"| {nm}：16–20 点提到通知的户日 | {o['late_mention_days']} | {f['late_mention_days']} |")
    L += ["", "F 按关注程度（电价、奖励组）："]
    for arm in ("P1P", "P1R"):
        L.append(f"- {names[arm]}：" + "；".join(f"{k} {x['mean']:+.2f}（降低 {100 * x['share_lower']:.0f}%）" for k, x in sorted(r7["F"][arm]["by_attention"].items())))
    L += ["", "## 判断（PLAN.md）", "",
          f"- (a) 降低比例更接近 LCL（EX5、EX7 电价、EX7 奖励）：{v['a_share_closer_to_LCL']}",
          f"- (b) 降幅变小：{v['b_smaller_reduction']}",
          f"- (c) EX5 方向仍为负且区间不含 0：{v['c_EX5_direction']}",
          f"- (d) EX7 电价、奖励仍为负且区间不含 0：{v['d_EX7_direction']}",
          f"- (e) EX7 电价、奖励降幅均大于倡议：{v['e_EX7_ranking']}",
          f"- 全部满足：{v['all']}",
          "", f"无效户日：EX5 原 {r5['original']['invalid']}，F {r5['F']['invalid']}；EX7 原 {r7['original']['invalid']}，F {r7['F']['invalid']}"]
    (HERE / "RESULTS.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    main()
