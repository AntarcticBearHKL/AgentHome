import json

from eval import outings as V


def _write(d, events, acts):
    (d / "events.jsonl").write_text("\n".join(json.dumps(e) for e in events) + "\n")
    (d / "activity.jsonl").write_text("\n".join(json.dumps(a) for a in acts) + "\n")


def test_outings_are_split_by_the_purpose_of_the_last_go_out(tmp_path):
    ev = [
        {"t": 100, "type": "action", "personId": "p1", "ok": True, "payload": {"action": {"type": "go_out", "purpose": "work"}}},
        {"t": 700, "type": "action", "personId": "p1", "ok": True, "payload": {"action": {"type": "go_out", "purpose": "shopping"}}},
        {"t": 900, "type": "action", "personId": "p1", "ok": False, "payload": {"action": {"type": "go_out", "purpose": "walk"}}},
    ]
    acts = [
        {"personId": "p1", "activity": "out", "start": 100, "end": 600},
        {"personId": "p1", "activity": "out", "start": 700, "end": 760},
        {"personId": "p1", "activity": "work_or_study_at_home", "start": 800, "end": 830},
    ]
    _write(tmp_path, ev, acts)
    m = V.outing_minutes(tmp_path)["p1"]
    assert m == {"work_trips": 500.0, "other_outings": 60.0, "work_at_home": 30.0}

