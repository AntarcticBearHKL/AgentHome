"""T14 peak-shaving policy: paired household analysis (04 §3).

Reads experiments/exp/T14/jobs/*, writes T14/POLICY.json and T14/POLICY.md.
The 32 household-days are 8 households x 4 arms; every arm is a separate
counterfactual run of the same household-day.
"""
from __future__ import annotations

import json
import os
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.stats import wilcoxon

from common import ROOT

EXP = Path(os.environ["GRIDHOME_EXP_DIR"]) if os.environ.get("GRIDHOME_EXP_DIR") else ROOT / "" / "runs" / "exp"
T14 = EXP / "T14"
WINDOW = range(17 * 60 - 240, 20 * 60 - 240)   # kernel minute 0 = 04:00
REBOUND = range(20 * 60 - 240, 23 * 60 - 240)
ARMS = ["P1C", "P1A", "P1P", "P1R"]
LABEL = {"P1C": "control", "P1A": "appeal", "P1P": "3x price", "P1R": "reward"}
OUTCOMES = ["window", "daily", "rebound"]


def read_jsonl(p: Path) -> list[dict]:
    if not p.exists():
        return []
    return [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines() if x.strip()]


def load() -> dict[tuple[str, str], dict]:
    rows: dict[tuple[str, str], dict] = {}
    for d in sorted((T14 / "jobs").iterdir()) if (T14 / "jobs").exists() else []:
        sf = d / "summary.json"
        if not sf.exists():
            continue
        s = json.loads(sf.read_text(encoding="utf-8"))
        if not s.get("valid"):
            continue
        power = read_jsonl(d / "power_total.jsonl")
        wh = {r["minute"]: r["w"] for r in power}
        kwh = lambda minutes: sum(wh.get(m, 0.0) for m in minutes) / 60 / 1000
        starts = 0
        for e in read_jsonl(d / "events.jsonl"):
            if e.get("type") != "use_result":
                continue
            p = e.get("payload", {})
            if p.get("objectId") in ("washer", "dryer", "dishwasher") and p.get("ok"):
                if p.get("action") in ("start", "on", "run"):
                    starts += 1
        rows[(s["houseId"], s["condition"])] = {
            "window": kwh(WINDOW),
            "daily": kwh(range(1440)),
            "rebound": kwh(REBOUND),
            "starts": starts,
        }
    return rows


def boot_ci(x: np.ndarray, draws: int = 5000, seed: int = 20241124) -> list[float]:
    if len(x) == 0:
        return [float("nan"), float("nan")]
    rng = np.random.default_rng(seed)
    means = [float(rng.choice(x, size=len(x), replace=True).mean()) for _ in range(draws)]
    return [float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))]


def p_value(x: np.ndarray) -> float:
    if len(x) < 2 or np.allclose(x, 0):
        return 1.0
    try:
        return float(wilcoxon(x, alternative="two-sided").pvalue)
    except ValueError:
        return 1.0


def holm(p: dict[str, float]) -> dict[str, float]:
    keys = sorted(p, key=lambda k: p[k])
    m = len(keys)
    out: dict[str, float] = {}
    prev = 0.0
    for i, k in enumerate(keys):
        val = min(1.0, (m - i) * p[k])
        prev = max(prev, val)
        out[k] = prev
    return out


def main() -> None:
    rows = load()
    houses = sorted({h for (h, c) in rows if c == "P1C"})
    result: dict = {"n_houses": len(houses), "arms": {}, "paired": {}, "tests": {}}
    for arm in ARMS:
        vals = [rows[(h, arm)] for h in houses if (h, arm) in rows]
        result["arms"][arm] = {
            "label": LABEL[arm],
            "n": len(vals),
            "window": float(np.mean([v["window"] for v in vals])) if vals else None,
            "daily": float(np.mean([v["daily"] for v in vals])) if vals else None,
            "rebound": float(np.mean([v["rebound"] for v in vals])) if vals else None,
            "starts": float(np.mean([v["starts"] for v in vals])) if vals else None,
        }
    raw_p: dict[str, float] = {}
    for arm in ("P1A", "P1P", "P1R"):
        diffs: dict[str, list[float]] = defaultdict(list)
        for h in houses:
            if (h, "P1C") not in rows or (h, arm) not in rows:
                continue
            for k in OUTCOMES:
                diffs[k].append(rows[(h, arm)][k] - rows[(h, "P1C")][k])
        result["paired"][arm] = {}
        for k in OUTCOMES:
            x = np.array(diffs[k], dtype=float)
            result["paired"][arm][k] = {
                "mean_diff": float(x.mean()) if len(x) else None,
                "ci": boot_ci(x),
                "n": int(len(x)),
            }
            raw_p[f"{arm}:{k}"] = p_value(x)
    ph = holm(raw_p)
    result["tests"] = {
        key: {"p": raw_p[key], "p_holm": ph[key], "holds": bool(ph[key] < 0.05)}
        for key in raw_p
    }
    T14.mkdir(parents=True, exist_ok=True)
    (T14 / "POLICY.json").write_text(json.dumps(result, indent=2, default=float), encoding="utf-8")

    L = ["# T14 peak-shaving policy", "", f"Paired households: {len(houses)} (8 x 4 arms = 32 household-days).", "",
         "| Arm | Window kWh | Daily kWh | 20-23 kWh | Starts |", "|---|---:|---:|---:|---:|"]
    for arm in ARMS:
        a = result["arms"][arm]
        L.append(f"| {LABEL[arm]} | {a['window']:.3f} | {a['daily']:.2f} | {a['rebound']:.2f} | {a['starts']:.2f} |")
    L += ["", "| Contrast | Outcome | Mean diff | 95% CI | p | p-Holm |", "|---|---|---:|---|---:|---:|"]
    for arm in ("P1A", "P1P", "P1R"):
        for k in OUTCOMES:
            d = result["paired"][arm][k]
            t = result["tests"][f"{arm}:{k}"]
            L.append(f"| {LABEL[arm]} - control | {k} | {d['mean_diff']:.3f} | [{d['ci'][0]:.3f}, {d['ci'][1]:.3f}] | {t['p']:.4f} | {t['p_holm']:.4f} |")
    (T14 / "POLICY.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print(json.dumps({"n_houses": len(houses), "arms": {k: v["window"] for k, v in result["arms"].items()},
                      "window_diffs": {k: result["paired"][k]["window"]["mean_diff"] for k in result["paired"]}}, indent=2))


if __name__ == "__main__":
    main()
