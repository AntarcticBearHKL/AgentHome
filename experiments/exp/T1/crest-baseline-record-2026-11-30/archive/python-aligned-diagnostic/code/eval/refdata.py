"""Reference data for E1-E9 (04 §3), read only after the freeze.

All simulated days run 04:00 -> 04:00 (02 §2), so every real day here is cut
to the same window.  Results are cached under data/work/evalcache.
"""
from __future__ import annotations

import glob
import json
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from common import PROCESSED, TMP

CACHE = TMP / "evalcache"
CODES = [f"A{i:02d}" for i in range(1, 17)]
NAMES = [
    "sleep", "personal_care", "eat", "cook", "kitchen_cleanup", "laundry", "cleaning",
    "exercise_or_hobby", "watch_tv", "screen_leisure", "read_or_rest", "socialise_at_home",
    "childcare", "work_or_study_at_home", "out", "other",
]
NAME_TO_IDX = {n: i for i, n in enumerate(NAMES)}
# Device classes compared in path B (present in REFIT sub-meters and in the simulator).
B_CLASSES = ["washer", "dishwasher", "kettle", "microwave", "tv", "toaster", "computer"]


def _bst(day: pd.Timestamp) -> bool:
    """UK summer time: last Sunday of March to last Sunday of October."""
    y = day.year
    mar = pd.Timestamp(y, 3, 31)
    start = mar - pd.Timedelta(days=(mar.weekday() + 1) % 7)
    octo = pd.Timestamp(y, 10, 31)
    end = octo - pd.Timedelta(days=(octo.weekday() + 1) % 7)
    return start <= day < end


# ---------------------------------------------------------------- ATUS (path A)

@lru_cache(maxsize=1)
def atus_people() -> dict:
    """Per ATUS respondent: 144-cell codes, at-home, spouse/child present, group fields."""
    grid = pd.read_parquet(PROCESSED / "atus_grid_2024.parquet")
    personas = pd.read_parquet(PROCESSED / "atus_personas_2024.parquet").set_index("case_id")
    grid = grid.sort_values(["case_id", "minute"])
    code_idx = {c: i for i, c in enumerate(CODES)}
    out = {}
    for case_id, g in grid.groupby("case_id", sort=False):
        if len(g) != 144 or case_id not in personas.index:
            continue
        p = personas.loc[case_id]
        out[str(case_id)] = {
            "codes": np.array([code_idx.get(a, 15) for a in g.activity], dtype=np.int8),
            # ATUS records no location for sleep or grooming, so "at home" is
            # "not out" (A15) - the same rule as for simulated people.
            "home": np.array([a != "A15" for a in g.activity], dtype=bool),
            "spouse": g.spouse_present.to_numpy(dtype=bool),
            "child": g.child_present.to_numpy(dtype=bool),
            "split": str(p.split),
            "employed": str(p.employment) in ("full_time", "part_time"),
            "kids": bool(p.children_present),
            "weekend": int(p.diary_day) in (1, 7),
            "sex": str(p.sex),
            "age": int(p.age),
            "weight": float(p.weight),
        }
    return out


# ---------------------------------------------------------------- REFIT (path B, E2)

def _refit_house_file(house: str) -> Path:
    return TMP / "refit" / f"CLEAN_House{int(house.replace('REFIT', ''))}.csv"


def refit_channels(house: str) -> dict[int, str]:
    h = pd.read_csv(PROCESSED / "refit_households.csv")
    rows = h[h.house == int(house.replace("REFIT", ""))]
    out = {}
    for r in rows.itertuples(index=False):
        cls = str(r.device_class)
        if cls == "washer_dryer":
            cls = "washer"
        out[int(r.channel)] = cls
    return out


def refit_days(house: str, dates: list[str]) -> dict[str, dict]:
    """Minute aggregate and per-class power for 04:00->04:00 local days.  Cached per house."""
    CACHE.mkdir(parents=True, exist_ok=True)
    cache = CACHE / f"refit_{house}.npz"
    have: dict[str, dict] = {}
    if cache.exists():
        z = np.load(cache, allow_pickle=True)
        have = z["days"].item()
    missing = [d for d in dates if d not in have]
    if missing:
        path = _refit_house_file(house)
        if path.exists():
            chans = refit_channels(house)
            cols = ["Unix", "Aggregate"] + [f"Appliance{c}" for c in chans if c > 0]
            df = pd.read_csv(path, usecols=lambda c: c in cols, low_memory=False)
            for date in missing:
                day = pd.Timestamp(str(date))
                offset = 3600 if _bst(day) else 0
                start = int(day.tz_localize("UTC").timestamp()) + 4 * 3600 - offset
                sub = df[(df.Unix >= start) & (df.Unix < start + 86400)]
                if len(sub) < 2000:
                    have[date] = None
                    continue
                minute = ((sub.Unix.to_numpy() - start) // 60).astype(int)
                counts = np.bincount(minute, minlength=1440)[:1440]

                def series(col: str) -> np.ndarray:
                    sums = np.bincount(minute, weights=sub[col].to_numpy(dtype=float), minlength=1440)[:1440]
                    v = np.divide(sums, counts, out=np.full(1440, np.nan), where=counts > 0)
                    s = pd.Series(v).interpolate(limit_direction="both").to_numpy()
                    return np.nan_to_num(s)

                classes: dict[str, np.ndarray] = {}
                for ch, cls in chans.items():
                    if ch == 0 or cls not in B_CLASSES:
                        continue
                    classes[cls] = classes.get(cls, np.zeros(1440)) + series(f"Appliance{ch}")
                have[date] = {"total": series("Aggregate"), "classes": classes}
        else:
            for date in missing:
                have[date] = None
        np.savez_compressed(cache, days=np.array(have, dtype=object))
    return {d: have[d] for d in dates if have.get(d) is not None}


def refit_comparison_dates(house: str) -> list[str]:
    d = pd.read_csv(PROCESSED / "refit_dates.csv")
    return sorted(d[(d.house == house) & (d.period == "comparison")].date.astype(str).tolist())


# ---------------------------------------------------------------- LCL (path B, E3/E4)

def _lcl_house_frame(lclid: str) -> pd.DataFrame | None:
    files = glob.glob(str(PROCESSED / "lcl" / "halfhourly" / f"LCLid={lclid}" / "*.parquet"))
    if not files:
        return None
    d = pd.concat([pd.read_parquet(f) for f in files])
    return d


def lcl_window(frame: pd.DataFrame, date: str) -> np.ndarray | None:
    """48 half-hour kWh values for date 04:00 -> date+1 04:00 (timestamps mark the end of a slot)."""
    start = pd.Timestamp(date) + pd.Timedelta(hours=4, minutes=30)
    idx = pd.date_range(start, periods=48, freq="30min")
    s = frame.set_index("DateTime").kwh
    s = s[~s.index.duplicated()]
    v = s.reindex(idx)
    if v.isna().sum() > 2:
        return None
    return v.interpolate(limit_direction="both").to_numpy(dtype=float)


def lcl_pool(split: str, group: str, months: list[int], houses: int, days_per_house: int, seed: int) -> list[dict]:
    """Random LCL household-days (04:00 windows) in the given months of 2013."""
    CACHE.mkdir(parents=True, exist_ok=True)
    key = f"lcl_{split}_{group}_{'-'.join(map(str, months))}_{houses}_{days_per_house}_{seed}.json"
    cache = CACHE / key
    if cache.exists():
        rows = json.loads(cache.read_text())
        return [{**r, "half": np.array(r["half"])} for r in rows]
    sp = pd.read_csv(PROCESSED / "splits" / "lcl_split.csv")
    ids = set(sp[sp.split == split].id)
    hh = pd.read_parquet(PROCESSED / "lcl_households.parquet")
    hh = hh[hh.lclid.isin(ids) & (hh.group == group)]
    rng = np.random.default_rng(seed)
    chosen = rng.permutation(hh.lclid.to_numpy())
    out = []
    for lclid in chosen:
        if len({r["house"] for r in out}) >= houses:
            break
        f = _lcl_house_frame(lclid)
        if f is None:
            continue
        dates = sorted({d.strftime("%Y-%m-%d") for d in f.DateTime if d.year == 2013 and d.month in months})
        if len(dates) < days_per_house:
            continue
        picks = rng.choice(dates, size=days_per_house, replace=False)
        for date in picks:
            w = lcl_window(f, str(date))
            if w is not None:
                out.append({"house": lclid, "date": str(date), "half": w})
    cache.write_text(json.dumps([{**r, "half": r["half"].tolist()} for r in out]))
    return out


def lcl_tou_effect_frames(houses: int, seed: int) -> list[tuple[str, pd.DataFrame]]:
    sp = pd.read_csv(PROCESSED / "splits" / "lcl_split.csv")
    ids = set(sp[sp.split == "test"].id)
    hh = pd.read_parquet(PROCESSED / "lcl_households.parquet")
    hh = hh[hh.lclid.isin(ids) & (hh.group == "ToU")]
    rng = np.random.default_rng(seed)
    out = []
    for lclid in rng.permutation(hh.lclid.to_numpy())[:houses]:
        f = _lcl_house_frame(lclid)
        if f is not None:
            out.append((lclid, f))
    return out


# ---------------------------------------------------------------- CASAS (path A, E9)

@lru_cache(maxsize=1)
def casas_segments() -> pd.DataFrame:
    return pd.read_parquet(PROCESSED / "casas_activity_segments.parquet")


@lru_cache(maxsize=1)
def casas_rooms() -> pd.DataFrame:
    return pd.read_parquet(PROCESSED / "casas_room_transitions.parquet")
