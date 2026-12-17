"""P1: UK-DALE trace library, lighting power, hob/oven levels, standby."""
from __future__ import annotations

import io
import json
import hashlib
import re
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from common import PROCESSED, RAW, save_csv, save_parquet, write_meta
from mappings import CYCLE_PARAMS, map_appliance

ZIP = RAW / "ukdale" / "ukdale.zip"
MAX_TRACES: int | None = None
MIN_ENERGY_WH = 0.5
WANTED = {
    1: ["washing_machine", "dishwasher", "tv", "kettle", "fridge", "microwave",
        "hair_dryer", "iron", "lighting_circuit", "kitchen_lights", "livingroom_s_lamp",
        "bedroom_d_lamp", "office_lamp1"],
    2: ["kettle", "washing_machine", "dish_washer", "fridge", "microwave",
        "toaster", "cooker"],
    5: ["kettle", "fridge_freezer", "oven", "electric_hob", "dishwasher",
        "washer_dryer", "hairdryer"],
}


def _labels(z: zipfile.ZipFile, house: int) -> dict[int, str]:
    text = z.read(f"house_{house}/labels.dat").decode("utf-8", "replace")
    out = {}
    for line in text.splitlines():
        parts = line.strip().split(maxsplit=1)
        if len(parts) == 2 and parts[0].isdigit():
            out[int(parts[0])] = parts[1].strip()
    return out


def _episodes(values: np.ndarray, threshold: float, gap: int):
    above = values > threshold
    if not above.any():
        return []
    d = np.diff(above.astype(np.int8), prepend=0, append=0)
    starts = np.where(d == 1)[0]
    ends = np.where(d == -1)[0]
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


def _read_channel(z: zipfile.ZipFile, house: int, channel: int):
    with z.open(f"house_{house}/channel_{channel}.dat") as fh:
        df = pd.read_csv(fh, sep=" ", header=None, names=["unix", "power"], usecols=[0, 1])
    # UK-DALE is nominally 6 s; keep only plausible timestamps and non-negative power.
    df = df[(df.unix > 0) & (df.power >= 0)]
    return df.unix.to_numpy(dtype=np.int64), df.power.to_numpy(dtype=np.float32)


def build():
    trace_rows, long_rows, standby, lighting, levels = [], [], [], [], []
    cycle_counts = []
    with zipfile.ZipFile(ZIP) as z:
        for house in (1, 2, 5):
            labels = _labels(z, house)
            for ch, label in sorted(labels.items()):
                if ch == 1:
                    continue
                wanted = any(w == label or w in label for w in WANTED[house])
                # individual lamps are matched by the lamp substring
                if not wanted and "lamp" not in label and "light" not in label:
                    continue
                cls = map_appliance(label)
                if cls == "other" and "light" not in label and "lamp" not in label:
                    continue
                try:
                    unix, vals = _read_channel(z, house, ch)
                except Exception as exc:  # pragma: no cover - data-dependent
                    print(f"UK-DALE skip house{house} ch{ch} {label}: {exc}")
                    continue
                if len(unix) < 10:
                    continue
                params = CYCLE_PARAMS.get(cls, CYCLE_PARAMS["other"])
                threshold = float(params["threshold_w"])
                # 6 s sampling
                gap = max(1, int(params["gap_samples"] * 8 / 6))
                eps = _episodes(vals, threshold, gap)
                kept = []
                for s, e in eps:
                    dur_min = (int(unix[e - 1]) - int(unix[s])) / 60.0 if e > s else 0
                    if dur_min < params["min_minutes"]:
                        continue
                    if kept and int(unix[s]) - int(unix[kept[-1][1] - 1]) < 300:
                        continue
                    kept.append((s, e))
                if MAX_TRACES and len(kept) > MAX_TRACES:
                    idx = np.linspace(0, len(kept) - 1, MAX_TRACES).round().astype(int)
                    kept = [kept[i] for i in idx]
                produced = 0
                for n, (s, e) in enumerate(kept):
                    seg_u, seg_w = unix[s:e], vals[s:e]
                    if len(seg_u) < 2:
                        continue
                    minute_w = _minute_trace(seg_u, seg_w)
                    energy = float(np.sum(seg_w) * 6 / 3600.0)
                    if energy < MIN_ENERGY_WH or len(minute_w) == 0:
                        continue
                    trace = {
                        "trace_id": f"ukdale{house}_{ch}_{n}",
                        "source": "UK-DALE",
                        "house": f"UKDALE{house}",
                        "channel": ch,
                        "appliance_label": label,
                        "device_class": cls,
                        "start": pd.to_datetime(int(seg_u[0]), unit="s", utc=True).isoformat(),
                        "duration_min": round((int(seg_u[-1]) - int(seg_u[0])) / 60.0, 2),
                        "energy_wh": round(energy, 3),
                        "mean_w": round(float(seg_w.mean()), 2),
                        "power_w": [round(float(x), 2) for x in minute_w],
                    }
                    trace_rows.append(trace)
                    produced += 1
                    for i, w in enumerate(trace["power_w"]):
                        long_rows.append({
                            "trace_id": trace["trace_id"], "minute": i, "power_w": w,
                            "source": "UK-DALE", "house": trace["house"],
                            "device_class": cls,
                        })
                off = vals[vals <= max(threshold, 1.0)]
                if len(off):
                    standby.append({
                        "source": "UK-DALE", "house": f"UKDALE{house}", "channel": ch,
                        "appliance_label": label, "device_class": cls,
                        "standby_w": round(float(np.median(off)), 2), "samples": int(len(off)),
                    })
                on = vals[vals > threshold]
                if "light" in label or "lamp" in label:
                    if len(on):
                        lighting.append({
                            "house": f"UKDALE{house}", "channel": ch, "label": label,
                            "median_on_w": round(float(np.median(on)), 2),
                            "p90_on_w": round(float(np.quantile(on, 0.9)), 2),
                            "samples_on": int(len(on)),
                        })
                if cls in ("hob", "oven") and len(on):
                    levels.append({
                        "house": f"UKDALE{house}", "channel": ch, "label": label,
                        "p25_w": round(float(np.quantile(on, 0.25)), 1),
                        "p50_w": round(float(np.quantile(on, 0.50)), 1),
                        "p75_w": round(float(np.quantile(on, 0.75)), 1),
                        "samples_on": int(len(on)),
                    })
                print(f"UK-DALE house{house} ch{ch} {label} ({cls}): {len(kept)} traces")
                cycle_counts.append({
                    "house": f"UKDALE{house}", "channel": ch, "device_class": cls,
                    "cycles": len(kept), "traces": produced,
                })

    traces = pd.DataFrame(trace_rows)
    save_parquet(pd.DataFrame(long_rows), "traces/ukdale_trace_points.parquet", [ZIP], {
        "max_traces_per_channel": MAX_TRACES,
    })
    save_parquet(traces.drop(columns=["power_w"]), "traces/ukdale_traces.parquet", [ZIP], {
        "max_traces_per_channel": MAX_TRACES,
    })
    save_csv(pd.DataFrame(cycle_counts), "traces/ukdale_cycle_counts.csv", [ZIP], {
        "source": "UK-DALE", "cap": MAX_TRACES,
    })
    save_csv(pd.DataFrame(standby), "ukdale_standby.csv", [ZIP], {"source": "UK-DALE"})
    save_csv(pd.DataFrame(lighting), "ukdale_lighting_power.csv", [ZIP], {"source": "UK-DALE"})
    save_csv(pd.DataFrame(levels), "ukdale_hob_levels.csv", [ZIP], {"source": "UK-DALE"})

    # Combined trace library for the deterministic kernel (arrays + metadata).
    combined = []
    for df_name in ("traces/refit_traces.parquet", "traces/ukdale_traces.parquet"):
        p = PROCESSED / df_name
        if p.exists():
            combined.append(pd.read_parquet(p))
    if combined:
        all_t = pd.concat(combined, ignore_index=True)
        lib = {}
        # Load arrays from long point tables to avoid duplicating them in parquet.
        for name in ("traces/refit_trace_points.parquet", "traces/ukdale_trace_points.parquet"):
            p = PROCESSED / name
            if not p.exists():
                continue
            pts = pd.read_parquet(p)
            for tid, grp in pts.groupby("trace_id", sort=False):
                lib[tid] = [round(float(x), 2) for x in grp.sort_values("minute").power_w]
        out = []
        for row in all_t.itertuples(index=False):
            out.append({
                "trace_id": row.trace_id, "source": row.source, "house": row.house,
                "device_class": row.device_class, "appliance_label": row.appliance_label,
                "duration_min": row.duration_min, "energy_wh": row.energy_wh,
                "mean_w": row.mean_w, "power_w": lib.get(row.trace_id, []),
            })
        path = PROCESSED / "traces" / "trace_library.json"
        payload = json.dumps(out, ensure_ascii=False)
        path.write_text(payload, encoding="utf-8")
        write_meta(path, [ZIP], {"traces": len(out)}, rows=len(out))
        # D-66: the cache is losslessly generated from the full parquet files
        # and carries their count and hash for the kernel's startup check.
        h = hashlib.sha256()
        full_count = 0
        for name in ("traces/refit_traces.parquet", "traces/ukdale_traces.parquet"):
            p = PROCESSED / name
            if p.exists():
                h.update(p.read_bytes())
        for name in ("traces/refit_trace_points.parquet", "traces/ukdale_trace_points.parquet"):
            p = PROCESSED / name
            if p.exists():
                h.update(p.read_bytes())
        full_count = len(out)
        manifest = {
            "count": full_count,
            "cache_sha256": hashlib.sha256(payload.encode("utf-8")).hexdigest(),
            "full_sha256": h.hexdigest(),
            "sources": ["REFIT", "UK-DALE"],
            "cap": None,
        }
        (PROCESSED / "traces" / "trace_library.manifest.json").write_text(
            json.dumps(manifest, indent=2), encoding="utf-8")
        write_meta(PROCESSED / "traces" / "trace_library.manifest.json", [ZIP], manifest)
        save_csv(pd.DataFrame(out).drop(columns=["power_w"]), "traces/trace_index.csv", [ZIP], {
            "traces": len(out),
        })
    return traces


if __name__ == "__main__":
    t = build()
    print(f"UK-DALE traces={len(t)}")
