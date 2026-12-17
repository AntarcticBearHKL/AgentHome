"""Shared outing minutes used by the planned-outings experiment (paper X10)."""
from __future__ import annotations

import re
from collections import defaultdict
from pathlib import Path

import numpy as np

from eval import exp_eval as X

WORK = re.compile(r"work|school|office|job|shift|commute", re.I)
EMPLOYED = {"full_time", "part_time"}


def outing_minutes(d: Path) -> dict[str, dict[str, float]]:
    """Per person: minutes out for work or school, out for anything else, and working at home."""
    goes = defaultdict(list)
    for e in X.read_jsonl(d / "events.jsonl"):
        p = e.get("payload") or {}
        a = p.get("action") or {}
        if e.get("type") == "action" and a.get("type") == "go_out" and e.get("ok") is not False and e.get("personId"):
            goes[e["personId"]].append((int(e.get("t", 0)), str(a.get("purpose", ""))))
    out: dict[str, dict[str, float]] = defaultdict(lambda: {"work_trips": 0.0, "other_outings": 0.0, "work_at_home": 0.0})
    for r in X.read_jsonl(d / "activity.jsonl"):
        pid, start, end = r["personId"], max(0, int(r["start"])), min(1440, int(r["end"]))
        minutes = max(0, end - start)
        if r["activity"] == "work_or_study_at_home":
            out[pid]["work_at_home"] += minutes
        elif r["activity"] == "out":
            before = [purpose for t, purpose in sorted(goes[pid]) if t <= start]
            purpose = before[-1] if before else ""
            out[pid]["work_trips" if WORK.search(purpose) else "other_outings"] += minutes
    return out


def members(d: Path) -> dict[str, bool]:
    """LLM members aged 16 or over -> employed?"""
    cfg = X.config(d)
    return {p["id"]: p.get("employment") in EMPLOYED for p in cfg["people"] if p.get("age", 0) >= 16}


def household_means(d: Path) -> dict[str, dict[str, float]]:
    mins, who = outing_minutes(d), members(d)
    res = {}
    for group, keep in (("employed", lambda e: e), ("all", lambda e: True)):
        ids = [pid for pid, emp in who.items() if keep(emp)]
        if ids:
            res[group] = {k: float(np.mean([mins[pid][k] for pid in ids])) for k in ("work_trips", "other_outings", "work_at_home")}
    return res
