"""计算成本表：每个论文实验的模型调用次数、token、费用与耗时（读取各户日 summary.json）。
只读 experiments/exp、tmp/EX15-holiday-prompt 与 runs/friction_F；只写本文件夹。
    python ../runs/exp/cost/compute.py   （在 GridHome/analysis 下，或任意位置）
"""
import json
import statistics as S
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXP = HERE.parent
DD = EXP.parent  # experiments
EXPS = [("EX1", "Public holiday", [EXP / "T1" / "jobs"]),
        ("EX2", "Stay-at-home", [EXP / "T4" / "jobs"]),
        ("EX3", "Holiday robustness", [EXP / "T5" / "jobs"]),
        ("EX4", "Ash cloud", [EXP / "T8" / "jobs"]),
        ("EX5", "Price with feedback", [EXP / "T7" / "jobs", EXP / "T7" / "display_only" / "jobs"]),
        ("EX6", "Price message", [EXP / "T10" / "jobs"]),
        ("EX7", "Policy instruments", [EXP / "T14" / "jobs"]),
        ("EX8", "Ordinary-day control", [EXP / "T9" / "jobs"]),
        ("EX9", "Energy-blindness ablation", [EXP / "T11" / "jobs"]),
        ("EX10", "REFIT ordinary days", [EXP / "T12" / "jobs"]),
        ("EX11", "One-shot schedule", [EXP / "T13" / "jobs"]),
        ("EX12", "Holiday name (new arms)", [DD / "EX15-holiday-prompt" / "output" / "T1" / "jobs"]),
        ("EX13", "Notice exposure", [EXP.parent / "friction_F" / "EX7-F" / "output" / "T14" / "jobs"])]


def rows(dirs):
    out = []
    for d in dirs:
        if not d.exists():
            continue
        for j in sorted(d.iterdir()):
            f = j / "summary.json"
            if f.exists():
                s = json.loads(f.read_text(encoding="utf-8"))
                if s.get("valid"):
                    s["_llm_people"] = sum(1 for p in s.get("people", []) if isinstance(p, dict) and p.get("kind", "llm") == "llm") or len(s.get("people", []))
                    out.append(s)
    return out


def main():
    res, allr = {}, []
    for ex, name, dirs in EXPS:
        r = rows(dirs)
        if not r:
            res[ex] = {"name": name, "n": 0}
            continue
        allr += r
        g = lambda k: [float(x.get(k, 0) or 0) for x in r]
        res[ex] = {"name": name, "n": len(r),
                   "calls_median": S.median(g("calls")), "calls_mean": S.mean(g("calls")), "failed_calls": sum(g("failedCalls")),
                   "tokens_median": S.median(g("tokens")), "tokens_total": sum(g("tokens")),
                   "list_usd_per_day_mean": S.mean(g("listCostUsd")), "list_usd_total": sum(g("listCostUsd")),
                   "allowance_usd_total": sum(g("allowanceUsd")),
                   "minutes_median": S.median(g("seconds")) / 60, "hours_total": sum(g("seconds")) / 3600,
                   "has_cost_fields": all("listCostUsd" in x for x in r), "has_seconds": all("seconds" in x for x in r)}
    g = lambda k: [float(x.get(k, 0) or 0) for x in allr]
    res["ALL"] = {"name": "All", "n": len(allr), "calls_median": S.median(g("calls")), "calls_mean": S.mean(g("calls")),
                  "failed_calls": sum(g("failedCalls")), "tokens_median": S.median(g("tokens")), "tokens_total": sum(g("tokens")),
                  "list_usd_per_day_mean": S.mean(g("listCostUsd")), "list_usd_total": sum(g("listCostUsd")),
                  "allowance_usd_total": sum(g("allowanceUsd")), "minutes_median": S.median(g("seconds")) / 60,
                  "hours_total": sum(g("seconds")) / 3600}
    by_size = {}
    for x in allr:
        by_size.setdefault(len(x.get("people", [])), []).append(x)
    res["by_household_size"] = {str(k): {"n": len(v), "calls_median": S.median([x["calls"] for x in v]),
                                         "tokens_median": S.median([x["tokens"] for x in v]),
                                         "list_usd_mean": S.mean([x.get("listCostUsd", 0) for x in v]),
                                         "minutes_median": S.median([x.get("seconds", 0) for x in v]) / 60}
                                for k, v in sorted(by_size.items())}
    (HERE / "results.json").write_text(json.dumps(res, indent=1), encoding="utf-8")
    L = ["# 计算成本（有效户日）", "", "费用为 OpenCode 报告的按标价计费（list cost）与实际扣除额度（allowance），美元。耗时为单个户日从开始到结束的墙钟时间（多户并行运行）。", "",
         "| 实验 | 户日 | 调用 中位/均值 | 失败调用 | token 中位 | token 合计 | 标价 $/户日 | 标价合计 $ | 额度合计 $ | 耗时中位 min | 耗时合计 h |",
         "|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for ex, v in res.items():
        if ex == "by_household_size" or not v.get("n"):
            continue
        L.append(f"| {ex} {v['name']} | {v['n']} | {v['calls_median']:.0f} / {v['calls_mean']:.1f} | {v['failed_calls']:.0f} | {v['tokens_median']:,.0f} | {v['tokens_total']/1e6:.1f} M | "
                 f"{v['list_usd_per_day_mean']:.3f} | {v['list_usd_total']:.2f} | {v['allowance_usd_total']:.2f} | {v['minutes_median']:.0f} | {v['hours_total']:.0f} |")
    L += ["", "按家庭人数：", "", "| 人数 | 户日 | 调用中位 | token 中位 | 标价 $/户日 | 耗时中位 min |", "|---:|---:|---:|---:|---:|---:|"]
    for k, v in res["by_household_size"].items():
        L.append(f"| {k} | {v['n']} | {v['calls_median']:.0f} | {v['tokens_median']:,.0f} | {v['list_usd_mean']:.3f} | {v['minutes_median']:.0f} |")
    (HERE / "REPORT.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print("\n".join(L))
    print({ex: (v.get("has_cost_fields"), v.get("has_seconds")) for ex, v in res.items() if isinstance(v, dict) and "has_cost_fields" in v})


main()
