"""T14 between-arm contrasts and a leave-one-household-out check (04 §3).

Reads the same household-days as policy_eval.py and writes T14/CONTRASTS.json:
paired differences between treatment arms (price - appeal, reward - appeal,
price - reward) and every arm - control contrast with each household left out
in turn, so the paper can state whether the ranking rests on one household.
"""
from __future__ import annotations

import json

import numpy as np

from policy_eval import LABEL, T14, boot_ci, load

PAIRS = [("P1P", "P1A"), ("P1R", "P1A"), ("P1P", "P1R"),
         ("P1A", "P1C"), ("P1P", "P1C"), ("P1R", "P1C")]


def contrast(rows: dict, houses: list[str], a: str, b: str, k: str = "window") -> dict:
    x = np.array([rows[(h, a)][k] - rows[(h, b)][k] for h in houses
                  if (h, a) in rows and (h, b) in rows], dtype=float)
    return {"mean_diff": float(x.mean()), "ci": boot_ci(x), "n": int(len(x)),
            "negative_households": int((x < 0).sum())}


def main() -> None:
    rows = load()
    houses = sorted({h for (h, c) in rows if c == "P1C"})
    out: dict = {"n_houses": len(houses), "window": {}, "leave_one_out": {}}
    for a, b in PAIRS:
        out["window"][f"{a}-{b}"] = {"label": f"{LABEL[a]} - {LABEL[b]}", **contrast(rows, houses, a, b)}
    for drop in houses:
        keep = [h for h in houses if h != drop]
        arms = {arm: float(np.mean([rows[(h, arm)]["window"] - rows[(h, "P1C")]["window"] for h in keep]))
                for arm in ("P1A", "P1P", "P1R")}
        out["leave_one_out"][drop] = {
            "arm_minus_control": arms,
            "ranking": sorted(arms, key=arms.get),
            "price_minus_appeal": contrast(rows, keep, "P1P", "P1A"),
        }
    (T14 / "CONTRASTS.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    L = ["# T14 between-arm contrasts (window 17:00-20:00 kWh)", "",
         f"Paired households: {len(houses)}. Bootstrap 95% CI over households (2,000 draws, seed 20241124).", "",
         "| Contrast | Mean diff | 95% CI | Households lower |", "|---|---:|---|---:|"]
    for v in out["window"].values():
        L.append(f"| {v['label']} | {v['mean_diff']:+.3f} | [{v['ci'][0]:+.3f}, {v['ci'][1]:+.3f}] | "
                 f"{v['negative_households']}/{v['n']} |")
    L += ["", "## Leave one household out", "",
          "| Dropped | appeal | 3x price | reward | Ranking | price - appeal [95% CI] |",
          "|---|---:|---:|---:|---|---|"]
    for h, v in out["leave_one_out"].items():
        a, pa = v["arm_minus_control"], v["price_minus_appeal"]
        L.append(f"| {h} | {a['P1A']:+.2f} | {a['P1P']:+.2f} | {a['P1R']:+.2f} | "
                 f"{' < '.join(LABEL[x] for x in v['ranking'])} | "
                 f"{pa['mean_diff']:+.2f} [{pa['ci'][0]:+.2f}, {pa['ci'][1]:+.2f}] |")
    (T14 / "CONTRASTS.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    for k, v in out["window"].items():
        print(f"{v['label']:>20}: {v['mean_diff']:+.3f} [{v['ci'][0]:+.3f}, {v['ci'][1]:+.3f}] "
              f"neg {v['negative_households']}/{v['n']}")
    for h, v in out["leave_one_out"].items():
        pa = v["price_minus_appeal"]
        print(f"drop {h}: rank {[LABEL[a] for a in v['ranking']]}  "
              f"{ {LABEL[a]: round(x, 2) for a, x in v['arm_minus_control'].items()} }  "
              f"price-appeal {pa['mean_diff']:+.2f} [{pa['ci'][0]:+.2f}, {pa['ci'][1]:+.2f}]")


if __name__ == "__main__":
    main()
