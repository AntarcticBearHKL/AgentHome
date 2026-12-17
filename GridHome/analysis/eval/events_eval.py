"""T1–T5 external-event evaluation (D-103).

Every Δ is event minus control, per household, then averaged over households.
Half-hour slot k covers 04:00 + 30k minutes (48 slots, the 04:00 -> 04:00 day).
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

from common import EXTRACT, PROCESSED, TMP
from eval import exp_eval as X
from eval import refdata as R

SEED = 20241124
BOOT = 2000
CACHE = TMP / "evalcache"

HOLIDAYS_2013 = ["2013-03-29", "2013-04-01", "2013-05-06", "2013-05-27", "2013-08-26"]
REFIT_HOLIDAYS = HOLIDAYS_2013 + ["2014-04-18", "2014-04-21", "2014-05-05", "2014-05-26", "2014-08-25",
                                  "2015-04-03", "2015-04-06", "2015-05-04", "2015-05-25", "2015-08-31"]
T2_DATES = {"spring": ("2013-03-20", "2013-04-17"), "autumn": ("2013-10-23", "2013-11-06")}


def slots(h0: float, h1: float) -> slice:
    """Clock hours [h0, h1) as half-hour slots of the 04:00 day."""
    return slice(int(round((h0 - 4) * 2)), int(round((h1 - 4) * 2)))


DAYTIME_T1 = slots(9, 16)
DAYTIME_T3 = slots(8, 16)
EVENING = slots(17, 20)
MORNING = slots(6, 8)
PEAK_WIN = slots(5, 11)


def shift(date: str, days: int) -> str:
    return (pd.Timestamp(date) + pd.Timedelta(days=days)).strftime("%Y-%m-%d")


def peak_hour(half: np.ndarray) -> float:
    k = int(np.argmax(half[PEAK_WIN])) + PEAK_WIN.start
    return 4 + (k + 0.5) / 2


# ------------------------------------------------------------------ statistics

def boot_mean(v: list[float] | np.ndarray, seed: int = SEED, boot: int = BOOT) -> dict:
    v = np.asarray([x for x in v if x is not None and np.isfinite(x)], dtype=float)
    if not len(v):
        return {"n": 0}
    rng = np.random.default_rng(seed)
    means = np.array([v[rng.integers(0, len(v), len(v))].mean() for _ in range(boot)])
    return {"n": int(len(v)), "mean": float(v.mean()), "ci": [float(np.quantile(means, 0.025)), float(np.quantile(means, 0.975))],
            "p_gt0": float((means <= 0).mean()), "p_lt0": float((means >= 0).mean())}


def ratio(sim: list[float], real: list[float], seed: int = SEED, boot: int = BOOT) -> dict:
    s, r = np.asarray(sim, float), np.asarray(real, float)
    if not len(s) or not len(r) or r.mean() == 0:
        return {}
    rng = np.random.default_rng(seed)
    vals = []
    for _ in range(boot):
        rm = r[rng.integers(0, len(r), len(r))].mean()
        if rm != 0:
            vals.append(s[rng.integers(0, len(s), len(s))].mean() / rm)
    lo, hi = float(np.quantile(vals, 0.025)), float(np.quantile(vals, 0.975))
    return {"ratio": float(s.mean() / r.mean()), "ci": [lo, hi], "matched": bool(hi >= 0.5 and lo <= 2.0)}


def block_agreement(sim_profiles: list[np.ndarray], real_profiles: list[np.ndarray]) -> dict:
    s = np.mean(sim_profiles, axis=0).reshape(8, 6).sum(1)
    r = np.mean(real_profiles, axis=0).reshape(8, 6).sum(1)
    agree = [bool(np.sign(a) == np.sign(b)) for a, b in zip(s, r)]
    return {"sim_blocks": s.round(4).tolist(), "real_blocks": r.round(4).tolist(), "agree": agree, "share": float(np.mean(agree))}


def holm(ps: dict[str, float]) -> dict[str, float]:
    items = sorted(ps.items(), key=lambda kv: kv[1])
    out, running = {}, 0.0
    m = len(items)
    for i, (k, p) in enumerate(items):
        running = max(running, min(1.0, (m - i) * p))
        out[k] = running
    return out


def sign_test_p(k: int, n: int) -> float:
    from math import comb
    return float(sum(comb(n, j) for j in range(k, n + 1)) / 2 ** n) if n else float("nan")


# ------------------------------------------------------------------ simulated days

def sim_days(exp: str) -> list[dict]:
    out = []
    for d in X.jobs(exp):
        s = X.summary(d)
        day = X.sim_house_day(d)
        out.append({"dir": d, "house": s["houseId"], "date": s["date"], "event": s.get("event"),
                    "temperature": s.get("temperature"), "half": day["half"], "n": len(s.get("people", []))})
    return out


def device_kwh(d: Path) -> dict[str, float]:
    out: dict[str, float] = defaultdict(float)
    for r in X.read_jsonl(d / "power.jsonl"):
        cls = r.get("deviceClass", "") or "other"
        out["washer" if cls == "washer_dryer" else cls] += float(r["w"]) / 60000
    return dict(out)


def activity_minutes(d: Path) -> dict[str, float]:
    out: dict[str, float] = defaultdict(float)
    for r in X.read_jsonl(d / "activity.jsonl"):
        out[r["activity"]] += max(0, min(1440, int(r["end"])) - max(0, int(r["start"])))
    return dict(out)


# ------------------------------------------------------------------ real LCL days

def lcl_days(dates: list[str], max_houses: int = 600, tag: str = "x") -> dict[str, dict[str, list[float]]]:
    """LCL Std test households: house -> date -> 48 half-hours (04:00 local window as in E3)."""
    CACHE.mkdir(parents=True, exist_ok=True)
    key = CACHE / f"lcl_{tag}_{max_houses}_{abs(hash(tuple(sorted(dates)))) % 10**8}.json"
    if key.exists():
        return json.loads(key.read_text())
    sp = pd.read_csv(PROCESSED / "splits" / "lcl_split.csv")
    hh = pd.read_parquet(PROCESSED / "lcl_households.parquet")
    ids = sorted(set(sp[sp.split == "test"].id) & set(hh[hh.group == "Std"].lclid))
    ids = list(np.random.default_rng(SEED).permutation(ids))[:max_houses]
    out: dict[str, dict[str, list[float]]] = {}
    for lclid in ids:
        f = R._lcl_house_frame(lclid)
        if f is None:
            continue
        row = {}
        for date in dates:
            w = R.lcl_window(f, date)
            if w is not None:
                row[date] = w.tolist()
        if row:
            out[lclid] = row
    key.write_text(json.dumps(out))
    return out


# ------------------------------------------------------------------ T1 bank holidays

def t1(boot: int = BOOT) -> dict:
    sim = sim_days("T1")
    by = defaultdict(dict)
    for s in sim:
        tag = "H" if s["event"] == "holiday" else ("P" if s["date"] in HOLIDAYS_2013 else s["date"])
        by[s["house"]][tag] = s
    rows = []
    for house, d in by.items():
        if "H" not in d:
            continue
        hol = d["H"]["date"]
        cs = [d[c]["half"] for c in (shift(hol, -7), shift(hol, 7)) if c in d]
        if not cs:
            continue
        base = np.mean(cs, axis=0)
        rows.append({"house": house, "holiday": hol, "d": d["H"]["half"] - base,
                     "dP": d["H"]["half"] - d["P"]["half"] if "P" in d else None,
                     "dpeak": peak_hour(d["H"]["half"]) - np.mean([peak_hour(c) for c in cs]),
                     "H": d["H"], "P": d.get("P")})
    dates = sorted({x for h in HOLIDAYS_2013 for x in (h, shift(h, -7), shift(h, 7), shift(h, -1 if h != "2013-03-29" else 2))})
    real = lcl_days(dates, tag="x1")
    real_by_h: dict[str, list[dict]] = defaultdict(list)
    for house, days in real.items():
        for h in HOLIDAYS_2013:
            need = [h, shift(h, -7), shift(h, 7)]
            if all(x in days for x in need):
                H, C1, C2 = (np.array(days[x]) for x in need)
                base = (C1 + C2) / 2
                sun = shift(h, -1 if h != "2013-03-29" else 2)
                real_by_h[h].append({"d": H - base, "dpeak": peak_hour(H) - (peak_hour(C1) + peak_hour(C2)) / 2,
                                     "sunday": (np.array(days[sun]) - base) if sun in days else None})
    # Equal weight per holiday on the real side, as the sim households are spread equally.
    real_rows = [r for h in HOLIDAYS_2013 for r in real_by_h[h]]
    real_profile = np.mean([np.mean([r["d"] for r in real_by_h[h]], axis=0) for h in HOLIDAYS_2013 if real_by_h[h]], axis=0)
    sim_day = [float(r["d"][DAYTIME_T1].sum()) for r in rows]
    real_day = [float(r["d"][DAYTIME_T1].sum()) for r in real_rows]
    res = {
        "n_sim_households": len(rows), "n_real_household_days": len(real_rows),
        "H1a_daytime": {"sim": boot_mean(sim_day), "real": boot_mean(real_day)},
        "H1b_peak_shift_h": {"sim": boot_mean([r["dpeak"] for r in rows]), "real": boot_mean([r["dpeak"] for r in real_rows])},
        "H1c_event_vs_placebo_daytime": boot_mean([float(r["dP"][DAYTIME_T1].sum()) for r in rows if r["dP"] is not None]),
        "daily_kwh": {"sim": boot_mean([float(r["d"].sum()) for r in rows]), "real": boot_mean([float(r["d"].sum()) for r in real_rows])},
        "magnitude_daytime": ratio(sim_day, real_day),
        "magnitude_daily": ratio([float(r["d"].sum()) for r in rows], [float(r["d"].sum()) for r in real_rows]),
        "blocks": block_agreement([r["d"] for r in rows], [real_profile]),
        "profiles": {"sim": np.mean([r["d"] for r in rows], axis=0).round(4).tolist() if rows else [], "real": real_profile.round(4).tolist()},
    }
    res["_rows"] = rows
    res["_real_rows"] = real_rows
    return res


# ------------------------------------------------------------------ T2 clock changes

def _peak_of_mean(profiles: list[np.ndarray]) -> float:
    return peak_hour(np.mean(profiles, axis=0))


def t2(boot: int = BOOT) -> dict:
    sim = sim_days("T2")
    by = defaultdict(dict)
    for s in sim:
        by[s["house"]][s["date"]] = s["half"]
    dates = [d for p in T2_DATES.values() for d in p]
    real = lcl_days(dates, tag="x2")
    # Timestamp check around the clock change.
    before = [np.array(v["2013-03-20"]) for v in real.values() if "2013-03-20" in v]
    after = [np.array(v["2013-04-17"]) for v in real.values() if "2013-04-17" in v]
    moved = _peak_of_mean(after) - _peak_of_mean(before) if before and after else 0.0
    gmt = abs(moved) >= 0.75
    out: dict = {"timestamp_check": {"morning_peak_shift_h": moved, "treated_as_gmt": gmt}}
    for season, (b, a) in T2_DATES.items():
        res = {}
        for name, win in (("evening_17_20", EVENING), ("morning_06_08", MORNING)):
            sim_d = [float(d[a][win].sum() - d[b][win].sum()) for d in by.values() if a in d and b in d]
            real_d = []
            for v in real.values():
                if a in v and b in v:
                    A, B = np.array(v[a]), np.array(v[b])
                    if gmt:  # a BST day's local 04:00 window starts one hour (2 slots) earlier in GMT
                        bst = {"2013-04-17", "2013-10-23"}
                        A = np.roll(A, 2) if a in bst else A
                        B = np.roll(B, 2) if b in bst else B
                    real_d.append(float(A[win].sum() - B[win].sum()))
            res[name] = {"sim": boot_mean(sim_d), "real": boot_mean(real_d), "magnitude": ratio(sim_d, real_d)}
        out[season] = res
    return out


# ------------------------------------------------------------------ T3 dull vs bright

def t3(boot: int = BOOT) -> dict:
    pairs = json.loads((X.exp_dir("T3") / "jobs.list.json").read_text())
    by_house = defaultdict(list)
    for j in pairs:
        by_house[j["houseId"]].append(j["date"])
    sim = {(s["house"], s["date"]): s["half"] for s in sim_days("T3")}
    weather = _daytime_weather()
    sim_d, months = [], {}
    for house, ds in by_house.items():
        dull, bright = sorted(ds, key=lambda d: -weather.get(d, 0))
        months[dull[:7]] = (dull, bright)
        if (house, dull) in sim and (house, bright) in sim:
            sim_d.append(float(sim[(house, dull)][DAYTIME_T3].sum() - sim[(house, bright)][DAYTIME_T3].sum()))
    real = lcl_days(sorted({d for p in months.values() for d in p}), tag="x3")
    per_month = []
    for dull, bright in months.values():
        v = [float(np.array(h[dull])[DAYTIME_T3].sum() - np.array(h[bright])[DAYTIME_T3].sum()) for h in real.values() if dull in h and bright in h]
        if v:
            per_month.append(v)
    real_d = [x for v in per_month for x in v]
    return {"H3_daytime": {"sim": boot_mean(sim_d), "real": boot_mean(real_d)}, "magnitude": ratio(sim_d, real_d),
            "pairs": {k: list(v) for k, v in sorted(months.items())}}


def _daytime_weather() -> dict[str, float]:
    raw = json.loads((Path(R.PROCESSED) / "openmeteo" / "london_2013.json").read_text())
    h = raw["hourly"]
    acc = defaultdict(list)
    for t, c in zip(h["time"], h["cloud_cover"]):
        if 8 <= int(t[11:13]) < 16:
            acc[t[:10]].append(float(c))
    return {d: float(np.mean(v)) for d, v in acc.items()}


# ------------------------------------------------------------------ T4 stay at home

def atus_weight(resp: pd.DataFrame) -> pd.Series:
    """Final person weight.  ATUS sets TUFNWGTP to -1 for 2020 and gives TU20FWGT instead."""
    return resp.TUFNWGTP.where(resp.TUYEAR != 2020, resp.TU20FWGT)


def atus_2019_2020() -> dict:
    """Weighted minutes per day per category (and at home), ATUS 2019 vs 2020, diary days 10 May – 31 Dec, no holidays."""
    CACHE.mkdir(parents=True, exist_ok=True)
    cache = CACHE / "atus_2019_2020_w20.json"
    if cache.exists():
        return json.loads(cache.read_text())
    from mappings import map_atus
    resp = pd.read_csv(EXTRACT / "atusresp_0324.dat", usecols=["TUCASEID", "TUYEAR", "TRHOLIDAY", "TUFNWGTP", "TU20FWGT", "TUDIARYDATE"], low_memory=False)
    resp = resp[resp.TUYEAR.isin([2019, 2020]) & (resp.TRHOLIDAY == 0)].copy()
    resp["TUFNWGTP"] = atus_weight(resp)
    md = resp.TUDIARYDATE.astype(str).str[4:8].astype(int)
    resp = resp[md >= 510]
    ids = set(resp.TUCASEID)
    parts = []
    for chunk in pd.read_csv(EXTRACT / "atusact_0324.dat", usecols=["TUCASEID", "TRCODEP", "TUACTDUR24", "TEWHERE"], chunksize=1_000_000, low_memory=False):
        sub = chunk[chunk.TUCASEID.isin(ids)]
        if len(sub):
            parts.append(sub)
    act = pd.concat(parts, ignore_index=True)
    code = act.TRCODEP.astype("int64").astype(str).str.zfill(6)
    where = pd.to_numeric(act.TEWHERE, errors="coerce").fillna(-1).astype(int)
    at_home = ~((where >= 2) & ~where.isin([89, 99])) & ~code.str.startswith("18")
    act["cat"] = [R.NAMES[int(map_atus(c, h)[1:]) - 1] for c, h in zip(code, at_home)]
    act["dur"] = act.TUACTDUR24.clip(lower=0)
    wide = act.pivot_table(index="TUCASEID", columns="cat", values="dur", aggfunc="sum", fill_value=0)
    wide = wide.reindex(columns=R.NAMES, fill_value=0)
    wide["home_minutes"] = 1440 - wide["out"]
    wide = wide.join(resp.set_index("TUCASEID")[["TUYEAR", "TUFNWGTP"]], how="inner")
    out = {}
    for y in (2019, 2020):
        g = wide[wide.TUYEAR == y]
        w = g.TUFNWGTP.to_numpy(float)
        out[str(y)] = {c: float(np.average(g[c].to_numpy(float), weights=w)) for c in R.NAMES + ["home_minutes"]}
        out[str(y)]["n"] = int(len(g))
    cache.write_text(json.dumps(out))
    return out


def _respondent_minutes(d: Path) -> dict[str, float] | None:
    cfg = X.config(d)
    resp = next((p for p in cfg["people"] if p.get("role") == "respondent"), cfg["people"][0])
    arr = X.person_arrays(X.read_jsonl(d / "activity.jsonl"), resp["id"])
    if arr is None:
        return None
    counts = np.bincount(arr["codes"], minlength=16) * 10
    m = {R.NAMES[i]: float(counts[i]) for i in range(16)}
    m["home_minutes"] = float(1440 - counts[14])
    return m


def t4(boot: int = BOOT) -> dict:
    real = atus_2019_2020()
    d_real = {c: real["2020"][c] - real["2019"][c] for c in R.NAMES + ["home_minutes"]}
    deltas = defaultdict(list)
    kwh = {"daily": [], "daytime_share": [], "peak": []}
    for d in X.jobs("T4"):
        s = X.summary(d)
        base = X.EXP / s["pairOf"].replace("/", "/jobs/", 1)
        if not (base / "summary.json").exists() or not X.summary(base).get("valid"):
            continue
        a, b = _respondent_minutes(d), _respondent_minutes(base)
        if a is None or b is None:
            continue
        for c in a:
            deltas[c].append(a[c] - b[c])
        ha, hb = X.sim_house_day(d)["half"], X.sim_house_day(base)["half"]
        kwh["daily"].append(float(ha.sum() - hb.sum()))
        share = lambda h: float(h[slots(9, 17)].sum() / h.sum()) if h.sum() > 0 else np.nan
        kwh["daytime_share"].append(share(ha) - share(hb))
        kwh["peak"].append(peak_hour(ha) - peak_hour(hb))
    sim_mean = {c: float(np.mean(v)) for c, v in deltas.items()}
    tested = [c for c in d_real if abs(d_real[c]) >= 5 and c in sim_mean]
    agree = [c for c in tested if np.sign(sim_mean[c]) == np.sign(d_real[c])]
    from scipy.stats import spearmanr
    rho = spearmanr([sim_mean[c] for c in tested], [d_real[c] for c in tested]).correlation if len(tested) > 2 else float("nan")
    return {
        "n_pairs": len(kwh["daily"]), "real_n": {y: real[y]["n"] for y in ("2019", "2020")},
        "per_category": {c: {"sim": sim_mean.get(c), "sim_ci": boot_mean(deltas[c])["ci"] if c in deltas else None, "real": d_real[c]} for c in d_real},
        "H4a": {"tested": tested, "agree": agree, "k": len(agree), "n": len(tested), "p": sign_test_p(len(agree), len(tested))},
        "H4b_spearman": float(rho),
        "forecast": {k: boot_mean(v) for k, v in kwh.items()},
    }


# ------------------------------------------------------------------ T1 attribution

def t1_attribution(t1res: dict) -> dict:
    rows = t1res["_rows"]
    dev, act = defaultdict(list), defaultdict(list)
    for r in rows:
        if r["P"] is None:
            continue
        a, b = device_kwh(r["H"]["dir"]), device_kwh(r["P"]["dir"])
        for k in set(a) | set(b):
            dev[k].append(a.get(k, 0) - b.get(k, 0))
        a, b = activity_minutes(r["H"]["dir"]), activity_minutes(r["P"]["dir"])
        for k in set(a) | set(b):
            act[k].append(a.get(k, 0) - b.get(k, 0))
    n = len(next(iter(dev.values()), []))
    dev_mean = {k: float(np.sum(v) / n) for k, v in dev.items()} if n else {}
    act_mean = {k: float(np.sum(v) / n) for k, v in act.items()} if n else {}
    real = refit_holiday_classes()
    tested = [c for c in real if abs(real[c]) >= 0.05 and c in dev_mean]
    agree = [c for c in tested if np.sign(dev_mean[c]) == np.sign(real[c])]
    return {"n_households": n, "device_kwh_delta": dict(sorted(dev_mean.items(), key=lambda kv: -abs(kv[1]))),
            "person_minutes_delta_all_members": dict(sorted(act_mean.items(), key=lambda kv: -abs(kv[1]))),
            "refit_real_class_delta": real, "class_sign_agreement": {"tested": tested, "agree": agree}}


def refit_holiday_classes() -> dict[str, float]:
    """REFIT: per class kWh, bank holiday minus mean(same weekday ±7 days), mean over house-holidays."""
    sp = pd.read_csv(PROCESSED / "splits" / "refit_split.csv")
    acc = defaultdict(list)
    for h in sp.id.tolist():
        need = [x for hol in REFIT_HOLIDAYS for x in (hol, shift(hol, -7), shift(hol, 7))]
        days = R.refit_days(h, need)
        for hol in REFIT_HOLIDAYS:
            trio = [days.get(x) for x in (hol, shift(hol, -7), shift(hol, 7))]
            if any(t is None for t in trio):
                continue
            for cls in set(trio[0]["classes"]) & set(trio[1]["classes"]) & set(trio[2]["classes"]):
                k = lambda t: float(t["classes"][cls].sum()) / 60000
                acc[cls].append(k(trio[0]) - (k(trio[1]) + k(trio[2])) / 2)
            acc["_total"].append(float(trio[0]["total"].sum() / 60000 - (trio[1]["total"].sum() + trio[2]["total"].sum()) / 120000))
    return {c: float(np.mean(v)) for c, v in acc.items() if v}


# ------------------------------------------------------------------ T5 robustness

def t5_key(s: dict) -> str:
    """Arm of a T5 day.  Temperature 1.0 is stored as the integer 1 in the summary."""
    if s["event"] == "holiday_alt":
        return "alt"
    return f"{'H' if s['event'] else 'P'}{float(s['temperature'])}"


def t5() -> dict:
    sim = sim_days("T5")
    x1sim = {(s["house"], s["event"], s["date"]): s for s in sim_days("T1")}
    by = defaultdict(dict)
    for s in sim:
        by[s["house"]][t5_key(s)] = s["half"]
    out = {}
    # Per-household holiday − placebo at each temperature; 0.7 is a second draw of the T1 main-run pair
    # (runs/temperature_sens), "main" is the T1 main run itself.
    eff: dict[str, dict[str, float]] = {}
    for t in (0.3, 0.7, 1.0):
        eff[f"T{t}"] = {h: float(v[f"H{t}"][DAYTIME_T1].sum() - v[f"P{t}"][DAYTIME_T1].sum()) for h, v in sorted(by.items()) if f"H{t}" in v and f"P{t}" in v}
        out[f"T{t}"] = boot_mean(list(eff[f"T{t}"].values()))
    main = {}
    for house in sorted(by):
        h = next((s for (hh, e, d), s in x1sim.items() if hh == house and e == "holiday" and d in HOLIDAYS_2013), None)
        p = next((s for (hh, e, d), s in x1sim.items() if hh == house and e is None and d in HOLIDAYS_2013), None)
        if h is not None and p is not None:
            main[house] = float(h["half"][DAYTIME_T1].sum() - p["half"][DAYTIME_T1].sum())

    def paired(a: dict, b: dict) -> dict:
        return boot_mean([a[k] - b[k] for k in sorted(set(a) & set(b))])

    out["paired"] = {"T1.0_minus_T0.7": paired(eff["T1.0"], eff["T0.7"]), "T0.3_minus_T0.7": paired(eff["T0.3"], eff["T0.7"]),
                     "T1.0_minus_T0.3": paired(eff["T1.0"], eff["T0.3"]), "T0.7_redraw_minus_main": paired(eff["T0.7"], main)}
    k = sorted(set(eff["T0.7"]) & set(main))
    if len(k) > 2:
        a, b = np.array([eff["T0.7"][h] for h in k]), np.array([main[h] for h in k])
        out["redraw"] = {"n": len(k), "sd_of_difference": float(np.std(a - b, ddof=1)), "corr": float(np.corrcoef(a, b)[0, 1])}
    alts = []
    for house, v in by.items():
        p = next((s for (h, e, _), s in x1sim.items() if h == house and e is None and s["date"] in HOLIDAYS_2013), None)
        if "alt" in v and p is not None:
            alts.append(float(v["alt"][DAYTIME_T1].sum() - p["half"][DAYTIME_T1].sum()))
    out["holiday_alt_wording"] = boot_mean(alts)
    out["robust"] = all(out[k].get("mean", -1) > 0 for k in ("T0.3", "T0.7", "T1.0", "holiday_alt_wording"))
    return out


# ------------------------------------------------------------------ main

def verdicts(r: dict) -> dict:
    v = {}

    def same(sim: dict, real: dict) -> bool:
        return "mean" in sim and "mean" in real and np.sign(sim["mean"]) == np.sign(real["mean"])

    t1r, t2r, t3r, t4r = r.get("T1", {}), r.get("T2", {}), r.get("T3", {}), r.get("T4", {})
    if t1r:
        a = t1r["H1a_daytime"]
        v["H1a"] = {"p": a["sim"].get("p_gt0", 1), "same_sign_as_real": same(a["sim"], a["real"])}
        b = t1r["H1b_peak_shift_h"]
        v["H1b"] = {"p": b["sim"].get("p_gt0", 1), "same_sign_as_real": same(b["sim"], b["real"])}
        v["H1c"] = {"p": t1r["H1c_event_vs_placebo_daytime"].get("p_gt0", 1), "same_sign_as_real": True}
    if t2r:
        s = t2r["spring"]["evening_17_20"]
        v["H2s"] = {"p": s["sim"].get("p_lt0", 1), "same_sign_as_real": same(s["sim"], s["real"])}
        a = t2r["autumn"]["evening_17_20"]
        v["H2a"] = {"p": a["sim"].get("p_gt0", 1), "same_sign_as_real": same(a["sim"], a["real"])}
    if t3r:
        h = t3r["H3_daytime"]
        v["H3"] = {"p": h["sim"].get("p_gt0", 1), "same_sign_as_real": same(h["sim"], h["real"])}
    if t4r:
        v["H4a"] = {"p": t4r["H4a"]["p"], "same_sign_as_real": True}
    adj = holm({k: x["p"] for k, x in v.items()})
    for k in v:
        v[k]["p_holm"] = adj[k]
        v[k]["holds"] = bool(adj[k] < 0.05 and v[k]["same_sign_as_real"])
    return v


def _json(o):
    return bool(o) if isinstance(o, np.bool_) else float(o)


def main(boot: int = BOOT) -> dict:
    out: dict = {}
    if X.jobs("T1"):
        t1r = t1(boot)
        out["T1"] = {k: v for k, v in t1r.items() if not k.startswith("_")}
        out["T1_attribution"] = t1_attribution(t1r)
    if X.jobs("T2"):
        out["T2"] = t2(boot)
    if X.jobs("T3"):
        out["T3"] = t3(boot)
    if X.jobs("T4"):
        out["T4"] = t4(boot)
    if X.jobs("T5"):
        out["T5"] = t5()
    
    out["verdicts"] = verdicts(out)
    (X.EXP / "EVENTS.json").write_text(json.dumps(out, indent=1, default=_json))
    return out


if __name__ == "__main__":
    import sys
    res = main()
    print(json.dumps(res.get("verdicts"), indent=1, default=_json))
