"""T13: a small, descriptive comparison of one-shot schedules with ReAct.

T13 is not an inferential experiment.  Ten holiday days are enough to show the
failure mode: the one-shot plan is written once, so a wrong assumption about
food, dishes or laundry is not repaired and the corresponding actions simply
drop out of the executed sequence.

    PYTHONPATH=. .venv/Scripts/python.exe -m eval.t13_eval
"""
from __future__ import annotations

import json
from collections import Counter, defaultdict
from pathlib import Path

from eval import exp_eval as X


def _plan(d: Path) -> dict[str, list[dict]] | None:
    for rec in X.read_jsonl(d / "llm.jsonl"):
        text = str((rec.get("response") or {}).get("content") or "").strip()
        text = text.removeprefix("```json").removesuffix("```").strip()
        try:
            obj = json.loads(text)
        except Exception:
            continue
        if isinstance(obj, dict) and obj and all(isinstance(v, list) for v in obj.values()):
            return obj
    return None


def _activity(d: Path) -> dict:
    rows = X.read_jsonl(d / "activity.jsonl")
    minutes: Counter[str] = Counter()
    for r in rows:
        minutes[str(r["activity"])] += max(0, int(r["end"]) - int(r["start"]))
    total = sum(minutes.values()) or 1
    events = X.read_jsonl(d / "events.jsonl")
    devices = sorted({
        str((e.get("payload") or {}).get("objectId"))
        for e in events
        if e.get("type") == "device_start" and (e.get("payload") or {}).get("objectId")
    })
    return {
        "minutes": dict(sorted(minutes.items(), key=lambda kv: -kv[1])),
        "shares": {k: round(v / total, 3) for k, v in sorted(minutes.items(), key=lambda kv: -kv[1])},
        "other_minutes": int(minutes.get("other", 0)),
        "devices": devices,
    }


def _case(d: Path) -> dict:
    s = X.summary(d)
    plan = _plan(d)
    planned = sum(len(v) for v in plan.values()) if plan else None
    dropped = [
        str((e.get("payload") or {}).get("intent") or "")
        for e in X.read_jsonl(d / "events.jsonl")
        if e.get("type") == "dropped"
    ]
    arm, rid = str(s["pairOf"]).split("/", 1)
    react_dir = X.exp_dir(arm) / "jobs" / rid
    one = _activity(d)
    react = _activity(react_dir) if (react_dir / "summary.json").exists() else {}
    return {
        "house": s["houseId"],
        "date": s["date"],
        "planned": planned,
        "dropped": len(dropped),
        "executed": (planned - len(dropped)) if planned is not None else None,
        "dropped_reasons": dropped,
        "oneshot": one,
        "react": react,
    }


def main() -> dict:
    cases = [_case(d) for d in X.jobs("T13", "OneShot")]
    planned = sum(int(c["planned"] or 0) for c in cases)
    dropped = sum(int(c["dropped"] or 0) for c in cases)
    other_one = [c["oneshot"]["other_minutes"] for c in cases]
    other_react = [c["react"].get("other_minutes", 0) for c in cases if c["react"]]
    out = {
        "T13": {
            "note": "descriptive only; no estimate or confidence interval",
            "n": len(cases),
            "planned_actions": planned,
            "dropped_actions": dropped,
            "drop_rate": round(dropped / planned, 3) if planned else None,
            "mean_other_minutes": {
                "oneshot": round(sum(other_one) / len(other_one), 1) if other_one else None,
                "react": round(sum(other_react) / len(other_react), 1) if other_react else None,
            },
            "cases": cases,
        },
        "verdicts": {},
    }
    (X.EXP / "T13.json").write_text(json.dumps(out, indent=1, default=float), encoding="utf-8")
    return out


if __name__ == "__main__":
    print(json.dumps(main()["T13"], indent=1, default=float))
