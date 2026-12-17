"""多重比较：统一的 bootstrap（2,000 次、种子 20241124）、实验内同时置信区间与跨实验校正（04 §3）。

- 边际区间：按户重抽 2,000 次的百分位区间，与论文统计方法段一致（EX6、EX7、EX12 原分析用 5,000 次）。
- 同时区间：同一实验内的一组对比共享同一组重抽的家庭，用学生化最大值 bootstrap
  （每次重抽取各对比 |t| 的最大值，取其 95% 分位数 c，区间为 均值 ± c × 标准误），
  使组内所有区间同时覆盖的概率为 95%。
- 跨实验：主要比较的区间按 Bonferroni 放宽到 1 − 0.05/k，k 为全文主要比较的个数。
- 单侧 p：重抽均值落在预期方向另一侧（含 0）的比例。

只读 experiments/exp；只写本文件夹。在 GridHome/analysis 下运行：
    PYTHONPATH=. .venv/Scripts/python.exe -B ../runs/exp/multiplicity/compute.py
"""
from __future__ import annotations

import importlib.util
import json
import sys
from math import comb
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
EXP = HERE.parent
ROOT = EXP.parents[1]   # repository
SEED, B = 20241124, 2000

spec = importlib.util.spec_from_file_location("acc", EXP / "accounting_correction" / "compute.py")
A = importlib.util.module_from_spec(spec)
sys.modules["acc"] = A
spec.loader.exec_module(A)


def per_house(eff, houses):
    out = []
    for h in houses:
        rows = eff.by_house[h]
        out.append(float(np.mean([sum(r.values()) for r in rows])))
    return np.array(out)


def family(name: str, contrasts: dict[str, tuple[np.ndarray, int]]) -> dict:
    """contrasts: 名称 -> (每户数值，按同一家庭顺序对齐；预期方向 +1/-1/0)。"""
    X = np.column_stack([v for v, _ in contrasts.values()])
    n, m = X.shape
    mean = X.mean(axis=0)
    se = X.std(axis=0, ddof=1) / np.sqrt(n)
    rng = np.random.default_rng(SEED)
    idx = rng.integers(0, n, (B, n))
    bm = X[idx].mean(axis=1)                      # B x m
    marg = np.quantile(bm, [0.025, 0.975], axis=0)
    tmax = np.max(np.abs((bm - mean) / se), axis=1)
    c = float(np.quantile(tmax, 0.95))
    out = {"family": name, "n": int(n), "draws": B, "critical_t_simultaneous": c, "contrasts": {}}
    for j, (k, (_, sign)) in enumerate(contrasts.items()):
        p = None
        if sign > 0:
            p = float(np.mean(bm[:, j] <= 0))
        elif sign < 0:
            p = float(np.mean(bm[:, j] >= 0))
        out["contrasts"][k] = {"mean": float(mean[j]), "se": float(se[j]), "ci95": marg[:, j].tolist(),
                               "ci95_simultaneous": [float(mean[j] - c * se[j]), float(mean[j] + c * se[j])],
                               "expected_sign": sign, "p_one_sided": p,
                               "n_negative": int((X[:, j] < 0).sum()), "n_positive": int((X[:, j] > 0).sum())}
    return out


def bonferroni_ci(v: np.ndarray, k: int) -> list[float]:
    rng = np.random.default_rng(SEED)
    bm = v[rng.integers(0, len(v), (B, len(v)))].mean(axis=1)
    a = 0.05 / k
    return np.quantile(bm, [a / 2, 1 - a / 2]).tolist()


def sign_p(k: int, n: int) -> float:
    return sum(comb(n, i) for i in range(k, n + 1)) / 2 ** n


def main() -> None:
    res: dict = {"seed": SEED, "draws": B, "families": {}}

    # EX1：假日 09:00–16:00（有提示假日 − 前后同一星期几）
    e1 = A.ex1()
    h1 = sorted(e1.by_house)
    res["families"]["EX1"] = family("EX1 holiday", {"daytime H - C": (per_house(e1, h1), +1)})

    # EX5：17:00–20:00 事件日 − 普通日
    m1, m2, _ = A.ex5()
    h5 = sorted(set(m1.by_house) & set(m2.by_house))
    v_m1, v_m2 = per_house(m1, h5), per_house(m2, h5)
    res["families"]["EX5"] = family("EX5 price with feedback", {
        "M1 E - N (money tight)": (v_m1, -1), "M2 E - N (feedback only)": (v_m2, -1), "M2 - M1": (v_m2 - v_m1, 0)})

    # EX6：三种消息相对普通日，以及消息之间
    arms6, _, _ = A.ex6()
    h6 = sorted(set(arms6["I1"].by_house) & set(arms6["I2"].by_house) & set(arms6["I3"].by_house))
    s, p, st = (per_house(arms6[c], h6) for c in ("I1", "I2", "I3"))
    res["families"]["EX6"] = family("EX6 messages vs ordinary day", {
        "standard - ordinary": (s, -1), "placebo - ordinary": (p, 0), "stronger - ordinary": (st, -1)})
    res["families"]["EX6 between"] = family("EX6 between messages", {
        "stronger - placebo": (st - p, -1), "standard - placebo": (s - p, -1), "stronger - standard": (st - s, -1)})

    # EX7：三种工具相对对照组，以及工具之间
    arms7, _ = A.ex7()
    h7 = sorted(set.intersection(*(set(arms7[c].by_house) for c in arms7)))
    a, pr, rw = (per_house(arms7[c], h7) for c in ("P1A", "P1P", "P1R"))
    res["families"]["EX7"] = family("EX7 instruments vs control", {
        "appeal - control": (a, -1), "high price - control": (pr, -1), "reward - control": (rw, -1)})
    res["families"]["EX7 between"] = family("EX7 between instruments", {
        "high price - appeal": (pr - a, -1), "reward - appeal": (rw - a, -1), "high price - reward": (pr - rw, 0)})

    # EX12：假日名称（Good Friday、Easter Monday 只给名称 − 无提示；完整提示 − 名称加公共假日）
    r12 = json.loads((EXP.parent / "EX15-holiday-prompt" / "results.json").read_text(encoding="utf-8"))
    ph = r12["per_household"]
    gf = sorted(h for h, v in ph.items() if v["date"] in ("2013-03-29", "2013-04-01")
                and all(k in v["arm_outcomes"] for k in ("name", "none")))
    full = sorted(h for h, v in ph.items() if all(k in v["arm_outcomes"] for k in ("none", "name", "public", "full")))
    res["families"]["EX12 GF/EM"] = family("EX12 name only (Good Friday, Easter Monday)", {
        "daytime kWh name - none": (np.array([ph[h]["arm_outcomes"]["name"]["daytime_kwh"] - ph[h]["arm_outcomes"]["none"]["daytime_kwh"] for h in gf]), +1)})
    res["families"]["EX12 full"] = family("EX12 full - public", {
        "daytime kWh full - public": (np.array([ph[h]["arm_outcomes"]["full"]["daytime_kwh"] - ph[h]["arm_outcomes"]["public"]["daytime_kwh"] for h in full]), 0)})

    # EX4：火山灰（规则方向），三项
    sys.path.insert(0, str(ROOT / "GridHome" / "analysis"))
    from eval import t8_eval
    import collections
    d8 = collections.defaultdict(list)
    for roles in t8_eval.days().values():
        mm = {r: t8_eval.household_means(dd) for r, dd in roles.items()}
        aa, oo, ss = mm.get("A"), mm.get("O"), mm.get("S")
        if aa and ss and oo and "employed" in aa and "employed" in ss and "all" in aa and "all" in oo:
            d8["work trips A - S"].append(aa["employed"]["work_trips"] - ss["employed"]["work_trips"])
            d8["work at home A - S"].append(aa["employed"]["work_at_home"] - ss["employed"]["work_at_home"])
            d8["other outings A - O"].append(aa["all"]["other_outings"] - oo["all"]["other_outings"])
    res["families"]["EX4"] = family("EX4 ash cloud", {
        "work trips A - S": (np.array(d8["work trips A - S"]), +1),
        "work at home A - S": (np.array(d8["work at home A - S"]), -1),
        "other outings A - O": (np.array(d8["other outings A - O"]), -1)})

    # EX2：居家令下在职受访者在家时间的变化（居家令 − 同户普通日，分钟）
    from eval import explore_events as EE
    home2 = []
    for d in EE.X.jobs("T4"):
        s2 = EE.X.summary(d)
        base = EE.X.EXP / s2["pairOf"].replace("/", "/jobs/", 1)
        if not (base / "summary.json").exists() or not EE.X.summary(base).get("valid"):
            continue
        cfg = EE.X.config(d)
        resp = next((q for q in cfg["people"] if q.get("role") == "respondent"), cfg["people"][0])
        ma, mb = EE.E._respondent_minutes(d), EE.E._respondent_minutes(base)
        if ma is None or mb is None or resp.get("employment") not in ("full_time", "part_time"):
            continue
        home2.append(ma["home_minutes"] - mb["home_minutes"])
    home2 = np.array(home2)
    res["families"]["EX2"] = family("EX2 employed time at home", {"home minutes S - O (employed)": (home2, +1)})

    # 主要比较与跨实验 Bonferroni
    main_list = [("EX1", "daytime H - C"), ("EX2", "home minutes S - O (employed)"), ("EX4", "work trips A - S"), ("EX4", "work at home A - S"),
                 ("EX4", "other outings A - O"), ("EX5", "M1 E - N (money tight)"), ("EX6", "stronger - ordinary"),
                 ("EX7", "appeal - control"), ("EX7", "high price - control"), ("EX7", "reward - control"),
                 ("EX12 GF/EM", "daytime kWh name - none")]
    sign_tests = {"EX1 activities, all": (9, 10), "EX1 activities, employed": (12, 13), "EX2 activities": (9, 11)}
    k = len(main_list)   # 符号检验为描述性结果，不计入主要比较
    vecs = {"EX1": {"daytime H - C": per_house(e1, h1)},
            "EX2": {"home minutes S - O (employed)": home2},
            "EX4": {kk: np.array(v) for kk, v in d8.items()},
            "EX5": {"M1 E - N (money tight)": v_m1},
            "EX6": {"stronger - ordinary": st},
            "EX7": {"appeal - control": a, "high price - control": pr, "reward - control": rw},
            "EX12 GF/EM": {"daytime kWh name - none": np.array([ph[h]["arm_outcomes"]["name"]["daytime_kwh"] - ph[h]["arm_outcomes"]["none"]["daytime_kwh"] for h in gf])}}
    res["main_comparisons"] = {"k": k, "alpha_each": 0.05 / k, "rows": []}
    for fam, name in main_list:
        c = res["families"][fam]["contrasts"][name]
        ci = bonferroni_ci(vecs[fam][name], k)
        res["main_comparisons"]["rows"].append({"family": fam, "contrast": name, "mean": c["mean"], "ci95": c["ci95"],
                                                "ci_bonferroni": ci, "p_one_sided": c["p_one_sided"],
                                                "p_bonferroni": min(1.0, (c["p_one_sided"] or 0) * k),
                                                "excludes_zero_after_adjustment": bool(ci[0] > 0 or ci[1] < 0)})
    res["sign_tests"] = {kk: {"agree": a_, "n": n_, "p_one_sided": sign_p(a_, n_), "p_bonferroni": min(1.0, sign_p(a_, n_) * k)}
                         for kk, (a_, n_) in sign_tests.items()}

    (HERE / "results.json").write_text(json.dumps(res, indent=1, default=float) + "\n", encoding="utf-8")
    write_md(res)


def write_md(r: dict) -> None:
    L = ["# 多重比较与统一 bootstrap", "", f"按户重抽 {r['draws']} 次，种子 {r['seed']}。同时区间为实验内学生化最大值 bootstrap。", ""]
    for fam in r["families"].values():
        L += [f"## {fam['family']}（n = {fam['n']}，同时临界值 {fam['critical_t_simultaneous']:.2f}）", "",
              "| 对比 | 均值 | 95% 区间 | 同时 95% 区间 | 单侧 p | 户数 <0 / >0 |", "|---|---:|---|---|---:|---:|"]
        for k, c in fam["contrasts"].items():
            p = "—" if c["p_one_sided"] is None else f"{c['p_one_sided']:.4f}"
            L.append(f"| {k} | {c['mean']:+.3f} | [{c['ci95'][0]:+.3f}, {c['ci95'][1]:+.3f}] | "
                     f"[{c['ci95_simultaneous'][0]:+.3f}, {c['ci95_simultaneous'][1]:+.3f}] | {p} | {c['n_negative']} / {c['n_positive']} |")
        L.append("")
    m = r["main_comparisons"]
    L += [f"## 主要比较的跨实验校正（k = {m['k']}，每项 α = {m['alpha_each']:.4f}）", "",
          "| 实验 | 对比 | 均值 | 95% 区间 | Bonferroni 区间 | 单侧 p | 校正 p | 校正后不含 0 |", "|---|---|---:|---|---|---:|---:|:-:|"]
    for row in m["rows"]:
        L.append(f"| {row['family']} | {row['contrast']} | {row['mean']:+.3f} | [{row['ci95'][0]:+.3f}, {row['ci95'][1]:+.3f}] | "
                 f"[{row['ci_bonferroni'][0]:+.3f}, {row['ci_bonferroni'][1]:+.3f}] | {row['p_one_sided']:.4f} | {row['p_bonferroni']:.4f} | "
                 f"{'是' if row['excludes_zero_after_adjustment'] else '否'} |")
    L += ["", "符号检验为描述性结果，不计入主要比较；校正 p 仅供参考。", "", "| 符号检验 | 一致 / 总数 | 单侧 p | 校正 p |", "|---|---:|---:|---:|"]
    for k, s in r["sign_tests"].items():
        L.append(f"| {k} | {s['agree']} / {s['n']} | {s['p_one_sided']:.4f} | {s['p_bonferroni']:.4f} |")
    (HERE / "REPORT.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    main()
