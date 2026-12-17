"""D-59: distribution of the first work episode start on weekdays.

Only development-split ATUS respondents in full-time or part-time employment
are used.  The distribution is aggregated; a simulated person never reads its
own diary day.
"""
from __future__ import annotations

import pandas as pd

from common import EXTRACT, PROCESSED, RAW, save_csv, time_to_minutes_hhmmss

RESP = EXTRACT / "atusresp_0324.dat"
ACT = EXTRACT / "atusact_0324.dat"
PERSONAS = PROCESSED / "atus_personas_2024.parquet"


def build():
    personas = pd.read_parquet(PERSONAS)
    dev = personas[(personas.split == "dev")
                   & (personas.employment.isin(["full_time", "part_time"]))]
    ids = set(dev.case_id.astype(str))
    resp = pd.read_csv(RESP, usecols=["TUCASEID", "TUDIARYDAY", "TUFNWGTP"], low_memory=False)
    resp["case_id"] = resp.TUCASEID.astype(str)
    resp = resp[(resp.case_id.isin(ids)) & (resp.TUDIARYDAY.between(2, 6))]

    parts = []
    for chunk in pd.read_csv(ACT, usecols=["TUCASEID", "TRCODEP", "TUSTARTTIM", "TUACTDUR24"], chunksize=1_000_000, low_memory=False):
        chunk["case_id"] = chunk.TUCASEID.astype(str)
        sub = chunk[chunk.case_id.isin(ids)]
        if len(sub):
            parts.append(sub)
    act = pd.concat(parts, ignore_index=True)
    act["code"] = act.TRCODEP.astype("int64").astype(str).str.zfill(6)
    act = act[act.code.str.startswith("05") & (act.TUACTDUR24.fillna(0) > 0)]
    act["start"] = act.TUSTARTTIM.map(time_to_minutes_hhmmss)
    first = act.sort_values(["case_id", "start"]).groupby("case_id", as_index=False).first()

    weights = resp.set_index("case_id").TUFNWGTP
    rows = []
    for case_id, start in zip(first.case_id, first.start):
        if case_id in weights.index:
            rows.append({"case_id": case_id, "start_minute": int(start), "weight": float(weights.loc[case_id])})
    df = pd.DataFrame(rows)
    agg = (df.groupby("start_minute", as_index=False).weight.sum()
           .rename(columns={"weight": "weight"}))
    total = agg.weight.sum()
    agg["probability"] = agg.weight / total
    save_csv(agg, "work_start_distribution.csv", [RESP, ACT, PERSONAS], {
        "source": "ATUS 2024 dev split, employed respondents, weekdays",
        "measure": "first episode with TRCODEP 05xxxx",
    })
    print("work starts", len(agg), "people", len(df))
    return agg


if __name__ == "__main__":
    build()
