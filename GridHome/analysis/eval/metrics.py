"""Evaluation metrics from 04 §3.  Pure numpy/scipy/sklearn functions."""
from __future__ import annotations

import numpy as np
from scipy.stats import wasserstein_distance
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import train_test_split


def jsd(p: np.ndarray, q: np.ndarray, eps: float = 1e-12) -> float:
    p = np.asarray(p, dtype=float) + eps
    q = np.asarray(q, dtype=float) + eps
    p = p / p.sum()
    q = q / q.sum()
    m = 0.5 * (p + q)
    return float(0.5 * np.sum(p * np.log2(p / m)) + 0.5 * np.sum(q * np.log2(q / m)))


def w1(a: np.ndarray, b: np.ndarray) -> float:
    return float(wasserstein_distance(np.asarray(a).ravel(), np.asarray(b).ravel()))


def mmd_rbf(x: np.ndarray, y: np.ndarray) -> float:
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=float)
    if x.ndim == 1:
        x = x[:, None]
    if y.ndim == 1:
        y = y[:, None]
    z = np.vstack([x, y])
    pairwise = np.sum((z[:, None, :] - z[None, :, :]) ** 2, axis=2)
    med = np.median(pairwise[pairwise > 0]) if np.any(pairwise > 0) else 1.0
    gamma = 1.0 / max(med, 1e-9)
    k_xx = np.exp(-gamma * np.sum((x[:, None, :] - x[None, :, :]) ** 2, axis=2))
    k_yy = np.exp(-gamma * np.sum((y[:, None, :] - y[None, :, :]) ** 2, axis=2))
    k_xy = np.exp(-gamma * np.sum((x[:, None, :] - y[None, :, :]) ** 2, axis=2))
    return float(k_xx.mean() + k_yy.mean() - 2 * k_xy.mean())


def c2st_auc(real: np.ndarray, sim: np.ndarray, seed: int = 20241124) -> float:
    real = np.asarray(real, dtype=float)
    sim = np.asarray(sim, dtype=float)
    if real.ndim == 1:
        real = real[:, None]
    if sim.ndim == 1:
        sim = sim[:, None]
    x = np.vstack([real, sim])
    y = np.r_[np.zeros(len(real)), np.ones(len(sim))]
    x_tr, x_te, y_tr, y_te = train_test_split(x, y, test_size=0.3, random_state=seed, stratify=y)
    clf = GradientBoostingClassifier(random_state=seed)
    clf.fit(x_tr, y_tr)
    return float(roc_auc_score(y_te, clf.predict_proba(x_te)[:, 1]))


def fr(
    sim: np.ndarray,
    real: np.ndarray,
    distance,
    boot: int = 500,
    seed: int = 20241124,
) -> dict[str, float]:
    rng = np.random.default_rng(seed)
    sim = np.asarray(sim)
    real = np.asarray(real)
    observed = float(distance(sim, real))
    null = []
    n = len(real)
    for _ in range(boot):
        idx = rng.permutation(n)
        a = real[idx[: n // 2]]
        b = real[idx[n // 2 :]]
        null.append(float(distance(a, b)))
    noise = float(np.median(null))
    ratio = observed / noise if noise > 0 else float("inf")
    return {"d": observed, "noise": noise, "fr": ratio, "boot": boot}


def fr_ci(
    sim: np.ndarray,
    real: np.ndarray,
    distance,
    boot: int = 500,
    ci_boot: int = 1000,
    seed: int = 20241124,
) -> dict[str, float]:
    base = fr(sim, real, distance, boot, seed)
    rng = np.random.default_rng(seed + 1)
    sim = np.asarray(sim)
    vals = []
    for _ in range(ci_boot):
        idx = rng.integers(0, len(sim), len(sim))
        vals.append(fr(sim[idx], real, distance, 50, int(rng.integers(0, 1_000_000)))["fr"])
    lo, hi = np.quantile(vals, [0.025, 0.975])
    return {**base, "ci_low": float(lo), "ci_high": float(hi)}


def holm(pvalues: dict[str, float]) -> dict[str, float]:
    items = sorted(pvalues.items(), key=lambda kv: kv[1])
    m = len(items)
    adjusted: dict[str, float] = {}
    running = 0.0
    for i, (name, p) in enumerate(items):
        val = min(1.0, (m - i) * p)
        running = max(running, val)
        adjusted[name] = running
    return adjusted


def tost_equivalence(effect: float, half_width: float) -> dict[str, float | bool]:
    """A one-sample TOST against a zero effect, with a symmetric bound."""
    ok = abs(effect) <= half_width
    return {"effect": effect, "half_width": half_width, "equivalent": bool(ok)}


def score_2x2(a_score: float, b_score: float, theta: float = 0.7) -> str:
    if a_score >= theta and b_score >= theta:
        return "sound"
    if a_score >= theta and b_score < theta:
        return "appliance_bottleneck"
    if a_score < theta and b_score >= theta:
        return "right_result_wrong_reasons"
    return "not_usable"


def activity_participation(grid, activity: str, cells: int = 144) -> np.ndarray:
    """grid: DataFrame with case_id, minute, activity, weight."""
    import pandas as pd

    g = grid[grid.activity == activity]
    if g.empty:
        return np.zeros(cells)
    weighted = g.groupby("minute").apply(
        lambda d: float(np.average(np.ones(len(d)), weights=d.weight)) if d.weight.sum() else 0.0,
        include_groups=False,
    )
    out = np.zeros(cells)
    for m, v in weighted.items():
        out[int(m)] = v
    return out
