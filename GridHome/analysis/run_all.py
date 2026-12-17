"""Run the full P1 pipeline and write the small frozen mapping tables."""
from __future__ import annotations

import argparse
from pathlib import Path

import pandas as pd

from common import PROCESSED, RAW, save_csv
from mappings import write_mapping_tables

SEED = 20241124
DEV = 0.30


def build_maps():
    write_mapping_tables(PROCESSED / "maps")
    rows = []
    refit = PROCESSED / "refit_households.csv"
    if refit.exists():
        d = pd.read_csv(refit)
        for label, cls in sorted(set(zip(d.appliance_label.fillna(""), d.device_class))):
            if label and label not in ("???", "Unknown"):
                rows.append({"source": "REFIT", "label": label, "device_class": cls})
    uk = PROCESSED / "ukdale_standby.csv"
    if uk.exists():
        d = pd.read_csv(uk)
        for label, cls in sorted(set(zip(d.appliance_label.fillna(""), d.device_class))):
            if label and label not in ("???", "Unknown"):
                rows.append({"source": "UK-DALE", "label": label, "device_class": cls})
    save_csv(pd.DataFrame(rows).drop_duplicates(), "maps/appliance_map.csv",
             [RAW / "refit" / "MetaData_Tables.xlsx", RAW / "ukdale" / "ukdale.zip"],
             {"source": "REFIT MetaData_Tables.xlsx + UK-DALE labels.dat"})

    split = pd.DataFrame([
        {"dataset": "ATUS", "seed": SEED, "dev_fraction": DEV, "unit": "respondent household"},
        {"dataset": "CASAS", "seed": SEED, "dev_fraction": DEV, "unit": "home"},
        {"dataset": "REFIT", "seed": SEED, "dev_fraction": DEV, "unit": "home"},
        {"dataset": "LCL", "seed": SEED, "dev_fraction": DEV, "unit": "household"},
    ])
    save_csv(split, "maps/split_params.csv", [], {"seed": SEED, "dev_fraction": DEV})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-heavy", action="store_true", help="only rebuild maps")
    args = ap.parse_args()
    if not args.skip_heavy:
        import process_atus, process_casas, process_refit, process_ukdale, process_lcl
        import process_crest, process_ons, process_weather, make_name_pool, make_work_start
        print("== ATUS"); process_atus.build()
        print("== names"); make_name_pool.build()
        print("== work starts"); make_work_start.build()
        print("== CASAS"); process_casas.build()
        print("== REFIT"); process_refit.build()
        print("== UK-DALE"); process_ukdale.build()
        print("== LCL"); process_lcl.build()
        print("== CREST"); process_crest.build()
        print("== ONS"); process_ons.build()
        print("== weather"); process_weather.build()
    print("== maps", len(build_maps()))


if __name__ == "__main__":
    main()
