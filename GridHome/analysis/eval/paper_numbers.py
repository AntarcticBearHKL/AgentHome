"""Numbers quoted in the paper that no other analysis writes: validity per experiment,
wake triggers (Table "What wakes an agent"), and model calls per household-day.

    PYTHONPATH=. .venv/Scripts/python.exe -m eval.paper_numbers
"""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import numpy as np

from eval import exp_eval as X

EVENT_EXPS = ["T1", "T4", "T5"]   # events reported in the paper (T2, T3 dropped)
FOLLOW_UPS = ["T7", "T8", "T14"]


def _summaries(exp: str) -> list[tuple[Path, dict]]:
    root = X.exp_dir(exp) / "jobs"
    if not root.exists():
        return []
    out = []
    for d in sorted(root.iterdir()):
        f = d / "summary.json"
        if f.exists():
            out.append((d, json.loads(f.read_text(encoding="utf-8"))))
    return out


def validity(exps: list[str]) -> dict:
    res = {}
    for e in exps:
        s = _summaries(e)
        if s:
            res[e] = {"days": len(s), "valid": sum(bool(x.get("valid")) for _, x in s),
                      "excluded": [{"id": x["id"], "reasons": x.get("reasons", [])} for _, x in s if not x.get("valid")]}
    return res


def first_reason(reason: str) -> str:
    """A wake with several simultaneous reasons is counted under the first."""
    return reason.split("+")[0].split(":")[0]


def wakes(exps: list[str]) -> dict:
    counts: Counter[str] = Counter()
    per_person: list[int] = []
    for e in exps:
        for d, s in _summaries(e):
            if not s.get("valid"):
                continue
            cfg = X.config(d)
            llm = {p["id"] for p in cfg["people"] if p.get("age", 0) >= 12}
            mine: Counter[str] = Counter()
            for ev in X.read_jsonl(d / "events.jsonl"):
                if ev.get("type") == "wake" and (ev.get("payload") or {}).get("personId") in llm:
                    mine[ev["payload"]["personId"]] += 1
                    counts[first_reason(str(ev["payload"].get("reason", "")))] += 1
            per_person += [mine[p] for p in llm]
    total = sum(counts.values())
    if not total:
        return {}
    q1, med, q3 = np.percentile(per_person, [25, 50, 75])
    return {"wakes": total, "person_days": len(per_person), "median": float(med), "iqr": [float(q1), float(q3)],
            "share_percent": {k: round(100 * v / total, 1) for k, v in counts.most_common()}}


def calls(exps: list[str]) -> dict:
    rows = [s for e in exps for _, s in _summaries(e) if s.get("valid")]
    if not rows:
        return {}
    by_size: dict[int, list[int]] = {}
    for s in rows:
        by_size.setdefault(len(s.get("people", [])), []).append(int(s.get("calls", 0)))
    return {"median_calls": float(np.median([s["calls"] for s in rows])),
            "median_tokens": float(np.median([s["tokens"] for s in rows])),
            "median_calls_by_household_size": {str(k): float(np.median(v)) for k, v in sorted(by_size.items())}}


def main() -> dict:
    out = {"validity": validity(EVENT_EXPS + FOLLOW_UPS), "wakes": wakes(EVENT_EXPS), "calls": calls(EVENT_EXPS)}
    (X.EXP / "PAPER_NUMBERS.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    return out


if __name__ == "__main__":
    r = main()
    print(json.dumps({"wakes": r["wakes"].get("share_percent"), "calls": r["calls"]}, indent=1))
