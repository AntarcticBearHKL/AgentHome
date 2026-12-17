"""H2/D-74: merge walking into the next activity for 16-class indicators."""
from __future__ import annotations

from typing import Iterable


def merge_walking(rows: Iterable[dict]) -> tuple[list[dict], dict[str, int]]:
    by_person: dict[str, list[dict]] = {}
    for row in rows:
        by_person.setdefault(row["personId"], []).append(dict(row))
    out: list[dict] = []
    walking: dict[str, int] = {}
    for person_id, items in by_person.items():
        items.sort(key=lambda r: r["start"])
        merged: list[dict] = []
        pending = None
        for row in items:
            if row["activity"] == "walking":
                walking[person_id] = walking.get(person_id, 0) + (row["end"] - row["start"])
                if pending:
                    pending["end"] = row["end"]
                else:
                    pending = dict(row)
                continue
            if pending:
                merged.append({**row, "start": pending["start"]})
                pending = None
            else:
                merged.append(dict(row))
        if pending:
            merged.append(pending)
        out.extend(merged)
    out.sort(key=lambda r: (r["start"], r["personId"]))
    return out, walking


def activity_minutes(rows: Iterable[dict], person_id: str) -> dict[str, int]:
    merged, _ = merge_walking(rows)
    out: dict[str, int] = {}
    for row in merged:
        if row["personId"] != person_id or row["activity"] == "walking":
            continue
        out[row["activity"]] = out.get(row["activity"], 0) + (row["end"] - row["start"])
    return out
