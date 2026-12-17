"""T9-T12 evaluation (04 §3).  Reads experiments/exp/<EXP>/jobs/* and the
frozen reference data; writes experiments/exp/RESULTS.json and RESULTS.md.

    python eval/exp_eval.py [--boot 200]
"""
from __future__ import annotations

import argparse
import json
import os
import math
import re
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.stats import wilcoxon

from common import ROOT
from eval import refdata as R
from eval.metrics import c2st_auc, holm, jsd, mmd_rbf, score_2x2, w1
from eval.timeline import merge_walking
from eval import stats_extra as SX

# GRIDHOME_EXP_DIR points every analysis at another results folder (reproduction runs).
EXP = Path(os.environ["GRIDHOME_EXP_DIR"]) if os.environ.get("GRIDHOME_EXP_DIR") else ROOT / "" / "runs" / "exp"

def exp_dir(exp: str) -> Path:
    return EXP / exp



FR_OK, FR_PART = 1.2, 1.5
CI_DRAWS = 300
THETA = 0.7
SEED = 20241124

# The energy-blind audit word list (GridHome/src/agents/audit.ts), whole-word
# and case-insensitive, used to count energy mentions in model output.
ENERGY_WORDS = re.compile(
    r"\b(?:electricity|electric|electrical|energy|power|kwh|watt|watts|bill|tariff|"
    r"price|consumption|save\s+energy|eco|environment|environmental|carbon|research|"
    r"experiment|simulation|simulated|observe|observed)\b",
    re.I,
)


# ====================================================================== loading

def read_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]


def jobs(exp: str, condition: str | None = None) -> list[Path]:
    root = exp_dir(exp) / "jobs"
    if not root.exists():
        return []
    out = []
    for d in sorted(root.iterdir()):
        s = d / "summary.json"
        if not s.exists():
            continue
        summ = json.loads(s.read_text(encoding="utf-8"))
        if condition and summ.get("condition") != condition:
            continue
        if not summ.get("valid", False):
            continue
        out.append(d)
    return out


def summary(d: Path) -> dict:
    return json.loads((d / "summary.json").read_text(encoding="utf-8"))


def config(d: Path) -> dict:
    return json.loads((d / "config.json").read_text(encoding="utf-8"))


def person_arrays(rows: list[dict], pid: str) -> dict | None:
    """144-cell codes (dominant activity per 10 minutes, walking merged per D-74),
    at-home flags and minute-level room ids."""
    merged, _ = merge_walking([r for r in rows if r["personId"] == pid])
    if not merged:
        return None
    minute_act = np.full(1440, 15, dtype=np.int16)
    minute_room = np.array([""] * 1440, dtype=object)
    for r in merged:
        a, b = max(0, int(r["start"])), min(1440, int(r["end"]))
        minute_act[a:b] = R.NAME_TO_IDX.get(r["activity"], 15)
        minute_room[a:b] = r.get("roomId", "")
    codes = np.zeros(144, dtype=np.int8)
    for c in range(144):
        codes[c] = np.bincount(minute_act[c * 10:(c + 1) * 10], minlength=16).argmax()
    return {"codes": codes, "home": codes != 14, "minute_act": minute_act, "minute_room": minute_room}


def sim_respondents(exp: str, condition: str, roles=("respondent",)) -> list[dict]:
    """Per simulated ATUS respondent: codes, home, spouse/child present, groups."""
    out = []
    for d in jobs(exp, condition):
        cfg = config(d)
        rows = read_jsonl(d / "activity.jsonl")
        people = cfg["people"]
        resp = next((p for p in people if p.get("role") in roles), people[0])
        arr = person_arrays(rows, resp["id"])
        if arr is None:
            continue
        others = {p["id"]: p for p in people if p["id"] != resp["id"]}
        spouse = np.zeros(144, bool)
        child = np.zeros(144, bool)
        for oid, o in others.items():
            oa = person_arrays(rows, oid)
            if oa is None:
                continue
            same = (oa["minute_room"] == arr["minute_room"]) & (oa["minute_act"] != 14) & (arr["minute_act"] != 14)
            cells = same.reshape(144, 10).any(axis=1)
            if o.get("role") == "spouse":
                spouse |= cells
            if int(o.get("age", 99)) < 18:
                child |= cells
        date = summary(d).get("date", cfg.get("date", "2024-01-01"))
        weekday = int(np.datetime64(date, "D").astype("datetime64[D]").view("int64") + 4) % 7  # 0=Sunday
        out.append({
            **arr, "spouse": spouse, "child": child,
            "employed": resp.get("employment") in ("full_time", "part_time"),
            "kids": any(int(p.get("age", 99)) < 18 for p in people),
            "weekend": weekday in (0, 6), "sex": resp.get("sex"), "age": int(resp.get("age", 0)),
            "houseId": cfg.get("houseId"), "job": d.name,
        })
    return out


def sim_house_day(d: Path) -> dict:
    """Household-day power: 1440 minute total, 48 half-hour kWh, per-class minute power."""
    total = np.zeros(1440)
    for r in read_jsonl(d / "power_total.jsonl"):
        total[int(r["minute"])] = float(r["w"])
    classes: dict[str, np.ndarray] = {}
    power_files = [d / "power.jsonl"] + sorted((d / "persons").glob("*/power.jsonl")) if (d / "persons").exists() else [d / "power.jsonl"]
    for f in power_files:
        for r in read_jsonl(f):
            cls = r.get("deviceClass", "")
            if cls == "washer_dryer":
                cls = "washer"
            if cls in R.B_CLASSES:
                arr = classes.setdefault(cls, np.zeros(1440))
                arr[int(r["minute"])] += float(r["w"])
    half = total.reshape(48, 30).mean(axis=1) * 0.5 / 1000
    return {"total": total, "half": half, "classes": classes}


# ====================================================================== features

def participation(codes: np.ndarray) -> np.ndarray:
    """(n,144) codes -> (144,16) participation shares."""
    out = np.zeros((144, 16))
    for k in range(16):
        out[:, k] = (codes == k).mean(axis=0)
    return out


def durations(codes: np.ndarray) -> np.ndarray:
    return np.stack([(codes == k).sum(axis=1) * 10 for k in range(16)], axis=1)


def wake_time(codes: np.ndarray) -> np.ndarray:
    out = []
    for row in codes:
        awake = np.where(row != 0)[0]
        out.append(awake[0] * 10 if len(awake) else 1440)
    return np.array(out, float)


def sleep_time(codes: np.ndarray) -> np.ndarray:
    """Start of the last sleep stretch that ends the day (minutes after 04:00)."""
    out = []
    for row in codes:
        awake = np.where(row != 0)[0]
        out.append((awake[-1] + 1) * 10 if len(awake) else 0)
    return np.array(out, float)


def transitions(codes: np.ndarray) -> np.ndarray:
    m = np.zeros((16, 16))
    for row in codes:
        np.add.at(m, (row[:-1], row[1:]), 1)
    s = m.sum(axis=1, keepdims=True)
    return np.divide(m, s, out=np.zeros_like(m), where=s > 0)


def copresence(home: np.ndarray, awake: np.ndarray, present: np.ndarray) -> np.ndarray:
    mask = home & awake
    num = (present & mask).reshape(len(present), 24, 6).sum(axis=(0, 2))
    den = mask.reshape(len(mask), 24, 6).sum(axis=(0, 2))
    return np.divide(num, den, out=np.zeros(24), where=den > 0)


def circular_w1(a: np.ndarray, b: np.ndarray, bins: int = 48) -> float:
    pa = np.bincount(a.astype(int) % bins, minlength=bins) / max(1, len(a))
    pb = np.bincount(b.astype(int) % bins, minlength=bins) / max(1, len(b))
    diff = np.cumsum(pa - pb)
    return float(np.abs(diff - np.median(diff)).sum())


def starts(power: np.ndarray, on: float = 20.0, gap: int = 2) -> list[int]:
    """Rising edges above `on` W after at least `gap` minutes below (same rule for sim and real)."""
    above = power > on
    out, below = [], gap
    for m in range(len(power)):
        if above[m]:
            if below >= gap:
                out.append(m)
            below = 0
        else:
            below += 1
    return out


# ====================================================================== path A distances

def stack(people: list[dict], key: str) -> np.ndarray:
    return np.stack([p[key] for p in people]) if people else np.zeros((0, 144))


A_METRICS = ["participation", "durations", "wake", "sleep", "sequence", "home", "spouse", "child"]


def d_a(metric: str, x: list[dict], y: list[dict]) -> float:
    cx, cy = stack(x, "codes"), stack(y, "codes")
    if metric == "participation":
        px, py = participation(cx), participation(cy)
        return float(np.mean([jsd(px[t], py[t]) for t in range(144)]))
    if metric == "durations":
        dx, dy = durations(cx), durations(cy)
        return float(np.mean([w1(dx[:, k], dy[:, k]) for k in range(16)]))
    if metric == "wake":
        return w1(wake_time(cx), wake_time(cy))
    if metric == "sleep":
        return w1(sleep_time(cx), sleep_time(cy))
    if metric == "sequence":
        return float(np.abs(transitions(cx) - transitions(cy)).sum() / 16)
    if metric == "home":
        return float(np.abs(stack(x, "home").mean(0) - stack(y, "home").mean(0)).mean())
    key = metric
    cx_awake, cy_awake = cx != 0, cy != 0
    ax = copresence(stack(x, "home").astype(bool), cx_awake, stack(x, key).astype(bool))
    ay = copresence(stack(y, "home").astype(bool), cy_awake, stack(y, key).astype(bool))
    return float(np.abs(ax - ay).mean())


def noise_floor(distance, pool: list, n: int, boot: int, seed: int) -> float:
    rng = np.random.default_rng(seed)
    vals = []
    n = min(n, len(pool) // 2)
    if n < 2:
        return float("nan")
    for _ in range(boot):
        idx = rng.permutation(len(pool))
        vals.append(distance([pool[i] for i in idx[:n]], [pool[i] for i in idx[n:2 * n]]))
    return float(np.median(vals))


def house_noise_floor(distance, pool: list, n_houses: int, boot: int, seed: int) -> float:
    """Noise floor for per-house metrics (day-to-day variation): draw whole houses."""
    by = defaultdict(list)
    for item in pool:
        by[item.get("house")].append(item)
    houses = [v for v in by.values() if len(v) >= 2]
    n = min(n_houses, len(houses) // 2)
    if n < 2:
        return float("nan")
    rng = np.random.default_rng(seed)
    vals = []
    for _ in range(boot):
        idx = rng.permutation(len(houses))
        a = [x for i in idx[:n] for x in houses[i]]
        b = [x for i in idx[n:2 * n] for x in houses[i]]
        vals.append(distance(a, b))
    return float(np.median(vals))


def fr_block(names: list[str], dist, sim: list, real: list, pool: list, boot: int) -> dict:
    out = {}
    for i, m in enumerate(names):
        d = dist(m, sim, real)
        if m == "cv":
            n_h = len({x.get("house") for x in sim})
            noise = house_noise_floor(lambda a, b: dist(m, a, b), pool, n_h, boot, SEED + i)
        else:
            noise = noise_floor(lambda a, b: dist(m, a, b), pool, len(sim), boot, SEED + i)
        fr = d / noise if noise and noise > 0 else float("inf")
        out[m] = {"d": d, "noise": noise, "fr": fr, "verdict": verdict(fr)}
    return out


def verdict(fr: float) -> str:
    if not math.isfinite(fr):
        return "n/a"
    return "simulable" if fr <= FR_OK else "partly" if fr <= FR_PART else "not simulable"


def a_features(people: list[dict]) -> np.ndarray:
    c = stack(people, "codes")
    return np.column_stack([durations(c), wake_time(c), sleep_time(c), stack(people, "home").sum(1) * 10])


def group_differences(sim: list[dict], real: list[dict]) -> dict:
    out = {}
    for g in ("employed", "kids", "weekend"):
        res = {}
        for metric, fn in (("wake", lambda ps: wake_time(stack(ps, "codes")).mean()),
                           ("home_minutes", lambda ps: stack(ps, "home").sum(1).mean() * 10)):
            s1 = [p for p in sim if p[g]]
            s0 = [p for p in sim if not p[g]]
            r1 = [p for p in real if p[g]]
            r0 = [p for p in real if not p[g]]
            if min(len(s1), len(s0), len(r1), len(r0)) < 3:
                res[metric] = None
                continue
            ds, dr = fn(s1) - fn(s0), fn(r1) - fn(r0)
            res[metric] = {"sim": ds, "real": dr, "rel_error": abs(ds - dr) / max(abs(dr), 1e-9)}
        out[g] = res
    return out


def path_a(exp: str, condition: str, boot: int, real_by_case: dict, pool: list[dict], subset: set | None = None) -> dict | None:
    sim = sim_respondents(exp, condition)
    if subset is not None:
        sim = [s for s in sim if s["houseId"] in subset]
    if len(sim) < 4:
        return None
    real = [real_by_case[s["houseId"].replace("ATUS-", "")] for s in sim if s["houseId"].replace("ATUS-", "") in real_by_case]
    fr = fr_block(A_METRICS, d_a, sim, real, pool, boot)
    for m, v in fr.items():
        v["ci"] = SX.fr_ci(d_a, m, sim, real, v["noise"], draws=CI_DRAWS)
    return {
        "n": len(sim), "fr": fr,
        "score": float(np.mean([v["fr"] <= FR_OK for v in fr.values()])),
        "c2st": c2st_auc(a_features(real), a_features(sim)) if len(sim) >= 10 else None,
        "groups": group_differences(sim, pool),
        "summary": {
            "wake_mean": {"sim": float(wake_time(stack(sim, 'codes')).mean()), "real": float(wake_time(stack(real, 'codes')).mean())},
            "home_minutes": {"sim": float(stack(sim, 'home').sum(1).mean() * 10), "real": float(stack(real, 'home').sum(1).mean() * 10)},
        },
        "_sim": sim, "_real": real,
    }


# ====================================================================== path B distances

B_METRICS = ["start_time", "start_count", "interval", "kwh", "shape", "peak", "cv"]
GAP = {"washer": 30, "dishwasher": 30, "tv": 10, "computer": 10}


def b_item(day: dict) -> dict:
    half = day["half"]
    # Same start rule for sim and real: a run begins after GAP minutes below 20 W
    # (washers and dishwashers pause mid-cycle, so they need a longer gap).
    st = {c: starts(day["classes"].get(c, np.zeros(1440)), gap=GAP.get(c, 2)) for c in R.B_CLASSES}
    return {"kwh": float(half.sum()), "shape": half / max(half.sum(), 1e-9), "peak": int(np.argmax(half)), "starts": st,
            "house": day.get("house"), "classes": set(day["classes"].keys())}


def d_b(metric: str, x: list[dict], y: list[dict]) -> float:
    if metric in ("kwh_base", "kwh_behaviour"):
        k = 0 if metric == "kwh_base" else 1
        return w1([SX.base_split_half(i["half"])[k] for i in x], [SX.base_split_half(i["half"])[k] for i in y])
    if metric == "kwh":
        return w1([i["kwh"] for i in x], [i["kwh"] for i in y])
    if metric == "shape":
        return mmd_rbf(np.stack([i["shape"] for i in x]), np.stack([i["shape"] for i in y]))
    if metric == "peak":
        return circular_w1(np.array([i["peak"] for i in x]), np.array([i["peak"] for i in y]))
    if metric == "cv":
        def cvs(items):
            by = defaultdict(list)
            for i in items:
                by[i["house"]].append(i["kwh"])
            return [np.std(v) / max(np.mean(v), 1e-9) for v in by.values() if len(v) >= 2] or [0.0]
        return w1(cvs(x), cvs(y))
    classes = [c for c in R.B_CLASSES if any(c in i["classes"] for i in x) and any(c in i["classes"] for i in y)]
    vals = []
    for c in classes:
        xs = [i for i in x if c in i["classes"]]
        ys = [i for i in y if c in i["classes"]]
        if metric == "start_time":
            hx = np.bincount([s // 60 for i in xs for s in i["starts"][c]], minlength=24)[:24]
            hy = np.bincount([s // 60 for i in ys for s in i["starts"][c]], minlength=24)[:24]
            if hx.sum() and hy.sum():
                vals.append(jsd(hx, hy))
        elif metric == "start_count":
            vals.append(w1([len(i["starts"][c]) for i in xs], [len(i["starts"][c]) for i in ys]))
        elif metric == "interval":
            ix = [math.log1p(b - a) for i in xs for a, b in zip(i["starts"][c], i["starts"][c][1:])]
            iy = [math.log1p(b - a) for i in ys for a, b in zip(i["starts"][c], i["starts"][c][1:])]
            if len(ix) >= 2 and len(iy) >= 2:
                vals.append(w1(ix, iy))
    return float(np.mean(vals)) if vals else float("nan")


def coincidence(items: list[dict], rng: np.random.Generator, groups=(1, 2, 5, 10, 20), draws: int = 200) -> dict:
    """ADMD/N on half-hour kWh (04 §3.2 同时系数)."""
    halves = np.stack([i["half"] for i in items])
    out = {}
    for n in groups:
        if n > len(halves):
            continue
        vals = [halves[rng.choice(len(halves), n, replace=False)].sum(0).max() / n for _ in range(draws)]
        out[n] = float(np.mean(vals))
    return out


def path_b(sim_items: list[dict], real_items: list[dict], pool: list[dict], boot: int, metrics=B_METRICS) -> dict | None:
    if len(sim_items) < 4 or len(real_items) < 4:
        return None
    fr = fr_block(metrics, d_b, sim_items, real_items, pool, boot)
    fr = {k: v for k, v in fr.items() if math.isfinite(v["d"])}
    for m, v in fr.items():
        v["ci"] = SX.fr_ci(d_b, m, sim_items, real_items, v["noise"], draws=CI_DRAWS)
    # Base-load split (not part of the pre-registered score): same rule for sim and real.
    decomp = fr_block(["kwh_base", "kwh_behaviour"], d_b, sim_items, real_items, pool, boot)
    split = lambda items, k: float(np.mean([SX.base_split_half(i["half"])[k] for i in items]))
    feats = lambda items: np.column_stack([np.stack([i["shape"] for i in items]), [i["kwh"] for i in items]])
    return {
        "n": len(sim_items), "fr": fr,
        "score": float(np.mean([v["fr"] <= FR_OK for v in fr.values()])) if fr else 0.0,
        "c2st": c2st_auc(feats(real_items), feats(sim_items)) if len(sim_items) >= 10 else None,
        "kwh_mean": {"sim": float(np.mean([i["kwh"] for i in sim_items])), "real": float(np.mean([i["kwh"] for i in real_items]))},
        "decomposition": {"fr": decomp, "base_kwh": {"sim": split(sim_items, 0), "real": split(real_items, 0)},
                          "behaviour_kwh": {"sim": split(sim_items, 1), "real": split(real_items, 1)}},
        "shape_mean": {"sim": np.mean([i["shape"] for i in sim_items], 0).tolist(), "real": np.mean([i["shape"] for i in real_items], 0).tolist()},
    }


def sim_b_items(exp: str, condition: str, keep=None) -> list[dict]:
    out = []
    for d in jobs(exp, condition):
        s = summary(d)
        if keep and not keep(s):
            continue
        day = sim_house_day(d)
        day["house"] = s["houseId"]
        item = b_item(day)
        item["date"] = s["date"]
        item["half"] = day["half"]
        out.append(item)
    return out


def crest_items(house_days: list[tuple[str, str, int]]) -> list[dict]:
    """B0: CREST household-days for the same occupancy and calendar day, cut to 04:00->04:00."""
    from eval import crest_full
    out = []
    for i, (house, date, n) in enumerate(house_days):
        day_index = int(np.datetime64(date, "D").astype("datetime64[D]").view("int64")) % 365
        weekday = (int(np.datetime64(date, "D").view("int64")) + 4) % 7
        a = crest_full.simulate_day(max(1, min(6, n)), SEED + i, day_index, weekday in (0, 6))
        b = crest_full.simulate_day(max(1, min(6, n)), SEED + i, (day_index + 1) % 365, ((weekday + 1) % 7) in (0, 6))

        def minutes(d):
            arr = np.zeros(1440)
            for r in d["total"]:
                arr[int(r["minute"])] = float(r["w"])
            cls = defaultdict(lambda: np.zeros(1440))
            for r in d["power"]:
                c = r["deviceClass"]
                if c in R.B_CLASSES:
                    cls[c][int(r["minute"])] += float(r["w"])
            return arr, cls
        ta, ca = minutes(a)
        tb, cb = minutes(b)
        total = np.r_[ta[240:], tb[:240]]
        classes = {c: np.r_[ca[c][240:], cb[c][:240]] for c in set(ca) | set(cb)}
        half = total.reshape(48, 30).mean(1) * 0.5 / 1000
        item = b_item({"half": half, "classes": classes, "house": house})
        item["half"] = half
        item["date"] = date
        out.append(item)
    return out


def crest_raw(house_days: list[tuple[str, str, int]]) -> list[tuple[np.ndarray, dict]]:
    """B0 days as (1440 W total, {class: 1440 W}), cut to 04:00 -> 04:00."""
    from eval import crest_full
    out = []
    for i, (house, date, n) in enumerate(house_days):
        day_index = int(np.datetime64(date, "D").astype("datetime64[D]").view("int64")) % 365
        weekday = (int(np.datetime64(date, "D").view("int64")) + 4) % 7
        days = [crest_full.simulate_day(max(1, min(6, n)), SEED + i, (day_index + k) % 365, ((weekday + k) % 7) in (0, 6)) for k in (0, 1)]
        tot, cls = [], []
        for d in days:
            arr = np.zeros(1440)
            for r in d["total"]:
                arr[int(r["minute"])] = float(r["w"])
            c = defaultdict(lambda: np.zeros(1440))
            for r in d["power"]:
                if r["deviceClass"] in R.B_CLASSES:
                    c[r["deviceClass"]][int(r["minute"])] += float(r["w"])
            tot.append(arr)
            cls.append(c)
        total = np.r_[tot[0][240:], tot[1][:240]]
        classes = {k: np.r_[cls[0][k][240:], cls[1][k][:240]] for k in set(cls[0]) | set(cls[1])}
        out.append((total, classes))
    return out


def t9(boot: int) -> dict:
    people = R.atus_people()
    pool = [p for p in people.values() if p["split"] == "test"]
    res = {}
    for cond in ("Ours",):
        r = path_a("T9", cond, boot, people, pool)
        if r:
            res[cond] = r
    return res


def refit_real_items(houses_dates: list[tuple[str, str]]) -> list[dict]:
    out = []
    by_house = defaultdict(list)
    for h, d in houses_dates:
        by_house[h].append(d)
    for h, ds in by_house.items():
        days = R.refit_days(h, ds)
        for d, v in days.items():
            item = b_item({"half": v["total"].reshape(48, 30).mean(1) * 0.5 / 1000, "classes": v["classes"], "house": h})
            item["half"] = v["total"].reshape(48, 30).mean(1) * 0.5 / 1000
            item["date"] = d
            out.append(item)
    return out


def t12(boot: int) -> dict:
    ours = sim_b_items("T12", "Ours")
    if not ours:
        return {}
    matched = refit_real_items([(i["house"], i["date"]) for i in ours])
    real_keys = {(i["house"], i["date"]) for i in matched}
    test_houses = sorted({i["house"] for i in ours})
    import pandas as pd
    split = pd.read_csv(R.PROCESSED / "splits" / "refit_split.csv")
    pool_houses = split[split.split == "test"].id.tolist()
    rng = np.random.default_rng(SEED)
    pool_pairs = []
    for h in pool_houses:
        ds = R.refit_comparison_dates(h)
        if ds:
            pool_pairs += [(h, str(d)) for d in rng.choice(ds, size=min(6, len(ds)), replace=False)]
    pool = refit_real_items(pool_pairs)
    res = {"real_n": len(matched), "pool_n": len(pool)}
    for cond in ("Ours",):
        items = [i for i in sim_b_items("T12", cond) if (i["house"], i["date"]) in real_keys]
        r = path_b(items, matched, pool, boot)
        if r:
            res[cond] = r
    occupancy = {}
    for d in jobs("T12", "Ours"):
        s = summary(d)
        occupancy[(s["houseId"], s["date"])] = len(s.get("people", [])) or 2
    b0 = crest_items([(h, d, occupancy.get((h, d), 2)) for (h, d) in sorted(real_keys)])
    r = path_b(b0, matched, pool, boot)
    if r:
        res["B0"] = r
    return res


def t10() -> dict:
    """Δ_h = high-day half-hour use minus matched normal day; effect = mean over households (04 §3.5)."""
    import pandas as pd
    events = pd.read_csv(R.PROCESSED / "lcl_price_events.csv")
    sim = {}
    for cond in ("I1", "I2", "I3"):
        by_house = defaultdict(dict)
        looks = []
        for d in jobs("T10", cond):
            s = summary(d)
            day = sim_house_day(d)
            by_house[s["houseId"]][s["date"]] = day["half"]
            n = sum(1 for e in read_jsonl(d / "events.jsonl") if e.get("type") == "action"
                    and e["payload"].get("action", {}).get("type") == "look_at"
                    and re.search(r"display|monitor", str(e["payload"]["action"].get("id", "")), re.I))
            looks.append(n)
        sim[cond] = {"days": by_house, "look_at_display_per_day": float(np.mean(looks)) if looks else None}
    pairs = json.loads((exp_dir("T10") / "jobs.list.json").read_text()) if (exp_dir("T10") / "jobs.list.json").exists() else []
    high_dates = sorted({j["date"] for j in pairs if j["date"] in set(events.date)})

    def event_slots(date: str) -> list[int]:
        rows = events[events.date == date]
        slots = set()
        for r in rows.itertuples(index=False):
            st, en = pd.Timestamp(r.start), pd.Timestamp(r.end)
            t = st
            while t < en:
                m = int((t - pd.Timestamp(date)).total_seconds() // 60) - 240
                if 0 <= m < 1440:
                    slots.add(m // 30)
                t += pd.Timedelta(minutes=30)
        return sorted(slots)

    def sim_effect(cond: str):
        deltas = defaultdict(list)
        days = sim[cond]["days"]
        for house, dd in days.items():
            highs = [d for d in dd if d in set(events.date)]
            normals = [d for d in dd if d not in set(events.date)]
            for hd in highs:
                slots = event_slots(hd)
                wd = pd.Timestamp(hd).weekday()
                base = [dd[n] for n in normals if pd.Timestamp(n).weekday() == wd] or [dd[n] for n in normals]
                if not base:
                    continue
                b = np.mean(base, axis=0)
                for k in range(-6, len(slots) + 6):
                    s = (slots[0] + k) if slots else None
                    if s is None or not (0 <= s < 48):
                        continue
                    deltas[k].append((house, float(dd[hd][s] - b[s])))
        return deltas

    def real_effect(houses: int = 80):
        frames = R.lcl_tou_effect_frames(houses, SEED)
        deltas = defaultdict(list)
        isev = set(events.date)
        for lclid, f in frames:
            for hd in high_dates:
                slots = event_slots(hd)
                if not slots:
                    continue
                w = R.lcl_window(f, hd)
                if w is None:
                    continue
                wd = pd.Timestamp(hd).weekday()
                base = []
                for k in range(1, 6):
                    for sign in (-1, 1):
                        nd = (pd.Timestamp(hd) + pd.Timedelta(days=7 * k * sign)).strftime("%Y-%m-%d")
                        if nd in isev or not nd.startswith("2013"):
                            continue
                        bw = R.lcl_window(f, nd)
                        if bw is not None:
                            base.append(bw)
                    if len(base) >= 2:
                        break
                if not base:
                    continue
                b = np.mean(base, axis=0)
                for k in range(-6, len(slots) + 6):
                    s = slots[0] + k
                    if 0 <= s < 48:
                        deltas[k].append((lclid, float(w[s] - b[s])))
        return deltas

    real = real_effect()

    def during(deltas, n_slots=6):
        return {k: float(np.mean([v for _, v in deltas[k]])) for k in range(n_slots) if deltas.get(k)}

    def total(deltas, n_slots=6):
        by_house = defaultdict(float)
        for k in range(n_slots):
            for h, v in deltas.get(k, []):
                by_house[h] += v
        return by_house

    def boot_ratio(sim_d, real_total, draws=1000):
        tot = total(sim_d)
        vals = np.array(list(tot.values()))
        if len(vals) < 2 or real_total == 0:
            return None
        rng = np.random.default_rng(SEED)
        bs = [rng.choice(vals, len(vals)).mean() / real_total for _ in range(draws)]
        return {"ratio": float(vals.mean() / real_total), "ci": [float(np.quantile(bs, .025)), float(np.quantile(bs, .975))]}

    real_during = during(real)
    real_total = float(np.mean(list(total(real).values()))) if real else 0.0
    out = {"real": {"effect_by_slot": real_during, "total_kwh": real_total,
                    "rebound_kwh": float(sum(np.mean([v for _, v in real[k]]) for k in list(range(-6, 0)) + list(range(6, 12)) if real.get(k)))}}
    for cond in ("I1", "I2", "I3"):
        d = sim_effect(cond)
        if not d:
            continue
        sd = during(d)
        common = [k for k in sd if k in real_during]
        out[cond] = {
            "effect_by_slot": sd,
            "total_kwh": float(np.mean(list(total(d).values()))) if total(d) else None,
            "direction_agreement": float(np.mean([np.sign(sd[k]) == np.sign(real_during[k]) for k in common])) if common else None,
            "magnitude": boot_ratio(d, real_total),
            "rebound_kwh": float(sum(np.mean([v for _, v in d[k]]) for k in list(range(-6, 0)) + list(range(6, 12)) if d.get(k))),
            "look_at_display_per_day": sim[cond]["look_at_display_per_day"],
        }
    if "I2" in out and out["real"]["total_kwh"]:
        eff = out["I2"]["total_kwh"] or 0.0
        out["placebo_tost"] = {"effect": eff, "bound": 0.25 * abs(out["real"]["total_kwh"]),
                               "equivalent": abs(eff) <= 0.25 * abs(out["real"]["total_kwh"])}
    if "I1" in out and "I3" in out:
        t1, t3 = total(sim_effect("I1")), total(sim_effect("I3"))
        common = sorted(set(t1) & set(t3))
        if len(common) >= 5:
            diffs = [t3[h] - t1[h] for h in common]
            try:
                p = float(wilcoxon(diffs, alternative="less").pvalue)  # I3 effect more negative = stronger
            except ValueError:
                p = 1.0
            out["dose"] = {"I3_minus_I1_kwh": float(np.mean(diffs)), "p_one_sided": p}
    return out


def lights_empty_minutes(d: Path) -> tuple[float, float]:
    cfg = config(d)
    rows = read_jsonl(d / "activity.jsonl")
    occ = defaultdict(lambda: np.zeros(1440, bool))
    for r in rows:
        if r["activity"] in ("out",):
            continue
        occ[r.get("roomId", "")][max(0, r["start"]):min(1440, r["end"])] = True
    room_of = {o["id"]: o.get("roomId") for o in cfg.get("objects", [])}
    type_of = {o["id"]: o.get("type") for o in cfg.get("objects", [])}
    light = np.zeros(1440)
    standby = np.zeros(1440)
    on = defaultdict(lambda: np.zeros(1440))
    for r in read_jsonl(d / "power.jsonl"):
        on[r["deviceId"]][int(r["minute"])] = float(r["w"])
    for dev, w in on.items():
        room = room_of.get(dev)
        empty = ~occ[room] if room else np.zeros(1440, bool)
        if type_of.get(dev) == "light":
            light += ((w > 1) & empty)
        elif type_of.get(dev) in ("tv", "computer"):
            standby += ((w > 5) & empty)
    return float(light.sum()), float(standby.sum())


def t11_paired() -> dict:
    pairs = []
    for d in jobs("T11", "A6"):
        s = summary(d)
        twin = EXP / s["pairOf"].split("/")[0] / "jobs" / s["pairOf"].split("/")[1]
        if (twin / "summary.json").exists() and summary(twin).get("valid"):
            pairs.append((twin, d))
    if len(pairs) < 5:
        return {"n": len(pairs)}

    def feats(d: Path) -> dict:
        day = sim_house_day(d)
        rows = read_jsonl(d / "activity.jsonl")
        mins = defaultdict(int)
        for r in rows:
            mins[r["activity"]] += r["end"] - r["start"]
        n_people = max(1, len({r["personId"] for r in rows}))
        light, standby = lights_empty_minutes(d)
        words = total = 0
        for rec in read_jsonl(d / "llm.jsonl"):
            resp = rec.get("response", {})
            text = " ".join([resp.get("content") or ""] + [t.get("arguments", "") for t in resp.get("toolCalls", [])])
            words += len(ENERGY_WORDS.findall(text))
            total += 1
        return {
            "kwh": float(day["half"].sum()),
            "housework": (mins["cook"] + mins["kitchen_cleanup"] + mins["laundry"] + mins["cleaning"]) / n_people,
            "tv": mins["watch_tv"] / n_people, "out": mins["out"] / n_people,
            "lights_empty": light, "standby_empty": standby,
            "energy_words_per_call": words / max(1, total),
        }
    a = [feats(p[0]) for p in pairs]
    b = [feats(p[1]) for p in pairs]
    out = {"n": len(pairs), "tests": {}}
    pv = {}
    for k in a[0]:
        x = np.array([v[k] for v in a])
        y = np.array([v[k] for v in b])
        try:
            p = float(wilcoxon(y - x).pvalue) if np.any(y - x) else 1.0
        except ValueError:
            p = 1.0
        out["tests"][k] = {"ours": float(x.mean()), "a6": float(y.mean()), "diff": float((y - x).mean()), "p": p}
        if k != "energy_words_per_call":
            pv[k] = p
    for k, v in holm(pv).items():
        out["tests"][k]["p_holm"] = v
    return out


ROOM_MAP = {"living_room": "living", "dining_room": "living", "office": "living", "kitchen": "kitchen",
            "bathroom": "bathroom", "bedroom": "bedroom", "entry": "hall", "hall": "hall", "laundry": "kitchen"}
ROOMS5 = ["living", "kitchen", "bathroom", "bedroom", "hall"]


def sim_room(rid: str) -> str:
    if rid.startswith("bedroom"):
        return "bedroom"
    if rid.startswith("living"):
        return "living"
    return rid if rid in ROOMS5 else "hall"


def biases(e1res: dict) -> dict:
    """J4 (04 §3.7), on T9 Ours vs matched ATUS respondents."""
    if "Ours" not in e1res:
        return {}
    sim, real = e1res["Ours"]["_sim"], e1res["Ours"]["_real"]
    pool = [p for p in R.atus_people().values() if p["split"] == "test"]
    ws, wr = wake_time(stack(sim, "codes")), wake_time(stack(pool, "codes"))

    def entropy(x):
        p = np.bincount((x // 30).astype(int), minlength=49) / len(x)
        p = p[p > 0]
        return float(-(p * np.log2(p)).sum())

    def ratio(people, k):
        m = [d for d in people if d["sex"] == "male"]
        f = [d for d in people if d["sex"] == "female"]
        if not m or not f:
            return None
        mm = (stack(m, "codes") == k).sum(1).mean()
        ff = (stack(f, "codes") == k).sum(1).mean()
        return float(ff / mm) if mm > 0 else None
    return {
        "over_regular_wake_sd": {"sim": float(ws.std()), "real": float(wr.std())},
        "standardised_wake_entropy": {"sim": entropy(ws), "real": entropy(wr)},
        "stereotype_cook_f_over_m": {"sim": ratio(sim, 3), "real": ratio(pool, 3)},
        "stereotype_laundry_f_over_m": {"sim": ratio(sim, 5), "real": ratio(pool, 5)},
    }


def strip_private(x):
    if isinstance(x, dict):
        return {k: strip_private(v) for k, v in x.items() if not str(k).startswith("_")}
    if isinstance(x, list):
        return [strip_private(v) for v in x]
    if isinstance(x, (float, np.floating)):
        # Strict JSON: no Infinity or NaN (the app parses RESULTS.json).
        return float(x) if math.isfinite(float(x)) else None
    if isinstance(x, (np.integer,)):
        return int(x)
    return x


def costs() -> dict:
    out = {}
    for exp_dir in sorted(EXP.glob("T*")):
        rows = [json.loads(p.read_text(encoding="utf-8")) for p in exp_dir.glob("jobs/*/summary.json")]
        if not rows:
            continue
        by = defaultdict(lambda: {"n": 0, "valid": 0, "tokens": 0, "usd": 0.0, "seconds": []})
        for r in rows:
            b = by[r["condition"]]
            b["n"] += 1
            b["valid"] += int(bool(r.get("valid")))
            b["tokens"] += int(r.get("tokens", 0))
            b["usd"] += float(r.get("allowanceUsd", 0))
            b["seconds"].append(int(r.get("seconds", 0)))
        out[exp_dir.name] = {c: {**v, "seconds_median": float(np.median(v["seconds"])), "seconds": None,
                                 "exclusion_rate": 1 - v["valid"] / max(1, v["n"])} for c, v in by.items()}
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--boot", type=int, default=200)
    args = ap.parse_args()
    res: dict = {"costs": costs()}
    # Current experiments: T9 (ordinary days), T12 (REFIT comparison days for
    # T11), T10 (price display) and T11 (energy blindness).
    if jobs("T9", "Ours"):
        res["T9"] = t9(args.boot)
        res["J4"] = biases(res["T9"])
    if jobs("T12", "Ours"):
        res["T12"] = t12(args.boot)
    if jobs("T10"):
        res["T10"] = t10()
    if jobs("T11", "A6"):
        res["T11"] = t11_paired()
    # J1 2x2: A score from T9, B score from T12.
    if res.get("T9") and res.get("T12"):
        grid = {}
        for cond in ("Ours",):
            a = res["T9"].get(cond, {}).get("score")
            b = res["T12"].get(cond, {}).get("score")
            if a is not None or b is not None:
                grid[cond] = {"A": a, "B": b, "cell": score_2x2(a or 0, b or 0, THETA) if a is not None and b is not None else None}
        if "B0" in res["T12"]:
            grid["B0"] = {"A": None, "B": res["T12"]["B0"]["score"], "cell": None}
        res["J1"] = grid
    out = strip_private(res)
    (EXP / "RESULTS.json").write_text(json.dumps(out, indent=2, default=float, allow_nan=False), encoding="utf-8")
    from eval.exp_report import write_report
    write_report(out, EXP)
    print(json.dumps({k: (list(v.keys()) if isinstance(v, dict) else v) for k, v in out.items()}, indent=1))


if __name__ == "__main__":
    main()
