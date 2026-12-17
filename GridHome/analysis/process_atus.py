"""P1: ATUS 2024 personas, 10-minute activity grid, presence, split, mapping."""
from __future__ import annotations

import numpy as np
import pandas as pd

from common import EXTRACT, PROCESSED, RAW, save_csv, save_parquet, split_ids, time_to_minutes_hhmmss
from mappings import ACTIVITY_CODES, ACTIVITY_NAMES, map_atus

SEED = 20241124
DEV_FRACTION = 0.30
RESP = EXTRACT / "atusresp_0324.dat"
ROST = EXTRACT / "atusrost_0324.dat"
ACT = EXTRACT / "atusact_0324.dat"
WHO = EXTRACT / "atuswho_0324.dat"
CPS = EXTRACT / "atuscps_0324.dat"
INPUTS = [RESP, ROST, ACT, WHO, CPS]


def _read_resp() -> pd.DataFrame:
    cols = [
        "TUCASEID", "TUYEAR", "TRHOLIDAY", "TUFNWGTP", "TRNUMHOU",
        "TRSPPRES", "TRHHCHILD", "TRCHILDNUM", "TELFS", "TEHRUSLT",
        "TESCHENR", "TUDIARYDAY", "TUDIARYDATE",
    ]
    df = pd.read_csv(RESP, usecols=cols, low_memory=False)
    df = df[(df.TUYEAR == 2024) & (df.TRHOLIDAY == 0)].copy()
    return df


def _read_cps(case_ids: set[str]) -> pd.DataFrame:
    cols = ["TUCASEID", "GEREG", "GESTFIPS", "HEHOUSUT", "HRHTYPE", "PRTAGE"]
    df = pd.read_csv(CPS, usecols=lambda c: c in cols, low_memory=False)
    df = df[df.TUCASEID.isin(case_ids)].copy()
    if df.TUCASEID.duplicated().any():
        df = df.drop_duplicates("TUCASEID")
    return df


def _read_rost(case_ids: set[str]) -> pd.DataFrame:
    df = pd.read_csv(ROST, low_memory=False)
    return df[df.TUCASEID.isin(case_ids)].copy()


def _read_act(case_ids: set[str]) -> pd.DataFrame:
    cols = ["TUCASEID", "TUACTIVITY_N", "TRCODEP", "TUACTDUR24", "TUSTARTTIM", "TEWHERE"]
    parts = []
    for chunk in pd.read_csv(ACT, usecols=cols, chunksize=1_000_000, low_memory=False):
        sub = chunk[chunk.TUCASEID.isin(case_ids)]
        if len(sub):
            parts.append(sub)
    return pd.concat(parts, ignore_index=True)


def _read_who(case_ids: set[str]) -> pd.DataFrame:
    cols = ["TUCASEID", "TULINENO", "TUACTIVITY_N", "TUWHO_CODE"]
    parts = []
    for chunk in pd.read_csv(WHO, usecols=cols, chunksize=1_000_000, low_memory=False):
        sub = chunk[chunk.TUCASEID.isin(case_ids)]
        if len(sub):
            parts.append(sub)
    return pd.concat(parts, ignore_index=True)


def _employment(row) -> str:
    age = row.get("TEAGE")
    if pd.notna(row.get("TESCHENR")) and int(row["TESCHENR"]) == 1:
        return "student"
    if pd.notna(age) and age >= 65 and int(row["TELFS"]) != 1:
        return "retired"
    if int(row["TELFS"]) == 1:
        h = row.get("TEHRUSLT")
        return "full_time" if pd.notna(h) and h >= 35 else "part_time"
    if int(row["TELFS"]) == 2:
        return "unemployed"
    return "not_working"


def build():
    resp = _read_resp()
    case_ids = set(resp.TUCASEID.astype("int64"))
    rost = _read_rost(case_ids)
    act = _read_act(case_ids)
    who = _read_who(case_ids)
    cps = _read_cps(case_ids)

    # Respondent line is TULINENO == 1 in ATUS.
    r1 = rost[rost.TULINENO == 1].set_index("TUCASEID")
    resp = resp.set_index("TUCASEID")
    resp = resp.join(r1[["TEAGE", "TESEX", "TERRP"]], how="left")
    resp = resp.join(cps.set_index("TUCASEID")[["GEREG", "GESTFIPS", "HEHOUSUT", "HRHTYPE"]], how="left")
    resp = resp.reset_index()

    split = split_ids(resp.TUCASEID.astype(str), DEV_FRACTION, SEED)
    split_map = dict(zip(split.id, split.split))

    personas = pd.DataFrame({
        "person_id": resp.TUCASEID.astype(str) + "_1",
        "case_id": resp.TUCASEID.astype(str),
        "country": "US",
        "age": resp.TEAGE,
        "sex": resp.TESEX.map({1: "male", 2: "female"}),
        "role": "respondent",
        "employment": resp.apply(_employment, axis=1),
        "usual_hours": resp.TEHRUSLT,
        "spouse_present": resp.TRSPPRES == 1,
        "children_present": resp.TRHHCHILD == 1,
        "children_count": resp.TRCHILDNUM,
        "household_size": resp.TRNUMHOU,
        "region_code": resp.GEREG,
        "state_fips": resp.GESTFIPS,
        "housing_type_code": resp.HEHOUSUT,
        "household_type_code": resp.HRHTYPE,
        "diary_day": resp.TUDIARYDAY,
        "diary_date": resp.TUDIARYDATE,
        "weight": resp.TUFNWGTP,
        "split": resp.TUCASEID.astype(str).map(split_map),
    })
    save_parquet(personas, "atus_personas_2024.parquet", INPUTS, {
        "year": 2024, "holiday": 0, "dev_fraction": DEV_FRACTION, "seed": SEED,
    })

    # All roster members, for household composition and future persona sampling.
    members = rost.copy()
    members["case_id"] = members.TUCASEID.astype(str)

    def role_of(row):
        if row.TULINENO == 1:
            return "respondent"
        if row.TERRP in (19, 20):
            return "spouse"
        if row.TERRP in (21, 22, 23) or (pd.notna(row.TEAGE) and row.TEAGE < 18):
            return "child"
        return "other"

    members["role"] = members.apply(role_of, axis=1)
    members["sex"] = members.TESEX.map({1: "male", 2: "female"})
    members["split"] = members.case_id.map(split_map)
    members = members.rename(columns={"TEAGE": "age", "TERRP": "relationship_code", "TULINENO": "line"})
    save_parquet(
        members[["case_id", "line", "age", "sex", "relationship_code", "role", "split"]],
        "atus_household_members_2024.parquet", INPUTS,
        {"year": 2024, "holiday": 0},
    )

    # Activity mapping table for every observed 2024 code.
    codes = act.TRCODEP.astype("int64").astype(str).str.zfill(6)
    uniq = sorted(codes.unique())
    rows = []
    for code in uniq:
        at_home = map_atus(code, True)
        away = map_atus(code, False)
        rows.append({
            "trcodep": code,
            "tier1": code[:2],
            "tier2": code[:4],
            "activity_at_home": at_home,
            "activity_away": away,
            "activity_name": ACTIVITY_NAMES[at_home],
        })
    amap = pd.DataFrame(rows)
    save_csv(amap, "maps/atus_map.csv", INPUTS, {"year": 2024, "codes": len(rows)})

    # Activity grid: 144 ten-minute cells per respondent, 04:00 -> 04:00.
    act = act.copy()
    act["code"] = act.TRCODEP.astype("int64").astype(str).str.zfill(6)
    act["start"] = act.TUSTARTTIM.map(time_to_minutes_hhmmss)
    act["dur"] = act.TUACTDUR24.fillna(0).astype(int).clip(lower=0, upper=1440)
    # D-100: "away" is a known place other than home or a travel mode
    # (TEWHERE 2-32 except 89/99); no recorded place (sleep, grooming) is home.
    where = pd.to_numeric(act.TEWHERE, errors="coerce").fillna(-1).astype(int)
    away = (where >= 2) & ~where.isin([89, 99])
    act["at_home"] = ~away & ~act.code.str.startswith("18")
    act["activity"] = [map_atus(c, h) for c, h in zip(act.code, act.at_home)]

    # Presence at activity level from the Who file.
    spouse_codes = {19, 20}
    child_codes = {21, 22, 23}
    who["spouse"] = who.TUWHO_CODE.isin(spouse_codes)
    who["child"] = who.TUWHO_CODE.isin(child_codes)
    presence = who.groupby(["TUCASEID", "TUACTIVITY_N"], as_index=False)[["spouse", "child"]].max()
    act = act.merge(presence, on=["TUCASEID", "TUACTIVITY_N"], how="left")
    act[["spouse", "child"]] = act[["spouse", "child"]].fillna(False)

    n = len(resp)
    grid_act = np.full((n, 144), "A16", dtype=object)
    grid_home = np.zeros((n, 144), dtype=bool)
    grid_sp = np.zeros((n, 144), dtype=bool)
    grid_ch = np.zeros((n, 144), dtype=bool)
    order = {cid: i for i, cid in enumerate(resp.TUCASEID.astype(str))}
    for row in act.itertuples(index=False):
        i = order.get(str(row.TUCASEID))
        if i is None:
            continue
        start = int(row.start)
        end = start + int(row.dur)
        for m in range(start, end):
            cell = m % 1440 // 10
            grid_act[i, cell] = row.activity
            grid_home[i, cell] = bool(row.at_home)
            grid_sp[i, cell] = bool(row.spouse)
            grid_ch[i, cell] = bool(row.child)

    grid = pd.DataFrame({
        "case_id": np.repeat(resp.TUCASEID.astype(str).to_numpy(), 144),
        "minute": np.tile(np.arange(144), n),
        "activity": grid_act.reshape(-1),
        "at_home": grid_home.reshape(-1),
        "spouse_present": grid_sp.reshape(-1),
        "child_present": grid_ch.reshape(-1),
        "weight": np.repeat(resp.TUFNWGTP.to_numpy(), 144),
        "diary_day": np.repeat(resp.TUDIARYDAY.to_numpy(), 144),
        "split": np.repeat(resp.TUCASEID.astype(str).map(split_map).to_numpy(), 144),
    })
    save_parquet(grid, "atus_grid_2024.parquet", INPUTS, {
        "year": 2024, "holiday": 0, "cells": 144, "start": "04:00",
    })

    save_csv(split, "splits/atus_split.csv", INPUTS, {
        "seed": SEED, "dev_fraction": DEV_FRACTION,
    })
    return personas, grid, split


if __name__ == "__main__":
    p, g, s = build()
    print(f"ATUS personas={len(p)} grid={len(g)} split={s.split.value_counts().to_dict()}")
