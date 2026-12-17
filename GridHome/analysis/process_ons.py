"""P1: ONS 2021 London household composition and size distributions."""
from __future__ import annotations

import pandas as pd

from common import EXTRACT, RAW, save_csv

TS003 = EXTRACT / "census2021-ts003-rgn.csv"
TS017 = EXTRACT / "census2021-ts017-rgn.csv"


def _pick(df, needles):
    for col in df.columns:
        low = str(col).lower()
        if all(n.lower() in low for n in needles):
            return col
    return None


def build():
    s3 = pd.read_csv(TS003)
    s17 = pd.read_csv(TS017)
    london3 = s3[s3["geography"].astype(str).str.strip().str.lower() == "london"]
    london17 = s17[s17["geography"].astype(str).str.strip().str.lower() == "london"]
    if london3.empty:
        london3 = s3[s3["geography code"].astype(str).str.startswith("E12000007")]
    if london17.empty:
        london17 = s17[s17["geography code"].astype(str).str.startswith("E12000007")]

    comp = []
    for _, row in london3.iterrows():
        for col in s3.columns:
            if str(col) in ("date", "geography", "geography code"):
                continue
            comp.append({
                "geography": row["geography"],
                "category": str(col).replace("Household composition: ", "").replace("; measures: Value", ""),
                "count": row[col],
            })
    save_csv(pd.DataFrame(comp), "ons_london_household_composition.csv", [TS003], {"source": "Census 2021 TS003"})

    size = []
    for _, row in london17.iterrows():
        for col in s17.columns:
            if str(col) in ("date", "geography", "geography code"):
                continue
            size.append({
                "geography": row["geography"],
                "category": str(col).replace("Household size: ", "").replace("; measures: Value", ""),
                "count": row[col],
            })
    save_csv(pd.DataFrame(size), "ons_london_household_size.csv", [TS017], {"source": "Census 2021 TS017"})

    # All regions, for sampling outside London if needed.
    regions = []
    for _, row in s3.iterrows():
        regions.append({
            "geography": row["geography"], "code": row["geography code"],
            "total_households": row[s3.columns[3]],
        })
    save_csv(pd.DataFrame(regions), "ons_regions.csv", [TS003], {"source": "Census 2021 TS003"})
    return comp, size


if __name__ == "__main__":
    c, s = build()
    print("ONS rows", len(c), len(s))
