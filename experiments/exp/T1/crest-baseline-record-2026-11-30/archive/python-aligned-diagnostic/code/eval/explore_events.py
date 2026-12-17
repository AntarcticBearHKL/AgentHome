"""Exploratory event analyses (not pre-registered; reported as exploratory).

1. holiday_mechanism: do simulated people change activities on the bank holiday the
   way real people do on public holidays?  Sim: X1, every person aged 15+, holiday
   minus mean(same weekday -7, +7).  Real: ATUS 2003-2019, weekday diaries, holiday
   minus non-holiday weekday, weighted.  ATUS is American and its holidays differ
   from UK bank holidays; the comparison is about the direction of activity change.
2. stayhome_by_employment: is the T4 response larger for employed respondents, as
   it is in ATUS 2019 -> 2020?
3. direction_table: every event comparison with a real counterpart in EVENTS.json
   plus 1 and 2, with sign agreement, so nothing is picked.

Writes runs/exp/EVENTS_explore.json.
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

from common import EXTRACT
from eval import events_eval as E
from eval import exp_eval as X
from eval import refdata as R

CATS = R.NAMES + ["home_minutes"]
MIN_REAL = 5.0  # minutes/day, the H4a rule


def atus_wide(years: range) -> pd.DataFrame:
    """Per respondent: minutes per category, year, weight, holiday flag, weekday, employment."""
    cache = E.CACHE / f"atus_wide_{years.start}_{years.stop - 1}.parquet"
    if cache.exists():
        return pd.read_parquet(cache)
    from mappings import map_atus
    resp = pd.read_csv(EXTRACT / "atusresp_0324.dat",
                       usecols=["TUCASEID", "TUYEAR", "TRHOLIDAY", "TUFNWGTP", "TU20FWGT", "TUDIARYDAY", "TELFS"], low_memory=False)
    resp = resp[resp.TUYEAR.isin(list(years))].copy()
    resp["w"] = E.atus_weight(resp)
    ids = set(resp.TUCASEID)
    parts = []
    for chunk in pd.read_csv(EXTRACT / "atusact_0324.dat", usecols=["TUCASEID", "TRCODEP", "TUACTDUR24", "TEWHERE"],
                             chunksize=1_000_000, low_memory=False):
        sub = chunk[chunk.TUCASEID.isin(ids)]
        if len(sub):
            parts.append(sub)
    act = pd.concat(parts, ignore_index=True)
    code = act.TRCODEP.astype("int64").astype(str).str.zfill(6)
    where = pd.to_numeric(act.TEWHERE, errors="coerce").fillna(-1).astype(int)
    at_home = ~((where >= 2) & ~where.isin([89, 99])) & ~code.str.startswith("18")
    pairs = pd.DataFrame({"c": code, "h": at_home}).drop_duplicates()
    lut = {(c, h): R.NAMES[int(map_atus(c, h)[1:]) - 1] for c, h in zip(pairs.c, pairs.h)}
    act["cat"] = [lut[(c, h)] for c, h in zip(code, at_home)]
    act["dur"] = act.TUACTDUR24.clip(lower=0)
    wide = act.pivot_table(index="TUCASEID", columns="cat", values="dur", aggfunc="sum", fill_value=0)
    wide = wide.reindex(columns=R.NAMES, fill_value=0)
    wide["home_minutes"] = 1440 - wide["out"]
    wide = wide.join(resp.set_index("TUCASEID")[["TUYEAR", "w", "TRHOLIDAY", "TUDIARYDAY", "TELFS"]], how="inner")
    wide.to_parquet(cache)
    return wide


def pandemic_window(wide: pd.DataFrame) -> pd.DataFrame:
    """The T4 benchmark window (PREREG-X §3): diary days 10 May - 31 Dec, no holidays."""
    resp = pd.read_csv(EXTRACT / "atusresp_0324.dat", usecols=["TUCASEID", "TUDIARYDATE"], low_memory=False).set_index("TUCASEID")
    wide = wide.join(resp, how="left")
    md = wide.TUDIARYDATE.astype(str).str[4:8].astype(int)
    return wide[(wide.TRHOLIDAY == 0) & (md >= 510)]


def wmean(g: pd.DataFrame) -> dict[str, float]:
    w = g.w.to_numpy(float)
    return {c: float(np.average(g[c].to_numpy(float), weights=w)) for c in CATS}


def compare(sim: dict[str, list[float]], real: dict[str, float]) -> dict:
    from scipy.stats import spearmanr
    sim_mean = {c: float(np.mean(v)) for c, v in sim.items() if v}
    tested = [c for c in CATS if c in sim_mean and abs(real[c]) >= MIN_REAL]
    agree = [c for c in tested if np.sign(sim_mean[c]) == np.sign(real[c])]
    rho = spearmanr([sim_mean[c] for c in tested], [real[c] for c in tested]).correlation if len(tested) > 2 else float("nan")
    return {
        "per_category": {c: {"sim": sim_mean.get(c), "sim_ci": E.boot_mean(sim[c])["ci"] if sim.get(c) else None, "real": real[c]} for c in CATS},
        "tested": tested, "agree": agree, "k": len(agree), "n": len(tested),
        "sign_test_p": E.sign_test_p(len(agree), len(tested)), "spearman": float(rho),
    }


# ------------------------------------------------------------------ 1. holiday mechanism

def _person_minutes(d: Path, min_age: int = 15) -> dict[str, dict[str, float]]:
    cfg = X.config(d)
    rows = X.read_jsonl(d / "activity.jsonl")
    out = {}
    for p in cfg["people"]:
        if int(p.get("age", 99)) < min_age:
            continue
        arr = X.person_arrays(rows, p["id"])
        if arr is None:
            continue
        counts = np.bincount(arr["codes"], minlength=16) * 10
        m = {R.NAMES[i]: float(counts[i]) for i in range(16)}
        m["home_minutes"] = float(1440 - counts[14])
        m["_employed"] = p.get("employment") in ("full_time", "part_time")
        out[p["id"]] = m
    return out


def holiday_mechanism() -> dict:
    by = defaultdict(dict)
    for s in E.sim_days("T1"):
        tag = "H" if s["event"] == "holiday" else ("P" if s["date"] in E.HOLIDAYS_2013 else s["date"])
        by[s["house"]][tag] = s
    sim_all, sim_emp = defaultdict(list), defaultdict(list)
    for d in by.values():
        if "H" not in d:
            continue
        hol = d["H"]["date"]
        cs = [d[c] for c in (E.shift(hol, -7), E.shift(hol, 7)) if c in d]
        if not cs:
            continue
        H = _person_minutes(d["H"]["dir"])
        C = [_person_minutes(c["dir"]) for c in cs]
        for pid, h in H.items():
            base = [c[pid] for c in C if pid in c]
            if not base:
                continue
            for cat in CATS:
                delta = h[cat] - float(np.mean([b[cat] for b in base]))
                sim_all[cat].append(delta)
                if h["_employed"]:
                    sim_emp[cat].append(delta)
    wide = atus_wide(range(2003, 2020))
    wk = wide[wide.TUDIARYDAY.between(2, 6)]
    real_all = {c: wmean(wk[wk.TRHOLIDAY == 1])[c] - wmean(wk[wk.TRHOLIDAY == 0])[c] for c in CATS}
    emp = wk[wk.TELFS.isin([1, 2])]
    real_emp = {c: wmean(emp[emp.TRHOLIDAY == 1])[c] - wmean(emp[emp.TRHOLIDAY == 0])[c] for c in CATS}
    return {
        "n_sim_people": len(sim_all["out"]), "n_sim_employed": len(sim_emp["out"]),
        "n_real_holiday": int((wk.TRHOLIDAY == 1).sum()), "n_real_weekday": int((wk.TRHOLIDAY == 0).sum()),
        "all": compare(sim_all, real_all), "employed": compare(sim_emp, real_emp),
    }


# ------------------------------------------------------------------ 2. stay-at-home by employment

def stayhome_by_employment() -> dict:
    sim = {True: defaultdict(list), False: defaultdict(list)}
    for d in X.jobs("T4"):
        s = X.summary(d)
        base = X.EXP / s["pairOf"].replace("/", "/jobs/", 1)
        if not (base / "summary.json").exists() or not X.summary(base).get("valid"):
            continue
        cfg = X.config(d)
        resp = next((p for p in cfg["people"] if p.get("role") == "respondent"), cfg["people"][0])
        a, b = E._respondent_minutes(d), E._respondent_minutes(base)
        if a is None or b is None:
            continue
        employed = resp.get("employment") in ("full_time", "part_time")
        for c in CATS:
            sim[employed][c].append(a[c] - b[c])
    wide = pandemic_window(atus_wide(range(2019, 2021)))
    out = {}
    for employed, codes in ((True, [1, 2]), (False, [3, 4, 5])):
        g = wide[wide.TELFS.isin(codes)]
        r19, r20 = wmean(g[g.TUYEAR == 2019]), wmean(g[g.TUYEAR == 2020])
        real = {c: r20[c] - r19[c] for c in CATS}
        out["employed" if employed else "not_employed"] = {"n_sim": len(sim[employed]["out"]), **compare(sim[employed], real)}
    key = ["home_minutes", "work_or_study_at_home", "out"]
    gap = {}
    for c in key:
        e, n = out["employed"]["per_category"][c], out["not_employed"]["per_category"][c]
        if e["sim"] is None or n["sim"] is None:
            continue
        gap[c] = {"sim_employed_minus_not": e["sim"] - n["sim"], "real_employed_minus_not": e["real"] - n["real"],
                  "same_sign": bool(np.sign(e["sim"] - n["sim"]) == np.sign(e["real"] - n["real"]))}
    out["employment_gap"] = gap
    return out


# ------------------------------------------------------------------ 3. every comparison

def direction_table(ev: dict, hol: dict, stay: dict) -> dict:
    rows = []

    def add(group: str, name: str, sim: float | None, real: float | None, pre: bool) -> None:
        if sim is None or real is None or abs(real) < 1e-9:
            return
        rows.append({"group": group, "test": name, "sim": sim, "real": real, "same_sign": bool(np.sign(sim) == np.sign(real)), "preregistered": pre})

    x1 = ev["T1"]
    add("T1", "daytime kWh (H1a)", x1["H1a_daytime"]["sim"]["mean"], x1["H1a_daytime"]["real"]["mean"], True)
    add("T1", "morning peak (H1b)", x1["H1b_peak_shift_h"]["sim"]["mean"], x1["H1b_peak_shift_h"]["real"]["mean"], True)
    add("T1", "daily kWh", x1["daily_kwh"]["sim"]["mean"], x1["daily_kwh"]["real"]["mean"], True)
    for i, (s, r) in enumerate(zip(x1["blocks"]["sim_blocks"], x1["blocks"]["real_blocks"])):
        add("T1 blocks", f"{4 + 3 * i:02d}:00 block", s, r, True)
    for season, pre in (("spring", "H2s"), ("autumn", "H2a")):
        for win in ("evening_17_20", "morning_06_08"):
            v = ev["T2"][season][win]
            add("T2", f"{season} {win}" + (f" ({pre})" if win.startswith("evening") else ""), v["sim"]["mean"], v["real"]["mean"], True)
    add("T3", "daytime kWh (H3)", ev["T3"]["H3_daytime"]["sim"]["mean"], ev["T3"]["H3_daytime"]["real"]["mean"], True)
    for c, v in ev["T4"]["per_category"].items():
        if abs(v["real"]) >= MIN_REAL:
            add("T4 (H4a)", c, v["sim"], v["real"], True)
    for c in hol["all"]["tested"]:
        v = hol["all"]["per_category"][c]
        add("Holiday activities vs ATUS (exploratory)", c, v["sim"], v["real"], False)
    for c, v in stay["employment_gap"].items():
        add("Stay-home employment gap (exploratory)", c, v["sim_employed_minus_not"], v["real_employed_minus_not"], False)
    k = sum(r["same_sign"] for r in rows)
    pre = [r for r in rows if r["preregistered"]]
    kp = sum(r["same_sign"] for r in pre)
    return {"rows": rows, "all": {"k": k, "n": len(rows)}, "preregistered": {"k": kp, "n": len(pre)}}


def main() -> dict:
    ev = json.loads((X.EXP / "EVENTS.json").read_text(encoding="utf-8"))
    hol = holiday_mechanism()
    stay = stayhome_by_employment()
    out = {"holiday_mechanism": hol, "stayhome_by_employment": stay, "direction_table": direction_table(ev, hol, stay)}
    (X.EXP / "EVENTS_explore.json").write_text(json.dumps(out, indent=1, default=E._json), encoding="utf-8")
    return out


if __name__ == "__main__":
    r = main()
    print(json.dumps({k: {kk: vv for kk, vv in v.items() if kk not in ("per_category", "rows")} if isinstance(v, dict) else v
                      for k, v in r.items()}, indent=1, default=E._json)[:6000])
