"""Audit final timelines, physical furniture/device use, stocks and meals.

This checker is deliberately stricter than the simulator's own `validity.json`:
it checks the second entry point, `do(activity)`, against the furniture and
device state as well as `use(...)`.  It can run on one sampled cohort
(sample.json) or on every run package under a root (`--all`).

    python scripts/check_action_days.py <sample_dir> [--archive <run_root>]
    python scripts/check_action_days.py --all [<run_root>]
"""
from __future__ import annotations

import argparse
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # holds GridHome/ and experiments/
SEATED = {"chair": 1, "bed": 2, "desk": 1, "sofa": 3, "table": 6}

# Keep in sync with GridHome/src/kernel/sim.ts ACTIVITY_OBJECT_TYPES.
ACTIVITY_OBJECT_TYPES: dict[str, set[str] | None] = {
    "sleep": {"bed", "sofa"},
    "personal_care": {"shower", "sink", "toilet"},
    "eat": {"table", "chair", "sofa", "bed"},
    "cook": {"hob", "oven", "microwave", "toaster"},
    "kitchen_cleanup": {"sink", "dishwasher"},
    "laundry": {"washer", "dryer", "drying_rack", "table"},
    "watch_tv": {"tv", "sofa", "chair", "bed", "table"},
    "screen_leisure": {"computer", "table", "desk", "sofa", "chair", "bed"},
    "work_or_study_at_home": {"computer", "desk", "table", "chair"},
    "read_or_rest": {"sofa", "chair", "bed", "table", "desk"},
    "socialise_at_home": {"sofa", "chair", "table", "bed"},
    "childcare": {"bed", "sofa", "chair", "table"},
    "cleaning": {"sink", "table", "desk", "chair", "sofa", "bed"},
    "exercise_or_hobby": {"table", "chair", "sofa", "desk"},
    "other": None,
    "out": set(),
}

# Keep in sync with GridHome/src/kernel/sim.ts ACTIVITY_REQUIRED_OBJECT_TYPES.
ACTIVITY_REQUIRED_OBJECT_TYPES: dict[str, set[str]] = {
    "sleep": {"bed", "sofa"},
    "cook": {"hob", "oven", "microwave", "toaster"},
    "kitchen_cleanup": {"sink", "dishwasher"},
    "laundry": {"washer", "dryer", "drying_rack", "table"},
    "watch_tv": {"tv"},
}

TYPE_LABELS = {
    "fridge": "fridge", "kettle": "kettle", "hob": "hob", "oven": "oven",
    "microwave": "microwave", "toaster": "toaster", "sink": "sink",
    "dishwasher": "dishwasher", "washer": "washing machine", "dryer": "tumble dryer",
    "drying_rack": "drying rack", "tv": "tv", "computer": "computer", "light": "light",
    "shower": "shower", "hair_dryer": "hair dryer", "bed": "bed", "sofa": "sofa",
    "chair": "chair", "table": "table", "desk": "desk", "toilet": "toilet",
    "front_door": "front door", "board": "notice board", "monitor": "display",
}


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def lines(path: Path):
    if not path.exists():
        return
    with path.open(encoding="utf-8") as src:
        for line in src:
            if line.strip():
                yield json.loads(line)


def norm(value: str) -> str:
    return re.sub(r"[\s_-]+", "", str(value).lower())


def object_index(config: dict):
    by_id = {o["id"]: o for o in config["objects"]}
    by_key: dict[str, list[dict]] = defaultdict(list)
    for obj in config["objects"]:
        for key in (obj["id"], obj["type"], TYPE_LABELS.get(obj["type"], obj["type"])):
            by_key[norm(key)].append(obj)
    return by_id, by_key


def find_object(by_id: dict, by_key: dict, value: str | None, room: str | None = None):
    if not value:
        return None
    if value in by_id:
        return by_id[value]
    candidates = by_key.get(norm(value), [])
    if not candidates:
        return None
    if room:
        here = [o for o in candidates if o["roomId"] == room]
        if here:
            return here[0]
    return candidates[0]


def in_room(config: dict, room: str, types: set[str]):
    return [o for o in config["objects"] if o["roomId"] == room and o["type"] in types]


def power_max(power: dict[str, dict[int, float]], ids: list[str], start: int, end: int) -> float:
    return max((power.get(i, {}).get(m, 0.0) for i in ids for m in range(start, end)), default=0.0)


def activity_at(rows_by_person: dict[str, list[dict]], person_id: str, minute: int):
    for row in rows_by_person.get(person_id, []):
        if row["start"] <= minute < row["end"]:
            return row
    return None


def check(directory: Path, summary_override: dict | None = None, config_override: dict | None = None) -> dict:
    config = config_override or read(directory / "config.json")
    summary_path = directory / "summary.json"
    summary = summary_override or (read(summary_path) if summary_path.exists() else {"valid": None})
    by_id, by_key = object_index(config)
    rooms = {r["id"] for r in config["rooms"]}
    timeline: dict[str, list[dict]] = defaultdict(list)
    errors: list[list] = []
    events = list(lines(directory / "events.jsonl"))
    raw = list(lines(directory / "activity.jsonl"))
    furniture_minutes: dict[str, dict[int, set[str]]] = defaultdict(lambda: defaultdict(set))
    toddlers = {p["id"] for p in config["people"] if p["age"] <= 4}
    adults = {p["id"] for p in config["people"] if p["age"] >= 18}
    away: dict[str, set[int]] = defaultdict(set)

    power: dict[str, dict[int, float]] = defaultdict(dict)
    for row in lines(directory / "power.jsonl"):
        power[row["deviceId"]][int(row["minute"])] = float(row["w"])

    # Stocks are logged on every use_result; this gives the state at any minute.
    stock_events = sorted(
        ((e["t"], e["payload"]["stocksAfter"])
         for e in events
         if e.get("type") == "use_result" and "stocksAfter" in e.get("payload", {})),
        key=lambda item: item[0],
    )
    initial_stocks = dict(config.get("stocks", {}))

    # `activity.jsonl` contains both `do(activity)` commitments and activities
    # created by a furniture `use` (a shower, a dishwasher load, a hair dryer).
    # The stricter furniture rules apply only to the `do` entry point.
    action_types: dict[tuple[str, int], set[str]] = defaultdict(set)
    for e in events:
        if e.get("type") == "action":
            kind = (e.get("payload", {}).get("action") or {}).get("type")
            if kind in {"do", "use"} and e.get("personId"):
                action_types[(e["personId"], e["t"])].add(kind)

    def origin_of(row) -> str | None:
        kinds = action_types.get((row["personId"], row["start"]), set())
        if "do" in kinds:
            return "do"
        if "use" in kinds:
            return "use"
        return None

    def stocks_at(minute: int) -> dict:
        state = dict(initial_stocks)
        for t, value in stock_events:
            if t > minute:
                break
            state = value
        return state

    # Build the complete timeline first: socialising may look at another
    # person's row that appears later in activity.jsonl.
    for row in raw:
        timeline[row["personId"]].append(row)
        if row["activity"] == "out":
            away[row["personId"]].update(range(int(row["start"]), int(row["end"])))

    for row in raw:
        a, b = int(row["start"]), int(row["end"])
        if not (0 <= a <= b <= 1440):
            errors.append(["bounds", row])
            continue
        room = row["roomId"]
        obj = find_object(by_id, by_key, row.get("objectId"), room)
        if row.get("objectId") and not obj:
            errors.append(["unknown_activity_object", row])
        if obj and obj["type"] in SEATED:
            for minute in range(a, b):
                furniture_minutes[obj["id"]][minute].add(row["personId"])
        if room not in rooms or (obj and obj["roomId"] != room):
            errors.append(["location", row])

        if origin_of(row) != "do":
            continue

        activity = row["activity"]
        if activity == "out":
            door = next((o for o in config["objects"] if o["type"] == "front_door"), None)
            if not door or room != door["roomId"]:
                errors.append(["go_out_not_at_front_door", row["personId"], a, room])

        allowed = ACTIVITY_OBJECT_TYPES.get(activity)
        if obj and allowed is not None and obj["type"] not in allowed:
            errors.append(["activity_object_type", row["personId"], a, activity, obj["type"]])

        required = ACTIVITY_REQUIRED_OBJECT_TYPES.get(activity)
        if required and not obj:
            candidates = in_room(config, room, required)
            if not candidates:
                errors.append(["activity_without_furniture", row["personId"], a, activity, room])
            else:
                obj = candidates[0]

        if activity == "personal_care":
            if not any(o["roomId"] == room and o["type"] in {"toilet", "shower", "bed"}
                       for o in config["objects"]):
                errors.append(["personal_care_room", row["personId"], a, room])

        elif activity == "sleep":
            if not obj or obj["type"] not in {"bed", "sofa"}:
                if not in_room(config, room, {"bed", "sofa"}):
                    errors.append(["sleep_without_bed", row["personId"], a, room])

        elif activity == "watch_tv":
            tv = obj if obj and obj["type"] == "tv" else None
            tvs = [tv] if tv else in_room(config, room, {"tv"})
            if not tvs:
                errors.append(["tv_absent", row["personId"], a, room])
            elif power_max(power, [t["id"] for t in tvs], a, b) <= 6:
                errors.append(["tv_off_or_absent", row["personId"], a, room])

        elif activity == "cook":
            devices = [obj] if obj and obj["type"] in ACTIVITY_OBJECT_TYPES["cook"] else in_room(config, room, ACTIVITY_OBJECT_TYPES["cook"])
            if not devices:
                errors.append(["cook_without_appliance", row["personId"], a, room])
            elif power_max(power, [d["id"] for d in devices], a, b) <= 100:
                errors.append(["cook_without_heat", row["personId"], a, room])

        elif activity == "laundry":
            stocks = stocks_at(a)
            def laundry_ok(o):
                if o["type"] == "washer":
                    return power_max(power, [o["id"]], a, b) > 5 or stocks.get("washerLoad", 0) > 0 or stocks.get("clothesDirty", 0) > 0
                if o["type"] == "dryer":
                    return power_max(power, [o["id"]], a, b) > 5 or stocks.get("clothesWet", 0) > 0
                if o["type"] == "drying_rack":
                    return stocks.get("clothesWet", 0) > 0
                if o["type"] == "table":
                    return stocks.get("clothesClean", 0) > 0 or stocks.get("clothesWet", 0) > 0
                return False
            if obj:
                if not laundry_ok(obj):
                    errors.append(["laundry_no_laundry", row["personId"], a, obj["id"], obj["type"]])
            else:
                candidates = in_room(config, room, ACTIVITY_REQUIRED_OBJECT_TYPES["laundry"])
                if not any(laundry_ok(o) for o in candidates):
                    errors.append(["laundry_no_laundry", row["personId"], a, room])

        elif activity == "kitchen_cleanup":
            stocks = stocks_at(a)
            def kitchen_ok(o):
                if o["type"] == "sink":
                    return True
                if o["type"] == "dishwasher":
                    return (power_max(power, [o["id"]], a, b) > 5
                            or stocks.get("dishwasherLoad", 0) > 0
                            or stocks.get("dishesDirty", 0) > 0)
                return False
            if obj:
                if not kitchen_ok(obj):
                    errors.append(["empty_dishwasher_cleanup", row["personId"], a, obj["id"]])
            else:
                candidates = in_room(config, room, ACTIVITY_REQUIRED_OBJECT_TYPES["kitchen_cleanup"])
                if not any(kitchen_ok(o) for o in candidates):
                    errors.append(["kitchen_cleanup_without_sink", row["personId"], a, room])

        elif activity in {"screen_leisure", "work_or_study_at_home"}:
            if obj and obj["type"] == "computer" and power_max(power, [obj["id"]], a, b) <= 10:
                errors.append(["computer_off", row["personId"], a, obj["id"]])

        elif activity == "personal_care" and (room == "bathroom" or (obj and obj["type"] in {"shower", "toilet"})):
            other = next((r for r in raw
                          if r["personId"] != row["personId"]
                          and r["start"] <= a < r["end"]
                          and r["roomId"] == "bathroom"
                          and r["activity"] in {"personal_care", "shower"}), None)
            if other:
                errors.append(["bathroom_occupied", row["personId"], a, other["personId"]])

        elif activity == "childcare":
            children = [p for p in config["people"] if p["id"] != row["personId"] and p["age"] < 18]
            if not any(a not in away.get(child["id"], set()) for child in children):
                errors.append(["childcare_without_child", row["personId"], a])

        elif activity == "socialise_at_home":
            other = next((p for p in config["people"]
                          if p["id"] != row["personId"]
                          and a not in away.get(p["id"], set())
                          and (activity_at({p["id"]: timeline[p["id"]]}, p["id"], a) or {}).get("activity") not in {"sleep", "out"}
                          and (activity_at({p["id"]: timeline[p["id"]]}, p["id"], a) or {}).get("roomId") == room), None)
            if not other:
                errors.append(["socialise_without_person", row["personId"], a, room])

    for person in config["people"]:
        rows = timeline.get(person["id"], [])
        # B3 person packages contain exactly one member; other config members
        # are not part of that independent home.
        if not rows:
            continue
        if rows[0]["start"] != 0 or rows[-1]["end"] != 1440 or any(
                x["end"] != y["start"] for x, y in zip(rows, rows[1:])):
            errors.append(["day_partition", person["id"]])

    for oid, minutes in furniture_minutes.items():
        obj = by_id.get(oid)
        if not obj or obj["type"] not in SEATED:
            continue
        first = next((m for m, people in minutes.items() if len(people) > SEATED[obj["type"]]), None)
        if first is not None:
            errors.append(["furniture_capacity", oid, first])

    if adults and toddlers:
        all_away = set.intersection(*(away[i] for i in adults)) if adults else set()
        for child in toddlers:
            alone = all_away - away[child]
            if alone:
                errors.append(["toddler_home_alone", child, min(alone)])

    for e in events:
        p = e["payload"]
        if e["type"] == "use_result":
            obj = by_id.get(p["objectId"])
            if not obj:
                errors.append(["unknown_use_object", e["seq"], p["objectId"]])
                continue
            kind = obj["type"]
            before, after = p["stocksBefore"], p["stocksAfter"]
            op = p["action"]
            if not p["ok"]:
                if before != after:
                    errors.append(["rejected_action_changed_inventory", e["seq"]])
                continue
            if p["roomId"] != obj["roomId"]:
                errors.append(["remote_use", e["seq"]])
            if any(not isinstance(v, int) or v < 0 for v in after.values()):
                errors.append(["invalid_stock", e["seq"]])
            if after["washerLoad"] > 4 or after["dishwasherLoad"] > 24:
                errors.append(["load_capacity", e["seq"]])
            state = p["stateBefore"]
            if kind in {"dishwasher", "washer"} and op == "unload" and (not state.get("washed") or p["runningBefore"]):
                errors.append(["unwashed_unload", e["seq"]])
            if kind == "dryer":
                invalid = {
                    "load": before.get("clothesWet", 0) <= 0 or state.get("load", 0) > 0,
                    "start": not state.get("load") or state.get("dried"),
                    "unload": (not state.get("load") or not state.get("dried")
                               or after["clothesClean"] - before["clothesClean"] != state.get("load")),
                }
                if invalid.get(op, True) or p["runningBefore"]:
                    errors.append(["dryer_sequence", e["seq"]])
            if kind == "drying_rack":
                errors.append(["rack_action", e["seq"]])
            if kind == "front_door" and op == "go_out":
                errors.append(["front_door_noop", e["seq"]])
        if e["type"] == "cook_done":
            if p["start"] + p["duration"] != e["t"] or not any(
                    r["activity"] == "cook" and r["start"] == p["start"] and r["end"] >= e["t"]
                    and r["roomId"] == by_id[p["deviceId"]]["roomId"]
                    for r in timeline[p["personId"]]):
                errors.append(["cook_completion", e["seq"]])

    return dict(rows=len(raw), events=len(events), uses=sum(e["type"] == "use_result" for e in events),
                errors=errors, valid=summary["valid"],
                failed_calls=summary.get("failedCalls"), replay=summary.get("replay"))


def all_runs(root: Path) -> dict:
    results = {}
    for summary_file in sorted(root.rglob("summary.json")):
        d = summary_file.parent
        if not (d / "config.json").exists() or not (d / "activity.jsonl").exists():
            continue
        key = str(d.relative_to(root)).replace("\\", "/")
        summary = read(summary_file)
        # B3 writes one independent-house package per member under persons/.
        persons = d / "persons"
        if persons.is_dir():
            for person_dir in sorted(p for p in persons.iterdir() if p.is_dir()):
                events = person_dir / "events.jsonl"
                activity = person_dir / "activity.jsonl"
                if not events.exists() or not activity.exists():
                    continue
                config = read(person_dir / "config.json")
                config["people"] = [p for p in config["people"] if p["id"] == person_dir.name]
                results[f"{key}/persons/{person_dir.name}"] = check(person_dir, summary, config)
            continue
        if not (d / "events.jsonl").exists() or not (d / "power.jsonl").exists():
            continue
        results[key] = check(d)
    errors = Counter(e[0] for r in results.values() for e in r.get("errors", []))
    flagged = {k: v["errors"] for k, v in results.items() if v.get("errors")}
    return {
        "root": str(root),
        "jobs": len(results),
        "complete": sum("rows" in v for v in results.values()),
        "flagged": len(flagged),
        "errors": dict(errors),
        "flagged_jobs": flagged,
        "results": results,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("sample_dir", nargs="?", type=Path)
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()

    if args.all:
        root = args.sample_dir or (ROOT / "experiments")
        report = all_runs(root)
        out = args.out or (root / "ALL-AUDIT.json")
        out.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(json.dumps({k: report[k] for k in ("root", "jobs", "complete", "flagged", "errors")}, indent=2))
        print("written", out)
        raise SystemExit(0 if report["flagged"] == 0 else 2)

    if not args.sample_dir:
        raise SystemExit("sample_dir is required unless --all is used")
    results = {}
    for entry in read(args.sample_dir / "sample.json"):
        exp, job = entry["exp"], entry["job"]["id"]
        d = args.sample_dir / exp / job
        if args.archive:
            base = args.archive / exp if exp != "X11" else args.archive / "_archived" / "X11_pilot"
            d = base / "jobs" / job
        results[f"{exp}/{job}"] = check(d) if (d / "summary.json").exists() else {"missing": True}
    label = "historical" if args.archive else "current"
    out = args.out or (args.sample_dir / f"{label}_audit.json")
    out.write_text(json.dumps(results, indent=2), encoding="utf-8")
    errors = Counter(e[0] for r in results.values() for e in r.get("errors", []))
    print(label, "scheduled", len(results), "complete", sum("rows" in r for r in results.values()),
          "flagged", sum(bool(r.get("errors")) for r in results.values()), dict(errors))
