import json

from eval import events_eval as E
from eval import t6t7_eval as V


def test_windows_match_the_design():
    # 17:00-20:00 and 08:00-16:00 as half-hour slots of the 04:00 day.
    assert (V.WINDOW_T7.start, V.WINDOW_T7.stop) == (26, 32)
    assert (V.DAYTIME_T6.start, V.DAYTIME_T6.stop) == (8, 24)


def test_verdicts_use_the_predicted_directions_and_holm_over_three():
    pos = {"n": 20, "mean": 0.3, "p_gt0": 0.01, "p_lt0": 0.99}
    neg = {"n": 20, "mean": -0.2, "p_gt0": 0.98, "p_lt0": 0.02}
    real_pos = {"n": 100, "mean": 0.26}
    real_neg = {"n": 100, "mean": -0.3}
    r6 = {"H6_daytime": {"sim": pos, "real": real_pos}}
    r7 = {"H7a_window": {"sim": neg, "real": real_neg}, "H7b_window": {"sim": neg}}
    v = V.verdicts(r6, r7)
    assert v["H6"]["p"] == 0.01 and v["H7a"]["p"] == 0.02
    assert v["H6"]["p_holm"] == E.holm({"H6": 0.01, "H7a": 0.02, "H7b": 0.02})["H6"]
    assert all(x["holds"] for x in v.values())
    r7_wrong = {"H7a_window": {"sim": neg, "real": real_pos}, "H7b_window": {"sim": neg}}
    assert not V.verdicts(r6, r7_wrong)["H7a"]["holds"]


def test_counts_dark_refusals_lights_and_shiftable_starts(tmp_path):
    rows = [
        {"t": 10, "type": "rejected", "ok": False, "reason": "It is too dark in the kitchen to see what you are doing; the light there is off."},
        {"t": 11, "type": "device_start", "payload": {"objectId": "light_kitchen", "deviceClass": "light"}},
        {"t": 17 * 60 - 240 + 5, "type": "device_start", "payload": {"objectId": "washer", "deviceClass": "washer"}},
        {"t": 16 * 60 - 240, "type": "device_start", "payload": {"objectId": "oven", "deviceClass": "oven"}},
    ]
    (tmp_path / "events.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    assert V._dark_refusals(tmp_path) == 1
    assert V._lights_on(tmp_path) == 1
    assert V._starts_in(tmp_path, 17 * 60, 20 * 60) == 1


def test_price_mentions_skip_memory_calls(tmp_path):
    rows = [
        {"key": "p1:10:0", "response": {"content": "The rate is HIGH now, so I will wait."}},
        {"key": "p1:20:1", "response": {"content": "Time for tea."}},
        {"key": "compress:p1:30:2", "response": {"content": "price price"}},
    ]
    (tmp_path / "llm.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    assert V._price_mentions(tmp_path) == (1, 2)
