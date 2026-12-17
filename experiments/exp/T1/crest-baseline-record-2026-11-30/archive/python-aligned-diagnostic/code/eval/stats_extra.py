"""Confidence intervals, paired condition tests and the base-load split (04 §3.1, §3.8).

- FR CI: resample the simulated household-days with replacement (1,000 draws by
  default), keeping the real reference and its noise floor fixed.
- Paired tests: Ours vs each baseline on the households both have, resampling
  households jointly; one-sided p = share of draws where Ours is not better
  (FR_ours - FR_base >= 0).  Holm within the PA family (path A) and the PB
  family (path B), as pre-registered.
- Base-load split: the same rule for simulated and real days.  Base load = the
  10th-percentile power of the day x 24 h; behaviour-driven load = the rest.
"""
from __future__ import annotations

import numpy as np

from eval.metrics import holm

SEED = 20241124


def fr_ci(dist, metric: str, sim: list, real: list, noise: float, draws: int = 1000, seed: int = SEED) -> list[float] | None:
    if not noise or not np.isfinite(noise) or len(sim) < 4:
        return None
    rng = np.random.default_rng(seed)
    vals = []
    for _ in range(draws):
        idx = rng.integers(0, len(sim), len(sim))
        d = dist(metric, [sim[i] for i in idx], real)
        if np.isfinite(d):
            vals.append(d / noise)
    if len(vals) < draws // 2:
        return None
    return [float(np.quantile(vals, 0.025)), float(np.quantile(vals, 0.975))]


def paired(dist, metric: str, ours: dict, base: dict, real: dict, noise: float, draws: int = 1000, seed: int = SEED) -> dict | None:
    """ours/base/real: {key: item}; keys are households (E1) or house-days (E2)."""
    keys = sorted(set(ours) & set(base) & set(real))
    if len(keys) < 6 or not noise:
        return None
    rng = np.random.default_rng(seed)

    def fr(cond: dict, ks) -> float:
        return dist(metric, [cond[k] for k in ks], [real[k] for k in ks]) / noise
    obs = fr(ours, keys) - fr(base, keys)
    diffs = []
    for _ in range(draws):
        ks = [keys[i] for i in rng.integers(0, len(keys), len(keys))]
        diffs.append(fr(ours, ks) - fr(base, ks))
    diffs = np.array(diffs)
    return {"n": len(keys), "delta": float(obs), "ci": [float(np.quantile(diffs, .025)), float(np.quantile(diffs, .975))],
            "p_one_sided": float(np.mean(diffs >= 0))}


def holm_family(tests: dict[str, dict]) -> dict[str, dict]:
    pv = {k: v["p_one_sided"] for k, v in tests.items() if v}
    for k, p in holm(pv).items():
        tests[k]["p_holm"] = p
    return tests


def base_split_minutes(total_w: np.ndarray) -> tuple[float, float]:
    """(base kWh, behaviour kWh) for a 1,440-minute day."""
    day = float(total_w.sum()) / 60000
    base = float(np.percentile(total_w, 10)) * 24 / 1000
    return base, max(0.0, day - base)


def base_split_half(half_kwh: np.ndarray) -> tuple[float, float]:
    """(base kWh, behaviour kWh) for 48 half-hour values."""
    day = float(half_kwh.sum())
    base = float(np.percentile(half_kwh, 10)) * 48
    return base, max(0.0, day - base)
