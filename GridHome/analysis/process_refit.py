"""P1: REFIT metadata, 1-minute trace library, standby, fridge days, dates, split."""
from __future__ import annotations

import math
import re
from pathlib import Path

import numpy as np
import openpyxl
import pandas as pd

from common import EXTRACT, PROCESSED, RAW, save_csv, save_parquet, split_ids
from mappings import CYCLE_PARAMS, map_appliance

SEED = 20241124
DEV_FRACTION = 0.30
REFIT_DIR = EXTRACT.parent / "refit"
XLSX = RAW / "refit" / "MetaData_Tables.xlsx"
MAX_TRACES_PER_CHANNEL: int | None = None
CYCLE_COUNTS: list[dict] = []
MIN_ENERGY_WH = 0.5


def _clean(v):
    if v is None:
        return ""
    return str(v).replace("\t", " ").strip()


def read_metadata():
    wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
    sh = wb["Sheet1"]
    houses = {}
    for row in sh.iter_rows(min_row=3, values_only=True):
        if row[0] is None:
            continue
        h = int(str(row[0]).strip())
        houses[h] = {
            "house": h,
            "occupancy": int(str(row[1]).strip()),
            "construction": _clean(row[2]),
            "appliances_owned": int(row[3]) if row[3] is not None else None,
            "dwelling_type": _clean(row[4]),
            "bedrooms": _clean(row[5]),
        }
    channels = {h: {} for h in houses}
    for h in houses:
        sheet = f"House {h}"
        if sheet not in wb.sheetnames:
            continue
        for row in wb[sheet].iter_rows(values_only=True):
            if row[0] is None:
                continue
            idx = int(row[0])
            channels[h][idx] = _clean(row[1])
    wb.close()
    rows = []
    for h, meta in sorted(houses.items()):
        ch = channels[h]
        for i in range(10):
            label = ch.get(i, "")
            rows.append({
                **meta,
                "channel": i,
                "appliance_label": label,
                "device_class": "aggregate" if i == 0 else map_appliance(label),
                "readable": bool(label) and label not in ("???", "Unknown"),
            })
    return pd.DataFrame(rows), houses


def _episodes(values: np.ndarray, threshold: float, gap: int):
    above = values > threshold
    if not above.any():
        return []
    d = np.diff(above.astype(np.int8), prepend=0, append=0)
    starts = np.where(d == 1)[0]
    ends = np.where(d == -1)[0]  # exclusive
    merged = []
    for s, e in zip(starts, ends):
        if merged and s - merged[-1][1] <= gap:
            merged[-1] = (merged[-1][0], e)
        else:
            merged.append((int(s), int(e)))
    return merged


def _minute_trace(unix: np.ndarray, watts: np.ndarray):
    if len(unix) == 0:
        return np.array([])
    minutes = ((unix - unix[0]) // 60).astype(np.int64)
    n = int(minutes.max()) + 1
    sums = np.bincount(minutes, weights=watts, minlength=n)
    counts = np.bincount(minutes, minlength=n)
    return np.divide(sums, counts, out=np.zeros(n), where=counts > 0)


def _read_house(path: Path):
    cols = ["Unix", "Aggregate"] + [f"Appliance{i}" for i in range(1, 10)]
    df = pd.read_csv(path, usecols=cols, low_memory=False)
    return df


def process_house(path: Path, house_meta: pd.DataFrame, houses: dict):
    h = int(re.search(r"House(\d+)", path.stem).group(1))
    df = _read_house(path)
    unix = df.Unix.to_numpy(dtype=np.int64)
    t0, t1 = int(unix.min()), int(unix.max())
    mid = t0 + (t1 - t0) // 2
    lib = unix <= mid
    ch_meta = house_meta[house_meta.house == h].set_index("channel")
    trace_rows, standby_rows, fridge_rows = [], [], []
    for channel in range(1, 10):
        if channel not in ch_meta.index:
            continue
        label = ch_meta.loc[channel, "appliance_label"]
        cls = map_appliance(label)
        if cls == "other" and label in ("", "???"):
            continue
        col = f"Appliance{channel}"
        if col not in df:
            continue
        vals = df[col].to_numpy(dtype=np.float32)
        lib_vals = vals[lib]
        lib_unix = unix[lib]
        params = CYCLE_PARAMS.get(cls, CYCLE_PARAMS["other"])
        threshold = float(params["threshold_w"])
        gap_samples = int(params["gap_samples"])
        gap_seconds = gap_samples * 8
        episodes = _episodes(lib_vals, threshold, gap_samples)
        # Keep episodes separated by at least 5 minutes and above min duration.
        kept = []
        for s, e in episodes:
            dur_min = (lib_unix[e - 1] - lib_unix[s]) / 60.0 if e > s else 0
            if dur_min < params["min_minutes"]:
                continue
            # remove obvious merge-over-long gaps already handled by splitter
            if kept and lib_unix[s] - lib_unix[kept[-1][1] - 1] < 300:
                continue
            kept.append((s, e))
        if MAX_TRACES_PER_CHANNEL and len(kept) > MAX_TRACES_PER_CHANNEL:
            idx = np.linspace(0, len(kept) - 1, MAX_TRACES_PER_CHANNEL).round().astype(int)
            kept = [kept[i] for i in idx]
        produced = 0
        for n, (s, e) in enumerate(kept):
            seg_u = lib_unix[s:e]
            seg_w = lib_vals[s:e]
            if len(seg_u) < 2:
                continue
            minute_w = _minute_trace(seg_u, seg_w)
            energy = float(np.sum(seg_w) * 8 / 3600.0)
            if energy < MIN_ENERGY_WH or len(minute_w) == 0:
                continue
            trace_rows.append({
                "trace_id": f"refit{h}_{channel}_{n}",
                "source": "REFIT",
                "house": f"REFIT{h:02d}",
                "channel": channel,
                "appliance_label": label,
                "device_class": cls,
                "start": pd.to_datetime(int(seg_u[0]), unit="s", utc=True).isoformat(),
                "duration_min": round((int(seg_u[-1]) - int(seg_u[0])) / 60.0, 2),
                "energy_wh": round(energy, 3),
                "mean_w": round(float(seg_w.mean()), 2),
                "power_w": [round(float(x), 2) for x in minute_w],
            })
            produced += 1
        CYCLE_COUNTS.append({
            "house": f"REFIT{h:02d}", "channel": channel, "device_class": cls,
            "cycles": len(kept), "traces": produced,
        })
        # standby: lower quartile of below-threshold samples
        off = lib_vals[lib_vals <= max(threshold, 1.0)]
        if len(off):
            standby_rows.append({
                "source": "REFIT", "house": f"REFIT{h:02d}", "channel": channel,
                "appliance_label": label, "device_class": cls,
                "standby_w": round(float(np.median(off)), 2),
                "samples": int(len(off)),
            })
        # one-day fridge/freezer curves from the first half
        if cls in ("fridge", "freezer"):
            good_days = []
            day0 = (t0 // 86400) * 86400
            for day in range(day0, mid, 86400):
                sel = (unix >= day) & (unix < day + 86400)
                if sel.sum() > 5_000:
                    good_days.append(day)
            if good_days:
                take = np.linspace(0, len(good_days) - 1, min(4, len(good_days))).round().astype(int)
                for di in take:
                    day = good_days[int(di)]
                    sel = (unix >= day) & (unix < day + 86400)
                    mw = _minute_trace(unix[sel], vals[sel])
                    if len(mw) < 1200:
                        continue
                    for minute, w in enumerate(mw):
                        fridge_rows.append({
                            "source": "REFIT", "house": f"REFIT{h:02d}", "channel": channel,
                            "device_class": cls, "date": pd.to_datetime(day, unit="s", utc=True).date().isoformat(),
                            "minute": minute, "power_w": round(float(w), 2),
                        })
    return trace_rows, standby_rows, fridge_rows, t0, t1, mid


def build():
    meta, houses = read_metadata()
    save_csv(meta, "refit_households.csv", [XLSX], {"houses": len(houses)})

    all_traces, all_standby, all_fridge, dates = [], [], [], []
    CYCLE_COUNTS.clear()
    for path in sorted(REFIT_DIR.glob("CLEAN_House*.csv")):
        h = int(re.search(r"House(\d+)", path.stem).group(1))
        tr, st, fr, t0, t1, mid = process_house(path, meta, houses)
        all_traces += tr
        all_standby += st
        all_fridge += fr
        # comparison dates: every date in the last 50% of the recording
        d0 = pd.to_datetime(mid, unit="s", utc=True).date()
        d1 = pd.to_datetime(t1, unit="s", utc=True).date()
        for d in pd.date_range(d0, d1, freq="D"):
            dates.append({"house": f"REFIT{h:02d}", "date": d.date().isoformat(), "period": "comparison"})
        dl0 = pd.to_datetime(t0, unit="s", utc=True).date()
        dl1 = pd.to_datetime(mid - 86400, unit="s", utc=True).date()
        for d in pd.date_range(dl0, dl1, freq="D"):
            dates.append({"house": f"REFIT{h:02d}", "date": d.date().isoformat(), "period": "library"})
        print(f"REFIT House{h}: traces={len(tr)} standby={len(st)} fridge={len(fr)}")

    traces = pd.DataFrame(all_traces)
    # Long table for Python analysis.
    long_rows = []
    for row in all_traces:
        for i, w in enumerate(row["power_w"]):
            long_rows.append({
                "trace_id": row["trace_id"], "minute": i, "power_w": w,
                "source": row["source"], "house": row["house"],
                "device_class": row["device_class"],
            })
    long_df = pd.DataFrame(long_rows)
    save_parquet(long_df, "traces/refit_trace_points.parquet", [XLSX], {
        "max_traces_per_channel": MAX_TRACES_PER_CHANNEL,
    })
    save_parquet(traces.drop(columns=["power_w"]), "traces/refit_traces.parquet", [XLSX], {
        "max_traces_per_channel": MAX_TRACES_PER_CHANNEL,
    })
    save_csv(pd.DataFrame(CYCLE_COUNTS), "traces/refit_cycle_counts.csv", [XLSX], {
        "source": "REFIT", "cap": MAX_TRACES_PER_CHANNEL,
    })
    save_csv(pd.DataFrame(all_standby), "refit_standby.csv", [XLSX], {"source": "REFIT"})
    save_csv(pd.DataFrame(all_fridge), "traces/refit_fridge_days.csv", [XLSX], {"source": "REFIT"})
    dates_df = pd.DataFrame(dates)
    save_csv(dates_df, "refit_dates.csv", [XLSX], {"source": "REFIT"})

    split = split_ids([f"REFIT{h:02d}" for h in sorted(houses)], DEV_FRACTION, SEED)
    save_csv(split, "splits/refit_split.csv", [XLSX], {"seed": SEED, "dev_fraction": DEV_FRACTION})
    return meta, traces, dates_df, split


if __name__ == "__main__":
    m, t, d, s = build()
    print(f"REFIT households={len(m)//10} traces={len(t)} dates={len(d)} split={s.split.value_counts().to_dict()}")
