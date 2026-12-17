"""C5/D-64: extract the CREST v2.3.3 parameters we need.

Only reads the workbook; never writes into raw/.
"""
from __future__ import annotations

import csv
import json

import openpyxl

from common import PROCESSED, RAW, save_csv, write_meta

XLSM = RAW / "crest" / "CREST_Demand_Model_v2.3.3.xlsm"


def _num(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def appliances(wb):
    ws = wb["AppliancesAndWaterFixtures"]
    rows = []
    for row in ws.iter_rows(min_row=9, max_row=40, values_only=True):
        short = row[4]
        if not short:
            continue
        rows.append({
            "short": str(short),
            "category": str(row[1] or ""),
            "appliance": str(row[2] or ""),
            "proportion": _num(row[5]),
            "uk_proportion": _num(row[33]),
            "profile": str(row[6] or ""),
            "cycle_kwh": _num(row[16]),
            "cycle_minutes": _num(row[17]),
            "standby_w": _num(row[19]),
            "standby_kwh_year": _num(row[20]),
            "cycle_energy_year": _num(row[22]),
            "target_kwh_year": _num(row[21]),
            "target_cycles_year": _num(row[23]),
            "mean_power_w": _num(row[18]) if False else _num(row[31], 0.0),
        })
    save_csv(__import__("pandas").DataFrame(rows), "crest/appliances.csv", [XLSM], {
        "sheet": "AppliancesAndWaterFixtures", "rows": "9-40",
    })
    return rows


def activity_probabilities(wb):
    ws = wb["ActivityStats"]
    rows = []
    for row in ws.iter_rows(min_row=30, values_only=True):
        weekend = row[1]
        occupants = row[2]
        activity = row[3]
        if weekend not in (0, 1) or not isinstance(occupants, (int, float)) or not activity:
            continue
        if not str(activity).startswith("Act_"):
            continue
        for period in range(1, 145):
            value = row[3 + period]
            if value is None:
                continue
            rows.append({
                "weekend": int(weekend), "occupants": int(occupants),
                "period": period, "activity": str(activity),
                "probability": _num(value),
            })
    save_csv(__import__("pandas").DataFrame(rows), "crest/activity_probs.csv", [XLSM], {
        "sheet": "ActivityStats", "periods": 144,
    })
    return rows


def lighting(wb):
    ws = wb["bulbs"]
    rows = []
    for row in ws.iter_rows(min_row=11, max_row=110, values_only=True):
        house = row[0]
        if not isinstance(house, (int, float)):
            continue
        watts = [_num(v, 0) for v in row[2:44]]
        for fitting, w in enumerate(watts):
            if w > 0:
                rows.append({"house": int(house), "fitting": fitting + 1, "watts": w})
    save_csv(__import__("pandas").DataFrame(rows), "crest/lighting_bulbs.csv", [XLSM], {
        "sheet": "bulbs", "houses": 100,
    })
    config = []
    lc = wb["light_config"]
    for row in lc.iter_rows(min_row=35, max_row=45, values_only=True):
        if isinstance(row[3], (int, float)) and isinstance(row[4], (int, float)):
            config.append({"active_occupants": int(row[3]), "effective_occupancy": _num(row[4])})
    scalar = None
    for row in lc.iter_rows(min_row=23, max_row=25, values_only=True):
        if row[3] == "Calibration scalar":
            scalar = _num(row[5])
    save_csv(__import__("pandas").DataFrame(config), "crest/lighting_config.csv", [XLSM], {
        "sheet": "light_config", "calibration_scalar": scalar,
    })
    return rows, scalar


def build():
    wb = openpyxl.load_workbook(XLSM, read_only=True, data_only=True)
    a = appliances(wb)
    p = activity_probabilities(wb)
    l, scalar = lighting(wb)
    wb.close()
    summary = {"appliances": len(a), "activity_rows": len(p), "bulb_rows": len(l), "calibration_scalar": scalar}
    params = PROCESSED / "crest" / "params.json"
    params.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    write_meta(params, [XLSM], summary)
    print(summary)
    return summary


if __name__ == "__main__":
    build()
