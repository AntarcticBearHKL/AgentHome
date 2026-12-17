"""P1: CREST activity probabilities and occupancy transition matrices."""
from __future__ import annotations

import csv
from pathlib import Path

import openpyxl

from common import PROCESSED, RAW, save_csv, write_meta

XLSM = RAW / "crest" / "CREST_Demand_Model_v2.3.3.xlsm"


def _dump_sheet(wb, name: str, out_name: str):
    sh = wb[name]
    rows = []
    for row in sh.iter_rows(values_only=True):
        rows.append(["" if v is None else v for v in row])
    path = PROCESSED / out_name
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows(rows)
    write_meta(path, [XLSM], {"sheet": name}, rows=len(rows))
    return rows


def build():
    wb = openpyxl.load_workbook(XLSM, read_only=True, data_only=True)
    # ActivityStats: pull the labelled probability rows.
    sh = wb["ActivityStats"]
    activity_rows = []
    residents_rows = []
    for row in sh.iter_rows(values_only=True):
        if len(row) < 4:
            continue
        b, c, d = row[1], row[2], row[3]
        if isinstance(c, str) and c.startswith("Act_") and isinstance(d, (int, float)):
            activity_rows.append({"activity_name": b, "activity_key": c, "probability": d})
        if isinstance(b, (int, float)) and isinstance(c, (int, float)):
            residents_rows.append({"residents": int(b), "probability": c})
    save_csv(
        __import__("pandas").DataFrame(activity_rows),
        "crest_activity_stats.csv", [XLSM], {"sheet": "ActivityStats"},
    )
    save_csv(
        __import__("pandas").DataFrame(residents_rows),
        "crest_residents.csv", [XLSM], {"sheet": "ActivityStats"},
    )
    # Dump all 12 occupancy matrices as CSV grids.  They are small and this
    # preserves the published values exactly.
    for n in range(1, 7):
        for day, label in (("wd", "weekday"), ("we", "weekend")):
            sheet = f"tpm{n}_{day}"
            if sheet in wb.sheetnames:
                _dump_sheet(wb, sheet, f"crest/tpm{n}_{day}.csv")
    wb.close()
    return activity_rows


if __name__ == "__main__":
    print("CREST activities", len(build()))
