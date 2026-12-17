"""EX5 新条件：显示屏开启、删掉"手头紧"一句（M2），与原 EX5（M1，含该句）同户同日比较。

估计量与 t6t7_eval.t7 相同：17:00–20:00 窗口，每户（事件日 − 普通日），按户 bootstrap 2,000 次。
    PYTHONPATH=. .venv/Scripts/python.exe <this file>    (在 GridHome/analysis 下运行)
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from eval import events_eval as E
from eval import exp_eval as X
from eval import refdata as R
from eval.t6t7_eval import WINDOW_T7, _starts_in

HERE = Path(__file__).resolve().parent
NEW = HERE / "jobs"
ORIG = HERE.parent / "jobs"
MONEY = "Money is tight"
METER_LINE = "The kitchen has a smart meter display"


def ok(d: Path) -> bool:
    f = d / "summary.json"
    if not f.exists():
        return False
    s = json.loads(f.read_text(encoding="utf-8"))
    return bool(s.get("valid") and s.get("replay"))


def system_prompt(d: Path) -> str:
    with (d / "llm.jsonl").open(encoding="utf-8") as fh:
        first = json.loads(next(fh))
    return "\n".join(str(m.get("content") or "") for m in first["messages"] if m.get("role") == "system")


def main() -> None:
    design = json.loads((HERE / "design.json").read_text(encoding="utf-8"))
    ev_dates = set(pd.read_csv(R.PROCESSED / "lcl_price_events.csv").date)
    houses = sorted({j["houseId"] for j in design}, key=lambda h: int(h.split("-")[1]))
    prompt_issues = []
    res = {k: [] for k in ("m2_en", "m1_en", "m2_minus_m1", "m2_eo", "m2_before", "m1_before", "m2_daily", "m1_daily")}
    starts = {"M2_E": [], "M1_E": []}
    for h in houses:
        dates = [j["date"] for j in design if j["houseId"] == h]
        e = next(d for d in dates if d in ev_dates)
        n = next(d for d in dates if d not in ev_dates)
        new_e, new_n = NEW / f"M2__{h}__{e}", NEW / f"M2__{h}__{n}"
        old_e, old_n, old_o = ORIG / f"M1__{h}__{e}", ORIG / f"M1__{h}__{n}", ORIG / f"Ours__{h}__{e}"
        for d in (new_e, new_n):
            if ok(d):
                sp = system_prompt(d)
                if MONEY in sp or METER_LINE not in sp:
                    prompt_issues.append(d.name)
        have_new = ok(new_e) and ok(new_n) and new_e.name not in prompt_issues and new_n.name not in prompt_issues
        have_old = ok(old_e) and ok(old_n)
        half = lambda d: X.sim_house_day(d)["half"]
        if have_new:
            a, b = half(new_e), half(new_n)
            res["m2_en"].append(float(a[WINDOW_T7].sum() - b[WINDOW_T7].sum()))
            res["m2_before"].append(float(a[E.slots(14, 17)].sum() - b[E.slots(14, 17)].sum()))
            res["m2_daily"].append(float(a.sum() - b.sum()))
            starts["M2_E"].append(_starts_in(new_e, 17 * 60, 20 * 60))
            if ok(old_o):
                res["m2_eo"].append(float(a[WINDOW_T7].sum() - half(old_o)[WINDOW_T7].sum()))
        if have_old:
            a, b = half(old_e), half(old_n)
            res["m1_en"].append(float(a[WINDOW_T7].sum() - b[WINDOW_T7].sum()))
            res["m1_before"].append(float(a[E.slots(14, 17)].sum() - b[E.slots(14, 17)].sum()))
            res["m1_daily"].append(float(a.sum() - b.sum()))
            starts["M1_E"].append(_starts_in(old_e, 17 * 60, 20 * 60))
        if have_new and have_old:
            res["m2_minus_m1"].append(res["m2_en"][-1] - res["m1_en"][-1])
    out = {k: E.boot_mean(v) for k, v in res.items()}
    out["starts_in_window_mean"] = {k: (float(np.mean(v)) if v else None) for k, v in starts.items()}
    out["prompt_issues"] = prompt_issues
    out["verified_new_runs"] = sum(ok(NEW / j["id"]) for j in design)
    (HERE / "results.json").write_text(json.dumps(out, indent=1, default=float), encoding="utf-8")
    for k in res:
        b = out[k]
        if b.get("n"):
            print(f"{k:>12}: {b['mean']:+.3f} [{b['ci'][0]:+.3f}, {b['ci'][1]:+.3f}] n={b['n']}")
    print("starts", out["starts_in_window_mean"], "prompt issues", prompt_issues)


if __name__ == "__main__":
    main()
