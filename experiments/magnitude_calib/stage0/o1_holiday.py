"""O1：LCL 标准电价家庭按工作日白天外出指数分层，重算假日效应。见 PLAN.md。"""
from __future__ import annotations

import numpy as np
import pandas as pd

from common0 import (E, HOLIDAYS, SEED, W_DAY, boot_cluster, boot_mean, dump, house_matrix, load_accounting)
from common import PROCESSED


def sample_ids() -> list[str]:
    """与 events_eval.lcl_days 完全相同的 600 户抽样。"""
    sp = pd.read_csv(PROCESSED / "splits" / "lcl_split.csv")
    hh = pd.read_parquet(PROCESSED / "lcl_households.parquet")
    ids = sorted(set(sp[sp.split == "test"].id) & set(hh[hh.group == "Std"].lclid))
    return list(np.random.default_rng(SEED).permutation(ids))[:600]


def main():
    excl = {pd.Timestamp(x) for h in HOLIDAYS for x in (h, E.shift(h, -7), E.shift(h, 7))}
    houses = []
    for lclid in sample_ids():
        got = house_matrix(lclid)
        if got is None:
            continue
        days, m = got
        di = {d.strftime("%Y-%m-%d"): i for i, d in enumerate(days)}
        ordin = [i for i, d in enumerate(days)
                 if pd.Timestamp("2013-03-01") <= d <= pd.Timestamp("2013-09-30") and d not in excl and np.isfinite(m[i]).all()]
        if len(ordin) < 30:
            continue
        mo = m[ordin]
        base = float(np.percentile(mo, 10)) * 2            # kW
        wk = np.array([days[i].weekday() < 5 for i in ordin])
        day_kwh = mo[:, W_DAY].sum(axis=1) - base * 7
        WD, WE = float(day_kwh[wk].mean()), float(day_kwh[~wk].mean())
        effs = []
        for h in HOLIDAYS:
            need = [h, E.shift(h, -7), E.shift(h, 7)]
            if all(x in di and np.isfinite(m[di[x]]).all() for x in need):
                H, C1, C2 = (m[di[x]] for x in need)
                effs.append(float(H[W_DAY].sum() - ((C1 + C2) / 2)[W_DAY].sum()))
        if effs:
            houses.append({"house": lclid, "base_kw": base, "WD": WD, "WE": WE,
                           "A": WD / WE if WE >= 0.1 else None, "effs": effs,
                           "ctrl_day_kwh": float(np.mean([((m[di[E.shift(h, -7)]] + m[di[E.shift(h, 7)]]) / 2)[W_DAY].sum()
                                                          for h in HOLIDAYS if E.shift(h, -7) in di and E.shift(h, 7) in di
                                                          and np.isfinite(m[di[E.shift(h, -7)]]).all() and np.isfinite(m[di[E.shift(h, 7)]]).all()]))})
    rows_all = [(x["house"], e) for x in houses for e in x["effs"]]
    res = {"n_houses": len(houses), "all": boot_cluster(rows_all)}

    def strata(key, q):
        hs = [x for x in houses if x[key] is not None]
        cuts = np.quantile([x[key] for x in hs], np.linspace(0, 1, q + 1))
        out = {}
        for k in range(q):
            lo, hi = cuts[k], cuts[k + 1]
            g = [x for x in hs if (lo <= x[key] <= hi if k == q - 1 else lo <= x[key] < hi)]
            out[f"Q{k + 1}"] = {"range": [float(lo), float(hi)],
                                "effect": boot_cluster([(x["house"], e) for x in g for e in x["effs"]]),
                                "ctrl_day_kwh": float(np.mean([x["ctrl_day_kwh"] for x in g])),
                                "WD": float(np.mean([x["WD"] for x in g])), "WE": float(np.mean([x["WE"] for x in g]))}
        return out

    res["by_A_quartile"] = strata("A", 4)
    res["by_A_tertile"] = strata("A", 3)
    res["by_WD_quartile"] = strata("WD", 4)
    res["n_A_undefined"] = sum(x["A"] is None for x in houses)

    # 模拟侧（原始与拥有率校正），与论文同一估计量
    acct = load_accounting()
    e1 = acct.ex1()
    sim = e1.summary()
    res["sim"] = {"raw": sim["raw"], "corrected_O3": sim["corrected"], "corrected_ci95": sim["corrected_ci95"], "n": sim["n"]}
    real_all = res["all"]["mean"]
    res["ratios"] = {"all": {"raw": sim["raw"] / real_all, "O3": sim["corrected"] / real_all}}
    for k, v in res["by_A_quartile"].items():
        r = v["effect"]["mean"]
        res["ratios"][f"A_{k}"] = {"real": r, "raw": sim["raw"] / r, "O3": sim["corrected"] / r}
    dump("o1_holiday.json", res)
    print({k: (v["effect"]["mean"], v["ctrl_day_kwh"], v["effect"]["n_houses"]) for k, v in res["by_A_quartile"].items()})
    print("all", res["all"], "sim", res["sim"])
    print(res["ratios"])


if __name__ == "__main__":
    main()
