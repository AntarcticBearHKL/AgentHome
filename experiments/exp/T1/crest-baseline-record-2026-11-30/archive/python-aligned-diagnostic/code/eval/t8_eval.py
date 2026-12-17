"""Planned outings on an ordinary, an ash-cloud and a stay-at-home day: T8 (prereg/PREREG-X4.md).

    PYTHONPATH=. .venv/Scripts/python.exe -m eval.t8_eval
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from eval import events_eval as E
from eval import exp_eval as X
from eval.outings import household_means

TAGS = {"plan": "O", "planash": "A", "planhome": "S"}


def days() -> dict[str, dict[str, Path]]:
    """houseId|date -> role (O, A, S) -> run directory, valid days only."""
    out: dict[str, dict[str, Path]] = defaultdict(dict)
    for d in X.jobs("T8"):
        s = X.summary(d)
        tag = str(s["id"]).rsplit("__", 1)[-1]
        if tag in TAGS:
            out[f"{s['houseId']}|{s['date']}"][TAGS[tag]] = d
    return out


def t8() -> dict:
    deltas = defaultdict(list)
    for roles in days().values():
        m = {r: household_means(d) for r, d in roles.items()}
        a, o, s = m.get("A"), m.get("O"), m.get("S")
        if a and s and "employed" in a and "employed" in s:
            deltas["H8a_work_trips_A_minus_S"].append(a["employed"]["work_trips"] - s["employed"]["work_trips"])
            deltas["H8b_work_at_home_A_minus_S"].append(a["employed"]["work_at_home"] - s["employed"]["work_at_home"])
        if a and o and "all" in a and "all" in o:
            deltas["H8c_other_outings_A_minus_O"].append(a["all"]["other_outings"] - o["all"]["other_outings"])
        if a and o and "employed" in a and "employed" in o:
            deltas["work_trips_A_minus_O"].append(a["employed"]["work_trips"] - o["employed"]["work_trips"])
        if s and o and "all" in s and "all" in o:
            deltas["other_outings_S_minus_O"].append(s["all"]["other_outings"] - o["all"]["other_outings"])
        for x, y, name in (("A", "O", "daily_kwh_A_minus_O"), ("A", "S", "daily_kwh_A_minus_S")):
            if x in roles and y in roles:
                deltas[name].append(float(X.sim_house_day(roles[x])["half"].sum() - X.sim_house_day(roles[y])["half"].sum()))
    res = {k: E.boot_mean(v) for k, v in deltas.items()}
    res["n_households"] = len(days())
    return res


def verdicts(r: dict) -> dict:
    p = {"H8a": r.get("H8a_work_trips_A_minus_S", {}).get("p_gt0", 1.0),
         "H8b": r.get("H8b_work_at_home_A_minus_S", {}).get("p_lt0", 1.0),
         "H8c": r.get("H8c_other_outings_A_minus_O", {}).get("p_lt0", 1.0)}
    ph = E.holm(p)
    return {k: {"p": p[k], "p_holm": ph[k], "holds": bool(ph[k] < 0.05)} for k in p}


def main() -> dict:
    r = t8()
    out = {"T8": r, "verdicts": verdicts(r)}
    (X.EXP / "T8.json").write_text(json.dumps(out, indent=1, default=E._json), encoding="utf-8")
    return out


if __name__ == "__main__":
    print(json.dumps(main()["verdicts"], indent=1))

