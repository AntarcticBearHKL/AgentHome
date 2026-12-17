"""Shared helpers for the GridHome data pipeline.

Processed inputs live in ``GridHome/data/`` and each gets a sibling
``*.meta.json`` with the SHA-256 of every input file, the parameters, and the
row count.  Raw datasets and large intermediate files are not part of the
simulator folder: they are read from ``../data/raw`` and ``../data/work``
(override with GRIDHOME_RAW and GRIDHOME_WORK).  Results are read from
``../experiments/exp`` (override with GRIDHOME_EXP_DIR).
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any, Iterable

import pandas as pd

PIPELINE = Path(__file__).resolve().parent
ROOT = PIPELINE.parent              # the simulator folder
PROCESSED = ROOT / "data"
RAW = Path(os.environ.get("GRIDHOME_RAW") or ROOT.parent / "data" / "raw")
TMP = Path(os.environ.get("GRIDHOME_WORK") or ROOT.parent / "data" / "work")
EXTRACT = TMP / "extract"
HALFHOURLY = TMP / "lcl_halfhourly"  # one parquet per LCL household
EXPERIMENTS = Path(os.environ.get("GRIDHOME_EXP_DIR") or ROOT.parent / "experiments" / "exp")

for _p in (PROCESSED, PROCESSED / "maps", PROCESSED / "traces", TMP, EXTRACT):
    _p.mkdir(parents=True, exist_ok=True)


def sha256_file(path: str | Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def portable(p: str | Path) -> str:
    """A path without anything about this machine: relative to the raw, work or simulator folder."""
    p = Path(p).resolve()
    for name, base in (("raw", RAW), ("work", TMP), ("GridHome", ROOT)):
        try:
            return f"{name}/{p.relative_to(base.resolve()).as_posix()}"
        except ValueError:
            continue
    return p.name


def write_meta(
    output: str | Path,
    inputs: Iterable[str | Path],
    params: dict[str, Any],
    rows: int | None = None,
    extra: dict[str, Any] | None = None,
) -> Path:
    output = Path(output)
    meta = {
        "output": output.name,
        "inputs": {portable(p): sha256_file(p) for p in inputs},
        "params": params,
        "rows": rows,
    }
    if extra:
        meta.update(extra)
    mp = output.with_name(output.name + ".meta.json")
    mp.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    return mp


def save_parquet(
    df: pd.DataFrame,
    name: str,
    inputs: Iterable[str | Path],
    params: dict[str, Any],
    extra: dict[str, Any] | None = None,
) -> Path:
    path = PROCESSED / name
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(path, index=False, compression="zstd")
    write_meta(path, inputs, params, rows=len(df), extra=extra)
    return path


def save_csv(
    df: pd.DataFrame,
    name: str,
    inputs: Iterable[str | Path],
    params: dict[str, Any],
    extra: dict[str, Any] | None = None,
) -> Path:
    path = PROCESSED / name
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(path, index=False)
    write_meta(path, inputs, params, rows=len(df), extra=extra)
    return path


def seed_for(value: str, seed: int) -> int:
    h = hashlib.sha256(f"{seed}:{value}".encode()).hexdigest()
    return int(h[:16], 16)


def split_ids(ids: Iterable[str], dev_fraction: float, seed: int) -> pd.DataFrame:
    rows = []
    for value in sorted({str(x) for x in ids}):
        h = seed_for(value, seed) / 2**64
        rows.append({"id": value, "split": "dev" if h < dev_fraction else "test"})
    return pd.DataFrame(rows)


def write_json(obj: Any, name: str, inputs: Iterable[str | Path], params: dict[str, Any]) -> Path:
    path = PROCESSED / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False), encoding="utf-8")
    write_meta(path, inputs, params, rows=len(obj) if hasattr(obj, "__len__") else None)
    return path


def time_to_minutes_hhmmss(value: str) -> int:
    """Minutes after 04:00 for an ATUS HH:MM:SS timestamp."""
    hh, mm, ss = (int(x) for x in str(value).split(":"))
    minutes = hh * 60 + mm + (1 if ss >= 30 else 0)
    return (minutes - 4 * 60) % (24 * 60)


def episode_events(values: Iterable[float], threshold: float, gap: int) -> list[tuple[int, int]]:
    """Return (start, end) index pairs of above-threshold episodes.

    ``gap`` is the maximum number of below-threshold samples that still belong
    to the same episode (as in the design's cycle splitter).
    """
    values = list(values)
    episodes: list[tuple[int, int]] = []
    start: int | None = None
    below = 0
    for i, v in enumerate(values):
        if v > threshold:
            if start is None:
                start = i
            below = 0
        elif start is not None:
            below += 1
            if below > gap:
                episodes.append((start, i - below))
                start = None
                below = 0
    if start is not None:
        episodes.append((start, len(values) - 1))
    return [(a, b) for a, b in episodes if b > a]
