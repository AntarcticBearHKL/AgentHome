"""P1: LCL household lists, 2013 daily totals, half-hourly sample, split; tariffs."""
from __future__ import annotations

import json
from pathlib import Path

import duckdb
import pandas as pd

from common import PROCESSED, RAW, TMP, save_csv, save_parquet, split_ids

SEED = 20241124
DEV_FRACTION = 0.30
LCL_DIR = TMP / "lcl"
ZIP = RAW / "lcl" / "Partitioned_LCL_Data.zip"
TARIFF = RAW / "lcl" / "Tariffs.xlsx"
CSV_GLOB = str(LCL_DIR / "Small LCL Data" / "*.csv")


def build_tariffs():
    df = pd.read_excel(TARIFF, sheet_name="Sheet1")
    df["TariffDateTime"] = pd.to_datetime(df.TariffDateTime)
    df = df.sort_values("TariffDateTime")
    df["date"] = df.TariffDateTime.dt.date.astype(str)
    df["half_hour"] = df.TariffDateTime.dt.hour * 2 + (df.TariffDateTime.dt.minute // 30)
    # Group consecutive High half-hours into events.
    events = []
    cur = None
    for row in df.itertuples(index=False):
        is_high = str(row.Tariff).lower() == "high"
        if is_high and cur is None:
            cur = {"start": row.TariffDateTime, "end": row.TariffDateTime, "half_hours": 1}
        elif is_high:
            cur["end"] = row.TariffDateTime
            cur["half_hours"] += 1
        elif cur is not None:
            events.append(cur)
            cur = None
    if cur is not None:
        events.append(cur)
    ev = pd.DataFrame([{
        "event_id": i + 1,
        "start": e["start"].isoformat(),
        "end": e["end"].isoformat(),
        "date": e["start"].date().isoformat(),
        "half_hours": e["half_hours"],
        "hours": e["half_hours"] / 2,
    } for i, e in enumerate(events)])
    save_csv(ev, "lcl_price_events.csv", [TARIFF], {"source": "LCL Tariffs.xlsx"})
    save_parquet(df[["TariffDateTime", "Tariff", "date", "half_hour"]], "lcl_tariff_2013.parquet", [TARIFF], {
        "rows": len(df), "year": 2013,
    })
    return df, ev


def build_loads():
    con = duckdb.connect()
    con.execute("PRAGMA threads=8")
    rel = f"read_csv_auto('{CSV_GLOB}', union_by_name=true)"
    # Household list and group sizes.
    hh = con.execute(f"""
        SELECT LCLid, stdorToU, COUNT(*) AS rows,
               MIN(DateTime) AS first_dt, MAX(DateTime) AS last_dt
        FROM {rel}
        GROUP BY 1,2
    """).df()
    hh.columns = ["lclid", "group", "rows", "first_dt", "last_dt"]
    save_parquet(hh, "lcl_households.parquet", [ZIP], {
        "source": "LCL", "households": len(hh), "groups": hh.group.value_counts().to_dict(),
    })
    split = split_ids(hh.lclid, DEV_FRACTION, SEED)
    save_csv(split, "splits/lcl_split.csv", [ZIP], {"seed": SEED, "dev_fraction": DEV_FRACTION})

    # Daily totals for 2013 (all households).
    daily = con.execute(f"""
        SELECT LCLid, stdorToU, CAST(DateTime AS DATE) AS date,
               SUM(TRY_CAST("KWH/hh (per half hour)" AS DOUBLE)) AS kwh
        FROM {rel}
        WHERE DateTime >= TIMESTAMP '2013-01-01' AND DateTime < TIMESTAMP '2014-01-01'
        GROUP BY 1,2,3
    """).df()
    daily.columns = ["lclid", "group", "date", "kwh"]
    save_parquet(daily, "lcl_daily_2013.parquet", [ZIP], {"year": 2013, "rows": len(daily)})

    # Half-hourly sample: 300 deterministic households, balanced-ish by group.
    sample_ids = sorted(hh.lclid.unique())
    # deterministic sample by hash
    sample_ids = sorted(sample_ids, key=lambda x: __import__("hashlib").sha256(f"{SEED}:{x}".encode()).hexdigest())[:300]
    ids_sql = ",".join("'" + x.replace("'", "''") + "'" for x in sample_ids)
    sample = con.execute(f"""
        SELECT LCLid, stdorToU, DateTime, TRY_CAST("KWH/hh (per half hour)" AS DOUBLE) AS kwh
        FROM {rel}
        WHERE DateTime >= TIMESTAMP '2013-01-01' AND DateTime < TIMESTAMP '2014-01-01'
          AND LCLid IN ({ids_sql})
    """).df()
    sample.columns = ["lclid", "group", "datetime", "kwh"]
    save_parquet(sample, "lcl_halfhourly_2013_sample.parquet", [ZIP], {
        "year": 2013, "households": len(sample_ids),
    })
    con.close()
    return hh, daily, sample, split


def build():
    tariff, events = build_tariffs()
    hh, daily, sample, split = build_loads()
    return tariff, events, hh, daily, sample, split


if __name__ == "__main__":
    t, e, hh, d, s, sp = build()
    print(f"LCL groups={hh.group.value_counts().to_dict()} events={len(e)} daily={len(d)} sample={len(s)}")
