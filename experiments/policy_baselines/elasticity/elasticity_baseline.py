"""政策实验的传统基线：Arcturus 2.0 价格比–峰时降幅关系（离线，不调用模型）。

Faruqui, Sergici & Warner (2017), Arcturus 2.0, The Electricity Journal 30(10)；
337 个电价处理组、63 个试点的稳健回归（Figure 12）：

    峰时变化比例 y = -0.011 - 0.065 ln(R) - 0.046 ln(R) x tech
    标准误 0.007 / 0.007 / 0.008；残差标准误 0.064；R^2 = 0.569；n = 335

R 为峰谷价格比；tech = 1 表示配有使能技术（原文把显示用电量和实时电价的户内显示屏算作使能技术）。
峰时降低用 y < 0 表示。没有价格的条件（安慰剂、倡议、对照）模型不适用，记为 0。
窗口外的转移模型不预测，记为 0。

传统做法：用基准负荷乘以预测比例。这里用两种基准：
  - LCL：同一批真实分时电价家庭在匹配普通日的窗口用电（EX5、EX6，有实测效应可对照）；
  - AgentHome：同一模拟家庭在普通日（EX5、EX6）或对照组（EX7）的窗口用电，原始核算与电器校正核算两种。

只读 experiments/exp 与 data/processed；只写本文件夹。在 GridHome/analysis 下运行：
    PYTHONPATH=. .venv/Scripts/python.exe -B ../runs/policy_baselines/elasticity/elasticity_baseline.py
"""
from __future__ import annotations

import importlib.util
import json
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
EXP = HERE.parents[1] / "exp"
SEED, R_BOOT = 20241124, 2000

spec = importlib.util.spec_from_file_location("acc", EXP / "accounting_correction" / "compute.py")
A = importlib.util.module_from_spec(spec)
sys.modules["acc"] = A
spec.loader.exec_module(A)

# Arcturus 2.0, Figure 12
COEF = {"const": (-0.011, 0.007), "lnR": (-0.065, 0.007), "lnR_tech": (-0.046, 0.008)}
RESID_SE = 0.064

NORMAL_P, HIGH_LCL_P, HIGH_EX7_P, REWARD_P = 11.76, 67.20, 35.28, 200.0
CONDITIONS = {
    # 名称: (价格比 R 或 None, tech, 说明)
    "EX5 display + money tight (M1)": (HIGH_LCL_P / NORMAL_P, 1, "LCL 高价 67.20p / 常规 11.76p；显示屏显示电价、即时功率与当日花费"),
    "EX5 display only (M2)": (HIGH_LCL_P / NORMAL_P, 1, "同上；模型不区分有无“手头紧”一句"),
    "EX6 standard (I1)": (HIGH_LCL_P / NORMAL_P, 0, "实际电价比；消息只说 HIGH price，不给倍数；显示屏无用电信息"),
    "EX6 stronger (I3)": (HIGH_LCL_P / NORMAL_P, 0, "实际电价比（消息称约 5 倍）；显示屏无用电信息"),
    "EX6 stronger, stated 5x (I3)": (5.0, 0, "敏感性：用消息中写明的 5 倍"),
    "EX6 placebo (I2)": (None, 0, "无价格，模型不适用，记为 0"),
    "EX7 appeal": (None, 1, "无价格，模型不适用，记为 0"),
    "EX7 high price (3x)": (HIGH_EX7_P / NORMAL_P, 1, "35.28p / 11.76p = 3；显示屏显示功率与花费"),
    "EX7 reward (PTR)": ((NORMAL_P + REWARD_P) / NORMAL_P, 1, "峰时返利按 (常规价 + 返利) / 常规价 = 18.0 计，Arcturus 对 PTR 的通行算法"),
}


def y_point(R, tech):
    if R is None:
        return 0.0
    return COEF["const"][0] + (COEF["lnR"][0] + COEF["lnR_tech"][0] * tech) * np.log(R)


def y_draws(R, tech, rng, n=R_BOOT):
    if R is None:
        return np.zeros(n)
    c = rng.normal(*COEF["const"], n)
    b = rng.normal(*COEF["lnR"], n)
    g = rng.normal(*COEF["lnR_tech"], n)
    return c + (b + g * tech) * np.log(R)


def y_fit_se(R, tech):
    """系数独立假设下的拟合值标准误（原文未给协方差）。"""
    if R is None:
        return 0.0
    lr = np.log(R)
    return float(np.sqrt(COEF["const"][1] ** 2 + (lr * COEF["lnR"][1]) ** 2 + (lr * tech * COEF["lnR_tech"][1]) ** 2))


def predict(name, base):
    """base：每户基准窗口用电（kWh）。返回预测的户均 kWh 变化及区间（户重抽 × 系数抽样）。"""
    R, tech, _ = CONDITIONS[name]
    base = np.asarray(base, float)
    rng = np.random.default_rng(SEED)
    idx = rng.integers(0, len(base), (R_BOOT, len(base)))
    yd = y_draws(R, tech, rng)
    draws = base[idx].mean(axis=1) * yd
    return {"n": int(len(base)), "base_kwh": float(base.mean()), "pred_kwh": float(base.mean() * y_point(R, tech)),
            "ci95": np.quantile(draws, [0.025, 0.975]).tolist()}


def boot(v):
    v = np.asarray(v, float)
    rng = np.random.default_rng(SEED)
    m = v[rng.integers(0, len(v), (R_BOOT, len(v)))].mean(axis=1)
    return {"n": int(len(v)), "mean": float(v.mean()), "ci95": np.quantile(m, [0.025, 0.975]).tolist()}


def level(d: dict, own=None, add=0.0) -> float:
    return sum(v * (1.0 if own is None else A.weight(k, own)) for k, v in d.items()) + add


def device_window(job: Path, win) -> dict:
    return {k: float(v[win].sum()) for k, v in A.device_halfhours(job).items()}


def ex6_lcl(pairs, a6):
    """与 EX6 analyse.read_real_days 相同的 80 户 ToU 样本；每户返回效应与普通日窗口水平。"""
    import pyarrow.parquet as pq
    wanted = sorted({p[s] for p in pairs for s in ("event", "normal")})
    days = a6.read_real_days(wanted)
    eff, lvl = defaultdict(list), defaultdict(list)
    for p in pairs:
        win = slice(p["start_slot"], p["end_slot"])
        for h, d in days.items():
            if p["event"] in d and p["normal"] in d:
                eff[h].append(float((d[p["event"]][win] - d[p["normal"]][win]).sum()))
                lvl[h].append(float(d[p["normal"]][win].sum()))
    hs = sorted(eff)
    return np.array([np.mean(eff[h]) for h in hs]), np.array([np.mean(lvl[h]) for h in hs])


def main() -> None:
    acc = json.loads((EXP / "accounting_correction" / "results.json").read_text(encoding="utf-8"))
    on_kw = acc["real"]["LCL ToU always-on kW (10th pct)"]["mean"]
    own = A.OWN
    out = {"source": "Arcturus 2.0 (Faruqui, Sergici & Warner 2017), Figure 12",
           "coefficients": COEF, "residual_se": RESID_SE, "always_on_kw": on_kw,
           "conditions": {k: {"R": v[0], "tech": v[1], "note": v[2], "y_point": y_point(v[0], v[1]),
                              "y_fit_ci95": [y_point(v[0], v[1]) - 1.96 * y_fit_se(v[0], v[1]), y_point(v[0], v[1]) + 1.96 * y_fit_se(v[0], v[1])],
                              "y_pred_band95": [y_point(v[0], v[1]) - 1.96 * np.hypot(y_fit_se(v[0], v[1]), RESID_SE) if v[0] else 0.0,
                                                y_point(v[0], v[1]) + 1.96 * np.hypot(y_fit_se(v[0], v[1]), RESID_SE) if v[0] else 0.0]}
                          for k, v in CONDITIONS.items()},
           "rows": {}}

    # ---------------- EX5
    m1, m2, _ = A.ex5()
    T7, DO = EXP / "T7" / "jobs", EXP / "T7" / "display_only" / "jobs"
    houses5 = sorted(m1.by_house, key=lambda h: int(h.split("-")[1]))
    base5 = {"M1": [], "M2": []}
    for h in houses5:
        ds = sorted(p.name.split("__")[2] for p in T7.iterdir() if p.name.startswith(f"M1__{h}__"))
        nd = next(d for d in ds if d not in A.ISEV)
        base5["M1"].append(device_window(T7 / f"M1__{h}__{nd}", A.W_EVE))
        base5["M2"].append(device_window(DO / f"M2__{h}__{nd}", A.W_EVE))
    ev_dates = sorted({next(d for d in sorted(p.name.split("__")[2] for p in T7.iterdir() if p.name.startswith(f"M1__{h}__")) if d in A.ISEV) for h in houses5})
    lcl5_eff, lcl5_lvl, _ = A.ex5_real("ToU", ev_dates)
    on3 = on_kw * 3
    for name, eff, key in (("EX5 display + money tight (M1)", m1, "M1"), ("EX5 display only (M2)", m2, "M2")):
        raw_base = [level(d) for d in base5[key]]
        cor_base = [level(d, own, on3) for d in base5[key]]
        out["rows"][name] = {
            "agenthome_raw": boot(eff.per_house()),
            "agenthome_corrected": acc["effects"]["EX5 display + money (M1)" if key == "M1" else "EX5 display only (M2)"],
            "agenthome_raw_pct": float(np.mean(eff.per_house()) / np.mean(raw_base)),
            "arcturus_on_agenthome_raw": predict(name, raw_base),
            "arcturus_on_agenthome_corrected": predict(name, cor_base),
            "lcl_observed": boot(lcl5_eff), "lcl_observed_pct": float(lcl5_eff.mean() / lcl5_lvl.mean()),
            "arcturus_on_lcl": predict(name, lcl5_lvl),
        }

    # ---------------- EX6
    arms6, pairs6, a6 = A.ex6()
    J6 = EXP / "T10" / "jobs"
    lcl6_eff, lcl6_lvl = ex6_lcl(pairs6, a6)
    base6 = {c: defaultdict(list) for c in ("I1", "I2", "I3")}
    for p in pairs6:
        win = slice(p["start_slot"], p["end_slot"])
        hours = (p["end_slot"] - p["start_slot"]) / 2
        for c in base6:
            a, b = J6 / f"{c}__{p['houseId']}__{p['event']}", J6 / f"{c}__{p['houseId']}__{p['normal']}"
            if (a / "summary.json").exists() and (b / "summary.json").exists():
                d = device_window(b, win)
                base6[c][p["houseId"]].append((level(d), level(d, own, on_kw * hours)))
    for name, c in (("EX6 standard (I1)", "I1"), ("EX6 stronger (I3)", "I3"), ("EX6 stronger, stated 5x (I3)", "I3"), ("EX6 placebo (I2)", "I2")):
        hs = sorted(base6[c])
        raw_base = [np.mean([x[0] for x in base6[c][h]]) for h in hs]
        cor_base = [np.mean([x[1] for x in base6[c][h]]) for h in hs]
        key = {"I1": "EX6 standard (I1)", "I2": "EX6 placebo (I2)", "I3": "EX6 stronger (I3)"}[c]
        out["rows"][name] = {
            "agenthome_raw": boot(arms6[c].per_house()), "agenthome_corrected": acc["effects"][key],
            "agenthome_raw_pct": float(np.mean(arms6[c].per_house()) / np.mean(raw_base)),
            "arcturus_on_agenthome_raw": predict(name, raw_base),
            "arcturus_on_agenthome_corrected": predict(name, cor_base),
            "lcl_observed": boot(lcl6_eff), "lcl_observed_pct": float(lcl6_eff.mean() / lcl6_lvl.mean()),
            "arcturus_on_lcl": predict(name, lcl6_lvl),
        }

    # ---------------- EX7（无实测对照）
    arms7, lv7 = A.ex7()
    raw_base = [level(d) for d in lv7["P1C"]]
    cor_base = [level(d, own, on3) for d in lv7["P1C"]]
    for name, c, key in (("EX7 appeal", "P1A", "EX7 appeal - control"), ("EX7 high price (3x)", "P1P", "EX7 price - control"),
                         ("EX7 reward (PTR)", "P1R", "EX7 reward - control")):
        out["rows"][name] = {
            "agenthome_raw": boot(arms7[c].per_house()), "agenthome_corrected": acc["effects"][key],
            "agenthome_raw_pct": float(np.mean(arms7[c].per_house()) / np.mean(raw_base)),
            "arcturus_on_agenthome_raw": predict(name, raw_base),
            "arcturus_on_agenthome_corrected": predict(name, cor_base),
        }

    (HERE / "results.json").write_text(json.dumps(out, indent=1, default=float, ensure_ascii=False) + "\n", encoding="utf-8")
    write_md(out)


def f(x, d=2):
    return f"{x:+.{d}f}"


def ci(c, d=2):
    return f"[{c[0]:+.{d}f}, {c[1]:+.{d}f}]"


def write_md(o: dict) -> None:
    L = ["# 价格弹性基线（Arcturus 2.0）结果", "",
         "由 `elasticity_baseline.py` 生成。负值表示窗口用电下降。区间：按户重抽 2,000 次，同时抽取回归系数（系数按独立正态处理）。", "",
         "## 1. 模型给出的峰时变化比例", "",
         "| 条件 | 价格比 R | 使能技术 | 预测变化 | 系数 95% 区间 | 单个试点 95% 预测带 | 说明 |", "|---|---:|:-:|---:|---|---|---|"]
    for k, v in o["conditions"].items():
        R = "—" if v["R"] is None else f"{v['R']:.2f}"
        L.append(f"| {k} | {R} | {v['tech']} | {100 * v['y_point']:+.1f}% | {100 * v['y_fit_ci95'][0]:+.1f}% 至 {100 * v['y_fit_ci95'][1]:+.1f}% | "
                 f"{100 * v['y_pred_band95'][0]:+.1f}% 至 {100 * v['y_pred_band95'][1]:+.1f}% | {v['note']} |")
    L += ["", "## 2. 有实测对照的实验（EX5、EX6）：窗口用电变化，kWh/户", "",
          "| 条件 | LCL 实测 | 弹性模型（LCL 基准） | AgentHome 原始 | AgentHome 校正 | 弹性模型（AgentHome 原始基准） | 弹性模型（AgentHome 校正基准） |",
          "|---|---|---|---|---|---|---|"]
    for k, r in o["rows"].items():
        if "lcl_observed" not in r:
            continue
        if "placebo" in k:  # 真实家庭没有收到安慰剂信息，LCL 列不适用
            L.append(f"| {k} | 不适用 | 不适用 | {f(r['agenthome_raw']['mean'])} {ci(r['agenthome_raw']['ci95'])} | {f(r['agenthome_corrected']['corrected'])} {ci(r['agenthome_corrected']['corrected_ci95'])} | "
                     f"{f(r['arcturus_on_agenthome_raw']['pred_kwh'])} | {f(r['arcturus_on_agenthome_corrected']['pred_kwh'])} |")
            continue
        L.append(f"| {k} | {f(r['lcl_observed']['mean'])} {ci(r['lcl_observed']['ci95'])} | {f(r['arcturus_on_lcl']['pred_kwh'])} {ci(r['arcturus_on_lcl']['ci95'])} | "
                 f"{f(r['agenthome_raw']['mean'])} {ci(r['agenthome_raw']['ci95'])} | {f(r['agenthome_corrected']['corrected'])} {ci(r['agenthome_corrected']['corrected_ci95'])} | "
                 f"{f(r['arcturus_on_agenthome_raw']['pred_kwh'])} {ci(r['arcturus_on_agenthome_raw']['ci95'])} | {f(r['arcturus_on_agenthome_corrected']['pred_kwh'])} {ci(r['arcturus_on_agenthome_corrected']['ci95'])} |")
    L += ["", "百分比口径（窗口变化 / 普通日窗口用电）：", "",
          "| 条件 | LCL 实测 | 弹性模型 | AgentHome 原始 |", "|---|---:|---:|---:|"]
    for k, r in o["rows"].items():
        if "lcl_observed" not in r:
            continue
        if "placebo" in k:
            L.append(f"| {k} | 不适用 | {100 * o['conditions'][k]['y_point']:+.1f}% | {100 * r['agenthome_raw_pct']:+.1f}% |")
            continue
        L.append(f"| {k} | {100 * r['lcl_observed_pct']:+.1f}% | {100 * o['conditions'][k]['y_point']:+.1f}% | {100 * r['agenthome_raw_pct']:+.1f}% |")
    L += ["", "基准窗口用电（kWh/户）：", "", "| 条件 | LCL 普通日 | AgentHome 原始 | AgentHome 校正 |", "|---|---:|---:|---:|"]
    for k, r in o["rows"].items():
        lcl = f"{r['arcturus_on_lcl']['base_kwh']:.2f}" if "arcturus_on_lcl" in r and "placebo" not in k else "—"
        L.append(f"| {k} | {lcl} | {r['arcturus_on_agenthome_raw']['base_kwh']:.2f} | {r['arcturus_on_agenthome_corrected']['base_kwh']:.2f} |")
    L += ["", "## 3. 政策工具比较（EX7，无实测对照）：17:00–20:00 用电相对对照组，kWh/户", "",
          "| 工具 | AgentHome 原始 | AgentHome 校正 | 弹性模型（原始基准） | 弹性模型（校正基准） |", "|---|---|---|---|---|"]
    for k, r in o["rows"].items():
        if not k.startswith("EX7"):
            continue
        L.append(f"| {k} | {f(r['agenthome_raw']['mean'])} {ci(r['agenthome_raw']['ci95'])} | {f(r['agenthome_corrected']['corrected'])} {ci(r['agenthome_corrected']['corrected_ci95'])} | "
                 f"{f(r['arcturus_on_agenthome_raw']['pred_kwh'])} {ci(r['arcturus_on_agenthome_raw']['ci95'])} | {f(r['arcturus_on_agenthome_corrected']['pred_kwh'])} {ci(r['arcturus_on_agenthome_corrected']['ci95'])} |")
    (HERE / "RESULTS.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    main()
