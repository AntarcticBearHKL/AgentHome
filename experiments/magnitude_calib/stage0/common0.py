"""阶段 0 公共函数。只读 runs/exp 与 data；只写 runs/magnitude_calib。

在 GridHome/analysis 下运行：
    PYTHONPATH=. .venv/Scripts/python.exe -B ../runs/magnitude_calib/stage0/<script>.py
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import numpy as np
import pandas as pd

from eval import refdata as R
from eval import events_eval as E

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                      # runs/magnitude_calib
EXP = ROOT.parent / "exp"               # runs/exp
OUT = ROOT / "results"
CACHE = ROOT / "cache"
SEED, BOOT = 20241124, 2000
HOLIDAYS = E.HOLIDAYS_2013
W_DAY = slice(10, 24)    # 09:00-16:00
W_EVE = slice(26, 32)    # 17:00-20:00


def load_accounting():
    """复用 accounting_correction/compute.py 的函数（只读），缓存改写到本文件夹。"""
    spec = importlib.util.spec_from_file_location("acct", EXP / "accounting_correction" / "compute.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.CACHE = CACHE / "device_halfhours"
    return m


def house_matrix(lclid: str, start="2013-01-01", end="2014-01-01") -> tuple[pd.DatetimeIndex, np.ndarray] | None:
    """一户的 04:00 起算日 × 48 个半小时 kWh 矩阵（缺失 > 2 个的日为 NaN 行）。缓存为 npz。"""
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / f"lcl_{lclid}.npz"
    if f.exists():
        z = np.load(f, allow_pickle=True)
        return pd.DatetimeIndex(z["days"]), z["m"]
    fr = R._lcl_house_frame(lclid)
    if fr is None:
        return None
    s = fr.set_index("DateTime").kwh
    s = pd.to_numeric(s[~s.index.duplicated()], errors="coerce")
    days = pd.date_range(start, end, freq="D", inclusive="left")
    idx = pd.date_range(days[0] + pd.Timedelta(hours=4, minutes=30), periods=len(days) * 48, freq="30min")
    v = s.reindex(idx).to_numpy(dtype=float).reshape(len(days), 48)
    out = np.full_like(v, np.nan)
    for i, row in enumerate(v):
        miss = np.isnan(row).sum()
        if miss <= 2:
            if miss:
                ok = np.flatnonzero(~np.isnan(row))
                row = np.interp(np.arange(48), ok, row[ok])
            out[i] = row
    np.savez_compressed(f, days=days.astype(str).to_numpy(), m=out)
    return days, out


def boot_mean(v, seed=SEED):
    v = np.asarray([x for x in v if x is not None and np.isfinite(x)], float)
    if not len(v):
        return {"n": 0}
    rng = np.random.default_rng(seed)
    m = v[rng.integers(0, len(v), (BOOT, len(v)))].mean(axis=1)
    return {"n": int(len(v)), "mean": float(v.mean()), "ci95": [float(np.quantile(m, .025)), float(np.quantile(m, .975))]}


def boot_cluster(rows: list[tuple[str, float]], seed=SEED):
    """按户整群重抽的均值（行 = 户日）。"""
    by: dict[str, list[float]] = {}
    for h, x in rows:
        by.setdefault(h, []).append(x)
    hs = sorted(by)
    if not hs:
        return {"n_houses": 0}
    allv = np.array([x for h in hs for x in by[h]])
    rng = np.random.default_rng(seed)
    ms = []
    for _ in range(BOOT):
        pick = rng.integers(0, len(hs), len(hs))
        ms.append(np.mean([x for i in pick for x in by[hs[i]]]))
    return {"n_houses": len(hs), "n_rows": int(len(allv)), "mean": float(allv.mean()),
            "ci95": [float(np.quantile(ms, .025)), float(np.quantile(ms, .975))]}


def dump(name: str, obj) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / name).write_text(json.dumps(obj, indent=1, default=float), encoding="utf-8")
