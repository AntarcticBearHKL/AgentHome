"""Frozen mapping tables and small parameter tables (02 §4.3, §6.3; 01 §5)."""
from __future__ import annotations

import re

ACTIVITIES = [
    ("A01", "sleep"),
    ("A02", "personal_care"),
    ("A03", "eat"),
    ("A04", "cook"),
    ("A05", "kitchen_cleanup"),
    ("A06", "laundry"),
    ("A07", "cleaning"),
    ("A08", "exercise_or_hobby"),
    ("A09", "watch_tv"),
    ("A10", "screen_leisure"),
    ("A11", "read_or_rest"),
    ("A12", "socialise_at_home"),
    ("A13", "childcare"),
    ("A14", "work_or_study_at_home"),
    ("A15", "out"),
    ("A16", "other"),
]
ACTIVITY_CODES = [a for a, _ in ACTIVITIES]
ACTIVITY_NAMES = dict(ACTIVITIES)


def map_atus(trcodep: str, at_home: bool = True) -> str:
    """Map an ATUS 6-digit activity code to the 16-class GridHome list (D-100).

    Codes follow the ATUS activity lexicon (tier 1 / tier 2 / tier 3).
    ``at_home`` is False only when the diary gives a known place that is not
    the respondent's home (TEWHERE 2-32 except 89/99) or a travel mode; such
    time is A15 (out), the same as a simulated person who has left the house.
    Activities without a recorded place (sleep, grooming) count as at home.
    """
    code = str(trcodep).zfill(6)
    tier1, tier2 = code[:2], code[:4]
    if tier1 == "18":
        return "A15"  # travel
    if not at_home:
        return "A15"
    if tier1 == "01":
        return "A01" if tier2 == "0101" else "A02"
    if tier1 == "02":
        return {
            "020101": "A07",  # interior cleaning
            "020102": "A06",  # laundry
            "020103": "A16",  # sewing, repairing textiles
            "020104": "A07",  # storing interior household items
            "020199": "A07",  # housework n.e.c.
            "020201": "A04",  # food and drink preparation
            "020202": "A04",  # food presentation
            "020203": "A05",  # kitchen and food clean-up
            "020299": "A04",
        }.get(code, {
            "0203": "A16",  # interior maintenance, repair, decoration
            "0204": "A16",  # exterior maintenance
            "0205": "A08",  # lawn, garden, houseplants
            "0206": "A16",  # animals and pets
            "0207": "A16",  # vehicles
            "0208": "A16",  # appliances, tools, toys
            "0209": "A16",  # household management
        }.get(tier2, "A16"))
    if tier1 == "03":
        return "A13" if tier2 in ("0301", "0302", "0303") else "A16"  # children vs adults
    if tier1 == "04":
        return "A16"  # caring for non-household members
    if tier1 in ("05", "06"):
        return "A14"  # work / education at home
    if tier1 == "11":
        return "A03"
    if tier1 == "12":
        if tier2 in ("1201", "1202"):
            return "A12"  # socialising, social events
        if tier2 == "1203":
            return {
                "120303": "A09", "120304": "A09",  # television
                "120307": "A10", "120308": "A10",  # games, computer for leisure
                "120309": "A08", "120310": "A08", "120311": "A08",  # hobbies
            }.get(code, "A11")  # relaxing, reading, radio, music, writing, tobacco
        return "A16"  # 1204 arts & entertainment, 1205 waiting
    if tier1 == "13":
        return "A08"
    if tier1 == "16":
        return "A12"  # telephone calls
    return "A16"  # 07-10 purchases and services at home, 14 religious, 15 volunteer, 50 data codes



CASAS_RULES = [
    (r"sleep|wake|bed", "A01"),
    (r"cook|meal_prep|bake", "A04"),
    (r"wash_dish|dish", "A05"),
    (r"laundry|wash_clothes|dry_clothes", "A06"),
    (r"clean|vacuum|sweep|mop|dust", "A07"),
    (r"exercise|treadmill|walk", "A08"),
    (r"watch_tv|tv", "A09"),
    (r"computer|internet|email|game", "A10"),
    (r"read|rest|relax|meditat", "A11"),
    (r"eat|breakfast|lunch|dinner|snack", "A03"),
    (r"leave|enter|goto|go_out|shop", "A15"),
    (r"bath|shower|toilet|groom|dress|medicine|personal", "A02"),
    (r"child|care", "A13"),
]


# D-100: labels the substring rules got wrong, aligned with the ATUS lexicon
# classes (e.g. "Entertain_Guests" matched "enter" and became out).
CASAS_LABELS = {
    "entertain_guests": "A12",
    "housekeeping": "A07",
    "work": "A14", "work_at_table": "A14", "work_at_desk": "A14", "work_on_computer": "A14",
    "drink": "A03",
    "phone": "A12",
    "step_out": "A15", "single_step_out": "A15",
    "morning_meds": "A02", "evening_meds": "A02",
    "smoking": "A11",
    "bed_toilet_transition": "A02",
    "put_groceries_away": "A07",
}


def map_casas(label: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", str(label).lower()).strip("_")
    if s in CASAS_LABELS:
        return CASAS_LABELS[s]
    for pattern, act in CASAS_RULES:
        if re.search(pattern, s):
            return act
    return "A16"


# Canonical device classes used by the kernel and the electricity accounting.
DEVICE_CLASSES = [
    "fridge",
    "freezer",
    "washer",
    "washer_dryer",
    "dishwasher",
    "kettle",
    "microwave",
    "toaster",
    "tv",
    "computer",
    "hob",
    "oven",
    "lighting",
    "hair_dryer",
    "iron",
    "heater",
    "other",
]


def map_appliance(label: str) -> str:
    s = str(label).lower()
    if "fridge" in s and "freezer" in s:
        return "fridge"          # fridge-freezer trace is used for both
    if "fridge" in s:
        return "fridge"
    if "freezer" in s:
        return "freezer"
    if "washer" in s and "dryer" in s:
        return "washer_dryer"
    if "washing" in s:
        return "washer"
    if "dish" in s:
        return "dishwasher"
    if "kettle" in s:
        return "kettle"
    if "microwave" in s:
        return "microwave"
    if "toast" in s:
        return "toaster"
    if "television" in s or s.strip() == "tv" or "tv" in s:
        return "tv"
    if "computer" in s or "laptop" in s or "pc" in s or "server" in s:
        return "computer"
    if "hob" in s or "cooker" in s:
        return "hob"
    if "oven" in s:
        return "oven"
    if "light" in s or "lamp" in s or "bulb" in s:
        return "lighting"
    if "hair" in s and "dry" in s:
        return "hair_dryer"
    if "iron" in s:
        return "iron"
    if "heater" in s:
        return "heater"
    return "other"


# Cycle splitter thresholds (01 §5.2).  Units: watts, gap in samples.
CYCLE_PARAMS = {
    "fridge": {"threshold_w": 20.0, "gap_samples": 600, "min_minutes": 1},
    "freezer": {"threshold_w": 20.0, "gap_samples": 600, "min_minutes": 1},
    "washer": {"threshold_w": 20.0, "gap_samples": 150, "min_minutes": 5},
    "washer_dryer": {"threshold_w": 20.0, "gap_samples": 150, "min_minutes": 5},
    "dishwasher": {"threshold_w": 20.0, "gap_samples": 150, "min_minutes": 5},
    "kettle": {"threshold_w": 1000.0, "gap_samples": 15, "min_minutes": 1},
    "microwave": {"threshold_w": 200.0, "gap_samples": 30, "min_minutes": 1},
    "toaster": {"threshold_w": 200.0, "gap_samples": 15, "min_minutes": 1},
    "tv": {"threshold_w": 20.0, "gap_samples": 300, "min_minutes": 5},
    "computer": {"threshold_w": 20.0, "gap_samples": 300, "min_minutes": 5},
    "hob": {"threshold_w": 100.0, "gap_samples": 30, "min_minutes": 1},
    "oven": {"threshold_w": 100.0, "gap_samples": 30, "min_minutes": 1},
    "lighting": {"threshold_w": 5.0, "gap_samples": 60, "min_minutes": 1},
    "hair_dryer": {"threshold_w": 200.0, "gap_samples": 15, "min_minutes": 1},
    "iron": {"threshold_w": 100.0, "gap_samples": 30, "min_minutes": 1},
    "heater": {"threshold_w": 100.0, "gap_samples": 30, "min_minutes": 5},
    "other": {"threshold_w": 30.0, "gap_samples": 60, "min_minutes": 1},
}


# 02 §4.3: numeric stock -> natural-language bin.  The agent never sees numbers.
PERCEPTION_BINS = [
    ("stock", "dishes_clean", 0, 0, "no clean dishes"),
    ("stock", "dishes_clean", 1, 2, "a few clean dishes"),
    ("stock", "dishes_clean", 3, 5, "some clean dishes"),
    ("stock", "dishes_clean", 6, 9999, "plenty of clean dishes"),
    ("stock", "dishes_dirty", 0, 0, "no dirty dishes"),
    ("stock", "dishes_dirty", 1, 2, "a couple of dirty dishes"),
    ("stock", "dishes_dirty", 3, 5, "some dirty dishes in the sink"),
    ("stock", "dishes_dirty", 6, 9999, "a lot of dirty dishes in the sink"),
    ("stock", "clothes_clean", 0, 0, "no clean clothes"),
    ("stock", "clothes_clean", 1, 2, "only a couple of clean outfits left"),
    ("stock", "clothes_clean", 3, 5, "a few clean outfits"),
    ("stock", "clothes_clean", 6, 9999, "plenty of clean clothes"),
    ("stock", "clothes_dirty", 0, 0, "no dirty clothes"),
    ("stock", "clothes_dirty", 1, 2, "a few dirty clothes"),
    ("stock", "clothes_dirty", 3, 5, "a pile of dirty clothes"),
    ("stock", "clothes_dirty", 6, 9999, "a large pile of dirty clothes"),
    ("stock", "food", 0, 0, "no food"),
    ("stock", "food", 1, 2, "very little food"),
    ("stock", "food", 3, 5, "some food"),
    ("stock", "food", 6, 9999, "plenty of food"),
    ("daylight", "light", 0, 0, "dark"),
    ("daylight", "light", 1, 1, "dim"),
    ("daylight", "light", 2, 2, "bright enough"),
    ("daylight", "light", 3, 3, "bright"),
]

DAYLIGHT_BINS = [
    ("sun_elevation_deg", -90, -6, "dark"),
    ("sun_elevation_deg", -6, 0, "dim"),
    ("sun_elevation_deg", 0, 20, "bright enough"),
    ("sun_elevation_deg", 20, 90, "bright"),
]


def write_mapping_tables(out_dir):
    from pathlib import Path

    import pandas as pd
    from common import save_csv

    out_dir.mkdir(parents=True, exist_ok=True)
    inputs = [Path(__file__)]
    save_csv(pd.DataFrame(ACTIVITIES, columns=["code", "name"]),
             "maps/activities.csv", inputs, {"source": "02 §6.3"})
    rows = []
    for cls, params in CYCLE_PARAMS.items():
        rows.append({"device_class": cls, **params})
    save_csv(pd.DataFrame(rows), "maps/cycle_params.csv", inputs, {"source": "01 §5.2"})
    save_csv(pd.DataFrame(
        PERCEPTION_BINS,
        columns=["kind", "key", "min", "max", "description"],
    ), "maps/perception_bins.csv", inputs, {"source": "02 §4.3, §5.2"})
    save_csv(pd.DataFrame(
        DAYLIGHT_BINS, columns=["key", "min", "max", "description"]
    ), "maps/daylight_bins.csv", inputs, {"source": "02 §5.2"})
