"""Export small JSON fixtures for the P5 pilot runner."""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from common import PROCESSED, write_meta

OUT = PROCESSED / "pilot"


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    personas = pd.read_parquet(PROCESSED / "atus_personas_2024.parquet")
    members = pd.read_parquet(PROCESSED / "atus_household_members_2024.parquet")
    dev = personas[personas.split == "dev"].sort_values("case_id").head(10)
    houses = []
    for _, p in dev.iterrows():
        m = members[members.case_id == p.case_id].sort_values("line")
        people = []
        for _, row in m.iterrows():
            role = row.role if row.role in ("respondent", "spouse", "child") else "other"
            employment = p.employment if role == "respondent" else ("student" if role == "child" else "not_working")
            people.append({
                "id": f"{p.case_id}_{int(row.line)}",
                "name": f"Member{int(row.line)}",
                "age": int(row.age) if pd.notna(row.age) else 30,
                "sex": row.sex if isinstance(row.sex, str) else "female",
                "role": role,
                "employment": employment,
                "usualHours": float(p.usual_hours) if pd.notna(p.usual_hours) else 0,
                "workplace": "mixed" if p.employment in ("full_time", "part_time") else "home",
            })
        if not people:
            people = [{"id": f"{p.case_id}_1", "name": "Member1", "age": 35, "sex": "female",
                       "role": "respondent", "employment": p.employment, "usualHours": 0, "workplace": "home"}]
        houses.append({
            "houseId": f"ATUS-{p.case_id}", "source": "ATUS", "date": "2024-03-11",
            "seed": 20241124, "occupancy": len(people), "people": people,
            "region": int(p.region_code) if pd.notna(p.region_code) else None,
            "diaryDay": int(p.diary_day) if pd.notna(p.diary_day) else None,
        })
    (OUT / "atus_households.json").write_text(json.dumps(houses, indent=2), encoding="utf-8")
    write_meta(OUT / "atus_households.json", [PROCESSED / "atus_personas_2024.parquet",
                                                 PROCESSED / "atus_household_members_2024.parquet"],
               {"n": len(houses), "split": "dev"})

    meta = pd.read_csv(PROCESSED / "refit_households.csv")
    refit = []
    for house, g in meta.groupby("house"):
        first = g.iloc[0]
        refit.append({
            "houseId": f"REFIT{int(house):02d}", "source": "REFIT",
            "occupancy": int(first.occupancy), "dwellingType": str(first.dwelling_type),
            "bedrooms": str(first.bedrooms), "channels": sorted(g[g.channel > 0].appliance_label.dropna().astype(str).tolist()),
        })
    (OUT / "refit_households.json").write_text(json.dumps(refit, indent=2), encoding="utf-8")
    write_meta(OUT / "refit_households.json", [PROCESSED / "refit_households.csv"], {"n": len(refit)})
    return houses, refit


if __name__ == "__main__":
    a, r = build()
    print("pilot fixtures", len(a), len(r))
