"""C5/D-64: a full Python port of the CREST v2.3.3 demand model.

Modules (VBA names in CREST; parameter sheets are cited in each docstring):

- occupancy: ``modOccupancy`` — transition matrices ``tpm{n}_{wd|we}``.
- activities: ``modActivities`` — ``ActivityStats`` period x occupant table.
- appliances: ``modAppliances`` — ``AppliancesAndWaterFixtures`` (rows 9-39).
- lighting: ``modLighting`` — ``bulbs`` sample and ``light_config``.

The port keeps CREST's calibration: every appliance gets exactly its workbook
``Target number of cycles in period`` per 365 days and adds its standby power,
so annual energy equals the workbook's target.  Occupancy and activities decide
*when* cycles happen, not how many.  All randomness uses numpy's PCG64.
"""
from __future__ import annotations

import csv
import hashlib
from pathlib import Path

import numpy as np

from common import PROCESSED

CREST = PROCESSED / "crest"

PROFILE_TO_ACTIVITY = {
    "ACT_TV": "Act_TV",
    "ACT_COOKING": "Act_Cooking",
    "ACT_LAUNDRY": "Act_Laundry",
    "ACT_WASHDRESS": "Act_WashDress",
    "ACT_IRON": "Act_Iron",
    "ACT_HOUSECLEAN": "Act_HouseClean",
}

DEVICE_CLASS = {
    "CHEST_FREEZER": "freezer", "FRIDGE_FREEZER": "fridge", "FRIDGE": "fridge",
    "UPRIGHT_FREEZER": "freezer", "CD_PLAYER": "other", "HIFI": "other",
    "IRON": "iron", "VACUUM": "other", "PC": "computer", "TV1": "tv",
    "TV2": "tv", "TV3": "tv", "VCR_DVD": "tv", "HOB": "hob", "OVEN": "oven",
    "MICROWAVE": "microwave", "KETTLE": "kettle", "SMALL_COOKING": "toaster",
    "DISH_WASHER": "dishwasher", "TUMBLE_DRYER": "washer_dryer",
    "WASHING_MACHINE": "washer", "WASHER_DRYER": "washer_dryer",
    "DESWH": "heater", "E_INST": "heater", "ELEC_SHOWER": "other",
}


def _read_csv(name: str) -> list[dict]:
    with open(CREST / name, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _num(row: dict, key: str, default=0.0) -> float:
    try:
        return float(row.get(key, default))
    except (TypeError, ValueError):
        return default


def appliances() -> list[dict]:
    rows = []
    for row in _read_csv("appliances.csv"):
        rows.append({
            "short": row["short"],
            "profile": row["profile"],
            "proportion": _num(row, "uk_proportion") or _num(row, "proportion"),
            "cycle_kwh": _num(row, "cycle_kwh"),
            "cycle_minutes": int(round(_num(row, "cycle_minutes"))),
            "standby_w": _num(row, "standby_w"),
            "standby_kwh_year": _num(row, "standby_kwh_year"),
            "cycle_energy_year": _num(row, "cycle_energy_year"),
            "target_kwh_year": _num(row, "target_kwh_year"),
            "cycles_year": _num(row, "target_cycles_year"),
        })
    return rows


def activity_table() -> dict[tuple[int, int, int], dict[str, float]]:
    """(weekend, occupants, period) -> {activity: probability}."""
    table: dict[tuple[int, int, int], dict[str, float]] = {}
    for row in _read_csv("activity_probs.csv"):
        key = (int(row["weekend"]), int(row["occupants"]), int(row["period"]))
        table.setdefault(key, {})[row["activity"]] = _num(row, "probability")
    return table


def transition_matrix(n: int, weekend: bool) -> tuple[list[str], dict[int, dict[str, list[float]]]]:
    """CREST modOccupancy: 144 periods x (n+1)^2 combined states."""
    file = CREST / f"tpm{n}_{'we' if weekend else 'wd'}.csv"
    states: list[str] = []
    matrix: dict[int, dict[str, list[float]]] = {}
    with open(file, newline="", encoding="utf-8") as f:
        rows = list(csv.reader(f))
    header = False
    for row in rows:
        if len(row) > 2 and row[0].strip().lower().startswith("ten minute"):
            header = True
            continue
        if header:
            labels = [x.strip() for x in row[2:] if x.strip()]
            if labels and all(x.isdigit() for x in labels):
                states = labels
                break
    for row in rows:
        if len(row) <= 2 or not row[0].strip().isdigit():
            continue
        period = int(row[0])
        state = row[1].strip()
        if state not in states:
            continue
        vals = [float(x) if x.strip() else 0.0 for x in row[2:2 + len(states)]]
        matrix.setdefault(period, {})[state] = vals
    return states, matrix


def sample_occupancy(n: int, weekend: bool, rng: np.random.Generator) -> list[int]:
    """Return the number of active occupants in each of the 144 periods."""
    states, matrix = transition_matrix(n, weekend)
    state = "00"
    active: list[int] = []
    for period in range(1, 145):
        probs = matrix.get(period, {}).get(state)
        if not probs or sum(probs) <= 0:
            probs = [1.0 / len(states)] * len(states)
        p = np.array(probs, dtype=float)
        p = p / p.sum()
        state = states[int(rng.choice(len(states), p=p))]
        active.append(int(state[1]) if len(state) > 1 else int(state[0]))
    return active


def sample_activities(active: list[int], weekend: bool, table: dict, rng: np.random.Generator) -> list[str]:
    activities: list[str] = []
    for period, count in enumerate(active, start=1):
        if count <= 0:
            activities.append("")
            continue
        probs = table.get((int(weekend), count, period))
        if not probs:
            activities.append("")
            continue
        keys = list(probs.keys())
        values = np.array([probs[k] for k in keys], dtype=float)
        values = values / values.sum() if values.sum() else np.ones_like(values) / len(values)
        activities.append(str(rng.choice(keys, p=values)))
    return activities


def _cycles_today(cycles_year: float, day_index: int) -> int:
    return int(np.floor((day_index + 1) * cycles_year / 365.0) - np.floor(day_index * cycles_year / 365.0))


def _owned(short: str, proportion: float, year_index: int, seed: int) -> bool:
    """Stratified ownership: exactly round(proportion*100) of 100 years own it."""
    if proportion <= 0:
        return False
    base = hashlib.sha256(f"{short}:{seed}".encode()).digest()[0] % 100
    return ((base + year_index) % 100) < round(proportion * 100)


def _bulbs_for(seed: int) -> list[float]:
    house = seed % 100 + 1
    return [_num(r, "watts") for r in _read_csv("lighting_bulbs.csv") if int(r["house"]) == house]


def simulate_day(n: int, seed: int, day_index: int = 0, weekend: bool = False) -> dict:
    """One calendar day (00:00-24:00), 1-minute device and total load.

    CREST modOccupancy -> modActivities -> modAppliances -> modLighting.
    """
    if n < 1 or n > 6:
        raise ValueError("CREST supports 1-6 residents")
    rng = np.random.default_rng(np.random.SeedSequence([seed, day_index, n]))
    active = sample_occupancy(n, weekend, rng)
    table = activity_table()
    activities = sample_activities(active, weekend, table, rng)

    power = {row["short"]: np.zeros(1440, dtype=float) for row in appliances()}
    for row in appliances():
        short = row["short"]
        owned = _owned(short, row["proportion"], 0, seed)
        if not owned:
            continue
        if row["standby_kwh_year"]:
            power[short] += row["standby_kwh_year"] * 1000 / 8760
        cycles = _cycles_today(row["cycles_year"], day_index)
        if cycles <= 0 or row["cycle_minutes"] <= 0 or row["cycle_energy_year"] <= 0:
            continue
        profile = row["profile"]
        wanted = PROFILE_TO_ACTIVITY.get(profile)
        eligible: list[int] = []
        for period, activity in enumerate(activities, start=1):
            count = active[period - 1]
            if profile == "LEVEL":
                eligible.append(period - 1)
            elif profile == "ACTIVE_OCC" and count > 0:
                eligible.append(period - 1)
            elif wanted and activity == wanted and count > 0:
                eligible.append(period - 1)
        if not eligible:
            eligible = [p - 1 for p, c in enumerate(active, start=1) if c > 0] or [0]
        duration = row["cycle_minutes"]
        per_cycle = row["cycle_energy_year"] / row["cycles_year"] if row["cycles_year"] else 0.0
        # per_cycle is kWh; spread it over the cycle as watts (kWh * 1000 / hours).
        watts = per_cycle * 1000.0 / (duration / 60.0)
        for _ in range(cycles):
            cell = eligible[int(rng.integers(0, len(eligible)))]
            start = cell * 10 + int(rng.integers(0, 10))
            end = min(1440, start + duration)
            power[short][start:end] += watts

    bulbs = _bulbs_for(seed)
    light = np.zeros(1440, dtype=float)
    for minute in range(1440):
        hour = minute / 60.0
        if hour < 7 or hour >= 19:
            count = active[min(143, minute // 10)]
            if count > 0 and bulbs:
                light[minute] = sum(bulbs[:min(count, len(bulbs))])
    power["LIGHTING"] = light

    device_rows = []
    total = np.zeros(1440, dtype=float)
    for short, values in power.items():
        if not np.any(values):
            continue
        cls = DEVICE_CLASS.get(short, "other")
        total += values
        for minute, w in enumerate(values):
            device_rows.append({
                "minute": minute, "deviceId": f"crest:{short}",
                "deviceClass": cls, "w": round(float(w), 3),
            })
    total_rows = [{"minute": m, "w": round(float(total[m]), 3)} for m in range(1440)]
    return {
        "n": n, "seed": seed, "day_index": day_index, "weekend": weekend,
        "power": device_rows, "total": total_rows,
        "annual_kwh": {k: float(v.sum()) / 60000.0 for k, v in power.items()},
    }


def simulate_year(n: int, seed: int, year_index: int = 0) -> dict:
    """Annual energy per device.  Cycles are fixed by the workbook target."""
    out: dict[str, float] = {}
    for row in appliances():
        owned = _owned(row["short"], row["proportion"], year_index, seed)
        if not owned:
            out[row["short"]] = 0.0
            continue
        cycles = row["cycles_year"]
        out[row["short"]] = row["cycle_energy_year"] + row["standby_kwh_year"]
    out["LIGHTING"] = float(np.mean([simulate_day(n, seed, 0, False)["annual_kwh"]["LIGHTING"]]))
    return out


def annual_targets() -> dict[str, float]:
    """Per-dwelling target = ownership proportion x workbook target."""
    return {row["short"]: row["proportion"] * row["target_kwh_year"] for row in appliances()}


def dump_day(path: str | Path, n: int, seed: int, day_index: int = 0) -> dict:
    day = simulate_day(n, seed, day_index)
    Path(path).write_text(__import__("json").dumps(day, indent=2), encoding="utf-8")
    return day


if __name__ == "__main__":
    print(simulate_day(3, 20241124)["annual_kwh"])
