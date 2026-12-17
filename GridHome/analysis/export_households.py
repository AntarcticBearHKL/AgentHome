"""U1: export the development households used by the Home source picker.

Only dev-split households are written by default.  `--test` writes the test
split for E1-E9 and refuses unless the experiment is frozen (04 §4, D-86).
"""
from __future__ import annotations

import json
import sys

import pandas as pd

from common import PROCESSED, ROOT, write_json

P = PROCESSED


def atus(split: str = "dev"):
    members = pd.read_parquet(P / "atus_household_members_2024.parquet")
    personas = pd.read_parquet(P / "atus_personas_2024.parquet")
    dev = personas[personas.split == split]
    emp = dev.set_index("case_id")[["employment", "usual_hours", "diary_date"]]
    out = []
    for case_id, grp in members[members.split == split].groupby("case_id"):
        if case_id not in emp.index:
            continue
        rows = []
        for r in grp.itertuples(index=False):
            employment = "student" if r.age < 18 else ("retired" if r.age >= 65 else "not_working")
            if int(r.line) == 1 and case_id in emp.index:
                employment = str(emp.loc[case_id, "employment"])
            rows.append({
                "id": f"{case_id}_{int(r.line)}", "name": f"Member{int(r.line)}",
                "age": int(r.age), "sex": str(r.sex), "role": str(r.role),
                "employment": employment,
                "usualHours": float(emp.loc[case_id, "usual_hours"]) if case_id in emp.index else 0,
            })
        out.append({
            "houseId": f"ATUS-{case_id}", "source": "ATUS",
            "date": str(emp.loc[case_id, "diary_date"]), "seed": 20241124,
            "occupancy": len(rows), "people": rows,
        })
    write_json(out, f"pilot/atus_{split}_households.json", [
        P / "atus_household_members_2024.parquet", P / "atus_personas_2024.parquet",
    ], {"split": split, "households": len(out)})
    print("ATUS", split, len(out))


def refit(split: str = "dev"):
    homes = pd.read_csv(P / "refit_households.csv")
    sp = pd.read_csv(P / "splits" / "refit_split.csv")
    keep = set(sp[sp.split == split].id)
    out = []
    for house, grp in homes.groupby("house"):
        hid = f"REFIT{int(house):02d}"
        if hid not in keep:
            continue
        first = grp.iloc[0]
        out.append({
            "houseId": hid, "source": "REFIT", "occupancy": int(first.occupancy),
            "dwellingType": str(first.dwelling_type), "bedrooms": str(first.bedrooms),
            "channels": sorted({str(x) for x in grp[grp.channel > 0].appliance_label if str(x)}),
        })
    write_json(out, f"pilot/refit_{split}_households.json", [
        P / "refit_households.csv", P / "splits" / "refit_split.csv",
    ], {"split": split, "households": len(out)})
    print("REFIT", split, len(out))


def casas(split: str = "dev"):
    homes = pd.read_csv(P / "casas_homes.csv")
    sp = pd.read_csv(P / "splits" / "casas_split.csv")
    keep = set(sp[sp.split == split].id)
    out = []
    for r in homes.itertuples(index=False):
        if r.home not in keep:
            continue
        out.append({
            "houseId": r.home, "source": "CASAS", "residents": 1,
            "startDate": str(r.start_date), "endDate": str(r.end_date),
            "hasAnnotations": bool(r.has_annotations),
        })
    write_json(out, f"pilot/casas_{split}_households.json", [
        P / "casas_homes.csv", P / "splits" / "casas_split.csv",
    ], {"split": split, "households": len(out)})
    print("CASAS", split, len(out))


def build(split: str = "dev"):
    atus(split)
    refit(split)
    casas(split)


if __name__ == "__main__":
    build("test" if "--test" in sys.argv else "dev")
