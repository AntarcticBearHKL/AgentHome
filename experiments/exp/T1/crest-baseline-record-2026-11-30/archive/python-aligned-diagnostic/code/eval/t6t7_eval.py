"""Follow-up experiments T6 (indoor daylight, L1) and T7 (in-home meter display, M1).

Hypotheses, windows and tests are fixed in prereg/PREREG-X2.md.

    PYTHONPATH=. .venv/Scripts/python.exe -m eval.t6t7_eval
"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

from eval import events_eval as E
from eval import exp_eval as X
from eval import refdata as R

SEED = E.SEED
WINDOW_T7 = E.slots(17, 20)
DAYTIME_T6 = E.DAYTIME_T3
SHIFTABLE = {"washer", "washer_dryer", "dryer", "dishwasher", "oven"}
PRICE_WORDS = re.compile(r"\b(price|prices|rate|cost|costs|spent|spend|£|HIGH|expensive|cheaper|cheap)\b", re.I)


def _events(d: Path) -> list[dict]:
    return X.read_jsonl(d / "events.jsonl")


def _class_kwh(d: Path, cls: str, window: slice) -> float:
    lo, hi = window.start * 30, window.stop * 30
    wh = 0.0
    for r in X.read_jsonl(d / "power.jsonl"):
        if r.get("deviceClass") == cls and lo <= int(r["minute"]) < hi:
            wh += float(r["w"]) / 60
    return wh / 1000


def _dark_refusals(d: Path) -> int:
    # Direct refusals and refused plan steps (cancelPlan logs the reason in its payload).
    return sum(1 for e in _events(d) if "It is too dark in the" in json.dumps(e, ensure_ascii=False))


def _lights_on(d: Path) -> int:
    return sum(1 for e in _events(d) if e.get("type") == "device_start" and str((e.get("payload") or {}).get("objectId", "")).startswith("light"))


def _starts_in(d: Path, lo_clock: int, hi_clock: int) -> int:
    n = 0
    for e in _events(d):
        p = e.get("payload") or {}
        if e.get("type") != "device_start" or p.get("deviceClass") not in SHIFTABLE:
            continue
        clock = 240 + int(e.get("t", 0))
        if lo_clock <= clock < hi_clock:
            n += 1
    return n


def _price_mentions(d: Path) -> tuple[int, int]:
    hit = total = 0
    for r in X.read_jsonl(d / "llm.jsonl"):
        if str(r.get("key", "")).startswith(("compress:", "yesterday:")):
            continue
        total += 1
        if PRICE_WORDS.search(json.dumps(r.get("response"), ensure_ascii=False)):
            hit += 1
    return hit, total


# ------------------------------------------------------------------ T6

def t6() -> dict:
    jobs = json.loads((X.exp_dir("T6") / "jobs.list.json").read_text())
    weather = E._daytime_weather()
    by_house = defaultdict(set)
    for j in jobs:
        by_house[j["houseId"]].add(j["date"])
    l1 = {(s["house"], s["date"]): s for s in E.sim_days("T6")}
    ours = {(s["house"], s["date"]): s for s in E.sim_days("T3")}
    eff, eff_ours, diff, light, refusals, lights = [], [], [], [], [], []
    months = {}
    for house, ds in sorted(by_house.items()):
        dull, bright = sorted(ds, key=lambda d: -weather.get(d, 0))
        months[dull[:7]] = (dull, bright)
        a, b = l1.get((house, dull)), l1.get((house, bright))
        if not (a and b):
            continue
        e = float(a["half"][DAYTIME_T6].sum() - b["half"][DAYTIME_T6].sum())
        eff.append(e)
        light.append(_class_kwh(a["dir"], "light", DAYTIME_T6) - _class_kwh(b["dir"], "light", DAYTIME_T6))
        refusals.append((_dark_refusals(a["dir"]), _dark_refusals(b["dir"])))
        lights.append((_lights_on(a["dir"]), _lights_on(b["dir"])))
        oa, ob = ours.get((house, dull)), ours.get((house, bright))
        if oa and ob:
            eo = float(oa["half"][DAYTIME_T6].sum() - ob["half"][DAYTIME_T6].sum())
            eff_ours.append(eo)
            diff.append(e - eo)
    real = E.lcl_days(sorted({d for p in months.values() for d in p}), tag="x3")
    real_d = [float(np.array(h[dull])[DAYTIME_T6].sum() - np.array(h[bright])[DAYTIME_T6].sum())
              for dull, bright in months.values() for h in real.values() if dull in h and bright in h]
    return {
        "H6_daytime": {"sim": E.boot_mean(eff), "real": E.boot_mean(real_d)},
        "magnitude": E.ratio(eff, real_d),
        "light_kwh_daytime": E.boot_mean(light),
        "ours_same_households": E.boot_mean(eff_ours),
        "l1_minus_ours_effect": E.boot_mean(diff),
        "dark_refusals_mean": {"dull": float(np.mean([r[0] for r in refusals])) if refusals else None,
                               "bright": float(np.mean([r[1] for r in refusals])) if refusals else None},
        "lights_switched_on_mean": {"dull": float(np.mean([r[0] for r in lights])) if lights else None,
                                    "bright": float(np.mean([r[1] for r in lights])) if lights else None},
    }


# ------------------------------------------------------------------ T7

def _t7_real(dates: list[str], houses: int = 150) -> list[float]:
    events = pd.read_csv(R.PROCESSED / "lcl_price_events.csv")
    isev = set(events.date)
    out = []
    for _, f in R.lcl_tou_effect_frames(houses, SEED):
        per = []
        for hd in dates:
            w = R.lcl_window(f, hd)
            if w is None:
                continue
            base = []
            for k in range(1, 6):
                for sign in (-1, 1):
                    nd = E.shift(hd, 7 * k * sign)
                    if nd in isev or not nd.startswith("2013"):
                        continue
                    bw = R.lcl_window(f, nd)
                    if bw is not None:
                        base.append(bw)
                if len(base) >= 2:
                    break
            if base:
                per.append(float(w[WINDOW_T7].sum() - np.mean(base, axis=0)[WINDOW_T7].sum()))
        if per:
            out.append(float(np.mean(per)))
    return out


def t7() -> dict:
    jobs = json.loads((X.exp_dir("T7") / "jobs.list.json").read_text())
    ev_dates = set(pd.read_csv(R.PROCESSED / "lcl_price_events.csv").date)
    sims = {(s["house"], s["date"], X.summary(s["dir"]).get("condition")): s for s in E.sim_days("T7")}
    plan = defaultdict(dict)
    for j in jobs:
        role = "O" if j["condition"] == "Ours" else ("E" if j["date"] in ev_dates else "N")
        plan[j["houseId"]][role] = (j["date"], j["condition"])
    from_win = {}
    ewin = pd.read_csv(R.PROCESSED / "lcl_price_events.csv").set_index("date")
    en, eo, en_full, eo_full, before, after, daily_en, daily_eo = [], [], [], [], [], [], [], []
    starts = {"E": [], "N": [], "O": []}
    mentions = {"E": [0, 0], "N": [0, 0], "O": [0, 0]}
    for house, roles in sorted(plan.items()):
        got = {r: sims.get((house, d, c)) for r, (d, c) in roles.items()}
        edate = roles["E"][0]
        hours = float(ewin.loc[edate, "hours"]) if edate in ewin.index else 3.0
        full = E.slots(17, 17 + hours)
        pre, post = E.slots(14, 17), E.slots(17 + hours, min(28, 20 + hours))
        for r, s in got.items():
            if s is None:
                continue
            starts[r].append(_starts_in(s["dir"], 17 * 60, int((17 + hours) * 60)))
            h, t = _price_mentions(s["dir"])
            mentions[r][0] += h
            mentions[r][1] += t
        if got.get("E") and got.get("N"):
            a, b = got["E"]["half"], got["N"]["half"]
            en.append(float(a[WINDOW_T7].sum() - b[WINDOW_T7].sum()))
            en_full.append(float(a[full].sum() - b[full].sum()))
            before.append(float(a[pre].sum() - b[pre].sum()))
            after.append(float(a[post].sum() - b[post].sum()))
            daily_en.append(float(a.sum() - b.sum()))
        if got.get("E") and got.get("O"):
            a, b = got["E"]["half"], got["O"]["half"]
            eo.append(float(a[WINDOW_T7].sum() - b[WINDOW_T7].sum()))
            eo_full.append(float(a[full].sum() - b[full].sum()))
            daily_eo.append(float(a.sum() - b.sum()))
        from_win[house] = hours
    real = _t7_real(sorted({roles["E"][0] for roles in plan.values()}))
    return {
        "H7a_window": {"sim": E.boot_mean(en), "real": E.boot_mean(real)},
        "H7b_window": {"sim": E.boot_mean(eo)},
        "magnitude": E.ratio(en, real),
        "event_window_E_minus_N": E.boot_mean(en_full),
        "event_window_E_minus_O": E.boot_mean(eo_full),
        "three_hours_before_E_minus_N": E.boot_mean(before),
        "three_hours_after_E_minus_N": E.boot_mean(after),
        "daily_E_minus_N": E.boot_mean(daily_en),
        "daily_E_minus_O": E.boot_mean(daily_eo),
        "shiftable_starts_in_window_mean": {k: (float(np.mean(v)) if v else None) for k, v in starts.items()},
        "price_mention_share": {k: (v[0] / v[1] if v[1] else None) for k, v in mentions.items()},
    }


def verdicts(r6: dict, r7: dict) -> dict:
    def same(sim: dict, real: dict) -> bool:
        return bool(sim.get("n") and real.get("n") and np.sign(sim["mean"]) == np.sign(real["mean"]))
    p = {"H6": r6["H6_daytime"]["sim"].get("p_gt0", 1.0),
         "H7a": r7["H7a_window"]["sim"].get("p_lt0", 1.0),
         "H7b": r7["H7b_window"]["sim"].get("p_lt0", 1.0)}
    ph = E.holm(p)
    sign = {"H6": same(r6["H6_daytime"]["sim"], r6["H6_daytime"]["real"]),
            "H7a": same(r7["H7a_window"]["sim"], r7["H7a_window"]["real"]),
            "H7b": True}
    return {k: {"p": p[k], "p_holm": ph[k], "same_sign_as_real": sign[k], "holds": bool(ph[k] < 0.05 and sign[k])} for k in p}


def main() -> dict:
    r6, r7 = t6(), t7()
    out = {"T6": r6, "T7": r7, "verdicts": verdicts(r6, r7)}
    (X.EXP / "T6T7.json").write_text(json.dumps(out, indent=1, default=E._json), encoding="utf-8")
    return out


if __name__ == "__main__":
    print(json.dumps(main()["verdicts"], indent=1))
