"""F5: materialise LCL half-hourly load as one parquet per household."""
from __future__ import annotations

import shutil
import time
from pathlib import Path

import duckdb

from common import HALFHOURLY, PROCESSED, TMP, RAW, write_meta

SRC = TMP / "lcl" / "Small LCL Data" / "*.csv"
OUT = HALFHOURLY


def build():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute("PRAGMA threads=8")
    t = time.time()
    con.execute(f"""
        COPY (
          SELECT LCLid, stdorToU, DateTime,
                 TRY_CAST("KWH/hh (per half hour)" AS DOUBLE) AS kwh
          FROM read_csv_auto('{SRC}', union_by_name=true)
        ) TO '{OUT}' (FORMAT PARQUET, PARTITION_BY (LCLid), OVERWRITE_OR_IGNORE)
    """)
    con.close()
    meta = PROCESSED / "lcl_halfhourly_by_house.parquet.meta.json"
    write_meta(meta, [RAW / "lcl" / "Partitioned_LCL_Data.zip"], {
        "partitions": "LCLid", "seconds": round(time.time() - t, 1),
    })
    print("LCL per-house", round(time.time() - t, 1), "s")
    return OUT


if __name__ == "__main__":
    build()
