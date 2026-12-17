"""O2：灶台、烤箱的单次使用能耗，模拟 vs UK-DALE 5 号户。见 PLAN.md。"""
from __future__ import annotations

import io
import json
import zipfile

import numpy as np
import pandas as pd

from common0 import CACHE, EXP, dump
from common import RAW

ZIP = RAW / "ukdale" / "ukdale.zip"
CH = {"hob": "house_5/channel_21.dat", "oven": "house_5/channel_20.dat"}
ON, GAP = 50.0, 10   # W；结束前允许的连续关断分钟数


def segments(w: np.ndarray) -> list[tuple[int, int]]:
    """按分钟功率切分使用段：> ON 开始，连续 GAP 分钟 ≤ ON 结束。"""
    on = np.flatnonzero(w > ON)
    if not len(on):
        return []
    segs, s, last = [], on[0], on[0]
    for i in on[1:]:
        if i - last > GAP:
            segs.append((s, last + 1)); s = i
        last = i
    segs.append((s, last + 1))
    return segs


def seg_stats(w: np.ndarray) -> list[dict]:
    out = []
    for a, b in segments(w):
        x = w[a:b]
        out.append({"min": int(b - a), "kwh": float(x.sum() / 60000), "mean_w": float(x.mean()),
                    "on_median_w": float(np.median(x[x > ON]))})
    return out


def ukdale(dev: str) -> dict:
    f = CACHE / f"ukdale5_{dev}_min.npz"
    if f.exists():
        z = np.load(f); t, w = z["t"], z["w"]
    else:
        with zipfile.ZipFile(ZIP) as z:
            d = pd.read_csv(io.BytesIO(z.read(CH[dev])), sep=" ", header=None, names=["t", "w"])
        d["m"] = d.t // 60
        g = d.groupby("m").w.mean()
        full = np.arange(g.index.min(), g.index.max() + 1)
        s = g.reindex(full)
        # 缺口 ≤ 5 分钟线性补齐，更长的缺口记为 0（不计入使用段）
        s = s.interpolate(limit=5).fillna(0)
        t, w = full, s.to_numpy(float)
        CACHE.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(f, t=t, w=w)
    segs = seg_stats(w)
    day = (t * 60 + 0) // 86400
    daily = pd.Series(w / 60000).groupby(day).sum()
    used = daily[daily > 0.05]
    return {"segments": segs, "daily_use_kwh": used.to_numpy().tolist(), "n_days_span": int(daily.size),
            "use_day_share": float((daily > 0.05).mean())}


def sim(dev: str) -> dict:
    segs, daily = [], []
    jobs = sorted((EXP / "T1" / "jobs").iterdir()) + sorted((EXP / "T14" / "jobs").glob("P1C__*"))
    for j in jobs:
        p = j / "power.jsonl"
        if not p.exists():
            continue
        w = np.zeros(1440)
        with p.open(encoding="utf-8") as fh:
            for line in fh:
                if f'"deviceId":"{dev}"' not in line:
                    continue
                r = json.loads(line)
                w[int(r["minute"])] += float(r["w"])
        segs += seg_stats(w)
        daily.append(float(w.sum() / 60000))
    return {"segments": segs, "daily_kwh": daily, "n_days": len(daily)}


def summ(segs, key):
    v = np.array([s[key] for s in segs]) if segs else np.array([np.nan])
    return {"n": int(len(segs)), "p25": float(np.nanpercentile(v, 25)), "median": float(np.nanmedian(v)),
            "p75": float(np.nanpercentile(v, 75)), "mean": float(np.nanmean(v))}


def main():
    res = {}
    for dev in ("hob", "oven"):
        s, u = sim(dev), ukdale(dev)
        r = {"sim": {k: summ(s["segments"], k) for k in ("min", "kwh", "mean_w")},
             "real": {k: summ(u["segments"], k) for k in ("min", "kwh", "mean_w", "on_median_w")}}
        r["sim"]["daily_kwh_mean_all_days"] = float(np.mean(s["daily_kwh"]))
        r["sim"]["use_day_share"] = float(np.mean(np.array(s["daily_kwh"]) > 0.05))
        r["real"]["daily_kwh_use_days_median"] = float(np.median(u["daily_use_kwh"]))
        r["real"]["daily_kwh_use_days_mean"] = float(np.mean(u["daily_use_kwh"]))
        r["real"]["use_day_share"] = u["use_day_share"]
        duty = r["real"]["mean_w"]["median"] / r["real"]["on_median_w"]["median"]
        ratio = r["sim"]["kwh"]["median"] / r["real"]["kwh"]["median"]
        r["duty_factor_d"] = float(duty)
        r["sim_over_real_seg_kwh"] = float(ratio)
        # 预先写定：高出 25% 以上才校正
        r["scale_center"] = float(1 / ratio) if ratio > 1.25 else 1.0
        r["scale_sens_duty"] = float(duty)
        res[dev] = r
    dump("o2_cooking.json", res)
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
