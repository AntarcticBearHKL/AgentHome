"""T2, T3 and T6 are not in the paper; the analyses must work without their runs."""
import json

from common import EXPERIMENTS
from eval import explore_events, t6t7_eval


def _effect(mean: float, p: float) -> dict:
    return {"n": 24, "mean": mean, "p_lt0": p, "p_gt0": 1 - p}


def test_t7_verdicts_without_t6():
    r7 = {"H7a_window": {"sim": _effect(-0.4, 0.0), "real": _effect(-0.1, 0.0)}, "H7b_window": {"sim": _effect(-1.8, 0.0)}}
    v = t6t7_eval.verdicts(None, r7)
    assert set(v) == {"H7a", "H7b"}
    assert all(x["holds"] for x in v.values())
    r6 = {"H6_daytime": {"sim": _effect(0.02, 0.532), "real": _effect(0.26, 1.0)}}
    assert set(t6t7_eval.verdicts(r6, r7)) == {"H6", "H7a", "H7b"}


def test_direction_table_without_t2_t3():
    ev = json.loads((EXPERIMENTS / "EVENTS.json").read_text(encoding="utf-8"))
    ex = json.loads((EXPERIMENTS / "EVENTS_explore.json").read_text(encoding="utf-8"))
    ev = {k: v for k, v in ev.items() if k not in ("T2", "T3")}
    rows = explore_events.direction_table(ev, ex["holiday_mechanism"], ex["stayhome_by_employment"])["rows"]
    assert rows and not {"T2", "T3"} & {r["group"] for r in rows}
