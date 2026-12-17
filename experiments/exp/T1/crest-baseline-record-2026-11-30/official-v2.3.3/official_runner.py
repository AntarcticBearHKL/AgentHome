from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
import shutil
import time

import numpy as np
from win32com.client import DispatchEx

SOURCE_SHA = "1d5895d99ad280c5810c8eeb68a6b6856d5051abd0baedd99a7f526baae20525"
ON = 1
OFF = -4146


def load_groups(exp_root: Path):
    base = exp_root / "T1"
    jobs = json.loads((base/"jobs.list.json").read_text(encoding="utf-8"))
    sizes = {}
    for path in (base/"jobs").glob("*/summary.json"):
        row = json.loads(path.read_text(encoding="utf-8"))
        if row.get("valid"):
            n = len(row["people"])
            assert row["houseId"] not in sizes or sizes[row["houseId"]] == n
            sizes[row["houseId"]] = n
    groups = {}
    for j in jobs:
        if j.get("event") != "holiday":
            continue
        n = sizes[j["houseId"]]
        groups.setdefault((j["date"],n), []).append(j["houseId"])
    assert sum(len(v) for v in groups.values()) == 25
    assert len({d for d,n in groups}) == 5
    return groups


def run_group(task):
    source, out, holiday, n, houses, reps = task
    out = Path(out)
    key = f"{holiday}-{n}p"
    target = out / f"{key}.npz"
    if target.is_file():
        with np.load(target) as data:
            assert data["profiles"].shape == (4,len(houses),reps,48,2)
            assert list(data["houses"]) == houses
        return key,"reused"
    copy = out / f"input-{key}.xlsm"
    if not copy.is_file():
        shutil.copy2(source,copy)
    app = DispatchEx("Excel.Application")
    app.Visible = False
    app.DisplayAlerts = False
    app.ScreenUpdating = False
    wb = None
    started = time.perf_counter()
    try:
        wb = app.Workbooks.Open(str(copy), UpdateLinks=0)
        main = wb.Worksheets("Main Sheet")
        dwellings = wb.Worksheets("Dwellings")
        daily = wb.Worksheets("Results - daily totals")
        detail = wb.Worksheets("Results - disaggregated")
        climate = wb.Worksheets("Irradiance")
        count = len(houses)*reps
        values = {"F8":51.5072,"H8":-0.1276,"M8":0,"F9":"England","F10":"UK",
                  "H10":2013,"K10":"Urban","F12":count}
        for c,v in values.items():
            main.Range(c).Value2 = v
        for name in ("objAssignDwellingParameters","objDynamicOutput","objDailyTotals","objOverwriteData","objDaylightSaving"):
            main.CheckBoxes(name).Value = ON
        main.CheckBoxes("objPVOption").Value = OFF
        wb.Worksheets("ActivityStats").Range("C13:C17").Value2 = tuple(
            (1 if i==n else 0,) for i in range(1,6)
        )
        date_h = date.fromisoformat(holiday)
        arms = (
            ("weekend",date_h,"we"), ("weekday_same",date_h,"wd"),
            ("weekday_before",date_h-timedelta(days=7),"wd"),
            ("weekday_after",date_h+timedelta(days=7),"wd"),
        )
        saved_dwelling = None
        all_profiles, all_active, all_irradiance, all_configs = [],[],[],[]
        macro = "'"+wb.Name+"'!RunSimulationButton_Click"
        for arm, d, dt in arms:
            main.Range("F6").Value2 = d.day
            main.Range("H6").Value2 = d.month
            main.Range("F7").Value2 = dt
            start = time.perf_counter()
            app.ScreenUpdating = False
            app.Run(macro)
            if main.Range("J18").Value2 != "Stopped":
                raise RuntimeError(f"{key}/{arm}: official macro did not finish")
            hh = dwellings.Range(f"A5:B{4+count}").Value2
            np.testing.assert_array_equal(np.asarray(hh,float)[:,0],np.arange(1,count+1))
            np.testing.assert_array_equal(np.asarray(hh,float)[:,1],np.full(count,n))
            dwelling_config=np.asarray(dwellings.Range(f"A5:G{4+count}").Value2,float)
            if saved_dwelling is None:
                saved_dwelling=dwelling_config
                main.CheckBoxes("objAssignDwellingParameters").Value=OFF
            else:
                np.testing.assert_array_equal(dwelling_config,saved_dwelling)
            all_configs.append(np.asarray(dwellings.Range(f"I5:AM{4+count}").Value2,float))
            total_rows = np.asarray(daily.Range(f"A5:H{4+count}").Value2,float)
            np.testing.assert_array_equal(total_rows[:,0],np.arange(1,count+1))
            sample=np.asarray(detail.Range(f"A7:G{6+count*1440}").Value2,float).reshape(count,1440,7)
            np.testing.assert_array_equal(sample[:,0,0],np.arange(1,count+1))
            np.testing.assert_array_equal(sample[:,-1,0],np.arange(1,count+1))
            np.testing.assert_allclose(sample[0,:,2]*1440,np.arange(1440),atol=1e-9,rtol=0)
            np.testing.assert_allclose(sample[:,:,[5,6]].sum(axis=1)/60000,total_rows[:,4:6],atol=1e-8,rtol=0)
            np.testing.assert_allclose(total_rows[:,4:6].sum(axis=1),total_rows[:,7],atol=1e-8,rtol=0)
            active = np.minimum(sample[:,:,3], sample[:,:,4])
            np.testing.assert_allclose(active.mean(axis=1),total_rows[:,2],atol=1e-12,rtol=0)
            assert np.all(sample[:,:,3:5] <= n)
            all_profiles.append(sample[:,:,5:7].reshape(len(houses),reps,48,30,2).sum(axis=3)/60000)
            all_active.append(active[:,540:960].mean(axis=1).reshape(len(houses),reps))
            all_irradiance.append(np.array(climate.Range("G4:G1443").Value2,float).ravel())
            print(f"{key} {arm} {count} official dwellings in {time.perf_counter()-start:.1f}s",flush=True)
        partial=out/f"{key}.partial.npz"
        np.savez_compressed(partial, houses=houses, profiles=np.stack(all_profiles), active=np.stack(all_active),
                            irradiance=np.stack(all_irradiance), appliance_stock=np.stack(all_configs), dwelling_config=saved_dwelling,
                            arms=[a for a,_,_ in arms], dates=[str(d) for _,d,_ in arms], n=n)
        partial.replace(target)
        return key,f"completed in {time.perf_counter()-started:.1f}s"
    finally:
        if wb is not None:
            wb.Close(False)
        app.Quit()


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--source",type=Path,required=True)
    p.add_argument("--exp",type=Path,required=True)
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--reps",type=int,required=True)
    p.add_argument("--workers",type=int,default=5)
    args=p.parse_args()
    assert hashlib.sha256(args.source.read_bytes()).hexdigest()==SOURCE_SHA
    args.out.mkdir(parents=True,exist_ok=True)
    groups=load_groups(args.exp)
    tasks=[(args.source.resolve(),args.out.resolve(),day,n,sorted(homes),args.reps)
           for (day,n),homes in sorted(groups.items(),key=lambda pair:-len(pair[1]))]
    print(f"{len(tasks)} groups, {sum(len(t[4]) for t in tasks)} households, {args.reps} repetitions/arm, {args.workers} Excel workers.",flush=True)
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futures={pool.submit(run_group,t):t for t in tasks}
        failures=[]
        for f in as_completed(futures):
            try:
                print(*f.result(),flush=True)
            except Exception as ex:
                failures.append(futures[f][2:4])
                print(f"ERROR {futures[f][2:4]}: {type(ex).__name__} {ex}",flush=True)
    if failures:
        raise RuntimeError(f"Failed groups: {failures}")

