import json
from pathlib import Path

import pandas as pd
import pytest

from common import HALFHOURLY, PROCESSED as P


def test_all_outputs_have_meta():
    outputs = [
        p for p in P.rglob("*")
        if p.is_file() and not p.name.endswith(".meta.json")
        and "lcl/halfhourly" not in str(p).replace("\\", "/")
    ]
    assert outputs, "pipeline produced no outputs"
    missing = [str(p) for p in outputs if not p.with_name(p.name + ".meta.json").exists()]
    assert missing == []


def test_atus_counts_and_split():
    personas = pd.read_parquet(P / "atus_personas_2024.parquet")
    assert len(personas) == 7536
    assert set(personas.split) <= {"dev", "test"}
    split = pd.read_csv(P / "splits" / "atus_split.csv")
    assert len(split) == 7536
    assert split.split.value_counts().sum() == 7536
    grid = pd.read_parquet(P / "atus_grid_2024.parquet")
    assert len(grid) == 7536 * 144
    assert set(grid.activity.unique()) <= {f"A{i:02d}" for i in range(1, 17)}
    assert (grid.at_home | ~grid.at_home).all()


def test_atus_mapping():
    m = pd.read_csv(P / "maps" / "atus_map.csv", dtype={"trcodep": str})
    assert len(m) > 100
    assert m.trcodep.str.len().eq(6).all()
    assert set(m.activity_at_home.unique()) <= {f"A{i:02d}" for i in range(1, 17)}


def test_casas():
    homes = pd.read_csv(P / "casas_homes.csv")
    assert len(homes) == 80
    seg = pd.read_parquet(P / "casas_activity_segments.parquet")
    assert len(seg) > 200000
    assert (homes.activity_segments > 0).sum() == 80
    assert "mv001" not in set(homes.home)
    m = pd.read_csv(P / "maps" / "casas_map.csv")
    assert len(m) > 10


def test_refit():
    meta = pd.read_csv(P / "refit_households.csv")
    assert meta.house.nunique() == 20
    assert meta[meta.channel > 0].groupby("house").size().eq(9).all()
    assert meta[meta.channel > 0].appliance_label.notna().all()
    traces = pd.read_parquet(P / "traces" / "refit_traces.parquet")
    assert len(traces) > 5000
    dates = pd.read_csv(P / "refit_dates.csv")
    for house, g in dates.groupby("house"):
        lib = set(g[g.period == "library"].date)
        comp = set(g[g.period == "comparison"].date)
        assert lib and comp
        assert lib.isdisjoint(comp), house


def test_lcl_counts_and_tariffs():
    hh = pd.read_parquet(P / "lcl_households.parquet")
    counts = hh.group.value_counts()
    assert counts.get("Std") == 4443
    assert counts.get("ToU") == 1123
    ev = pd.read_csv(P / "lcl_price_events.csv")
    assert len(ev) == 69
    assert ev.half_hours.sum() == 788
    daily = pd.read_parquet(P / "lcl_daily_2013.parquet")
    assert len(daily) > 1_000_000


@pytest.mark.skipif(not HALFHOURLY.exists(), reason="needs the half-hourly LCL files made from the raw data")
def test_lcl_half_hourly_households():
    assert len([d for d in HALFHOURLY.iterdir() if d.is_dir()]) == 5566


def test_crest_ons_weather():
    act = pd.read_csv(P / "crest_activity_stats.csv")
    assert len(act) >= 6
    assert (P / "crest" / "tpm1_wd.csv").exists()
    ons3 = pd.read_csv(P / "ons_london_household_composition.csv")
    ons17 = pd.read_csv(P / "ons_london_household_size.csv")
    assert len(ons3) > 10 and len(ons17) >= 10
    w = pd.read_parquet(P / "weather_hourly.parquet")
    assert len(w) == 24816
    assert set(w.light.unique()) <= {"dark", "dim", "bright enough", "bright"}


def test_maps():
    for name in ("activities.csv", "cycle_params.csv", "perception_bins.csv",
                 "daylight_bins.csv", "appliance_map.csv", "split_params.csv"):
        assert (P / "maps" / name).exists()
    acts = pd.read_csv(P / "maps" / "activities.csv")
    assert len(acts) == 16


def test_meta_has_sha256():
    p = P / "atus_personas_2024.parquet.meta.json"
    m = json.loads(p.read_text(encoding="utf-8"))
    assert m["rows"] == 7536
    assert m["inputs"]
    assert all(len(v) == 64 for v in m["inputs"].values())


def test_name_pool_and_work_start():
    names = pd.read_csv(P / "maps" / "name_pool.csv")
    assert len(names) == 800
    assert names.groupby(["country", "sex"]).size().eq(200).all()
    assert names.groupby(["country", "sex"]).name.nunique().eq(200).all()
    banned = {"bill", "energy", "power", "research", "electricity"}
    assert not set(names.name.str.lower()) & banned
    work = pd.read_csv(P / "work_start_distribution.csv")
    assert list(work.columns) == ["start_minute", "weight", "probability"]
    assert abs(work.probability.sum() - 1) < 1e-6
    assert "case_id" not in work.columns


def test_perception_bins_cover_d57_food():
    bins = pd.read_csv(P / "maps" / "perception_bins.csv")
    assert {"ingredients", "ready", "meals"} <= set(bins.key)
    assert "food" not in set(bins.key)


def test_full_trace_library_has_no_cap():
    for source, counts_name, traces_name in (
        ("refit", "refit_cycle_counts.csv", "refit_traces.parquet"),
        ("ukdale", "ukdale_cycle_counts.csv", "ukdale_traces.parquet"),
    ):
        counts = pd.read_csv(P / "traces" / counts_name)
        traces = pd.read_parquet(P / "traces" / traces_name)
        assert counts.traces.sum() == len(traces)
        grouped = traces.groupby(["house", "channel"]).size()
        for row in counts.itertuples(index=False):
            assert grouped.get((row.house, row.channel), 0) == row.traces
        assert counts.traces.max() > 120
    manifest = json.loads((P / "traces" / "trace_library.manifest.json").read_text(encoding="utf-8"))
    library = json.loads((P / "traces" / "trace_library.json").read_text(encoding="utf-8"))
    assert manifest["count"] == len(library)
    assert manifest["cap"] is None



def test_atus_map_follows_lexicon_d100():
    """D-100: tier codes follow the ATUS lexicon; known places other than home are out."""
    from mappings import map_atus
    assert map_atus("020102") == "A06"  # laundry
    assert map_atus("020101") == "A07"  # interior cleaning
    assert map_atus("020203") == "A05"  # kitchen and food clean-up
    assert map_atus("020201") == "A04"  # food preparation
    assert map_atus("020401") == "A16"  # exterior maintenance, not laundry
    assert map_atus("120303") == "A09"  # television
    assert map_atus("120312") == "A11"  # reading for personal interest
    assert map_atus("120308") == "A10"  # computer use for leisure
    assert map_atus("120101", at_home=False) == "A15"  # socialising away from home is out
    assert map_atus("110101", at_home=False) == "A15"  # eating at a restaurant is out
    assert map_atus("180101") == "A15"  # travel


def test_atus_grid_sex_differences_are_plausible_d100():
    import pandas as pd
    from common import PROCESSED
    g = pd.read_parquet(PROCESSED / "atus_grid_2024.parquet", columns=["case_id", "activity"])
    p = pd.read_parquet(PROCESSED / "atus_personas_2024.parquet", columns=["case_id", "sex"])
    laundry = g[g.activity == "A06"].groupby("case_id").size().rename("cells").reset_index().merge(p, on="case_id", how="right").fillna(0)
    by_sex = laundry.groupby("sex").cells.mean()
    assert by_sex["female"] > 2 * by_sex["male"]


def test_casas_labels_d100():
    from mappings import map_casas
    assert map_casas("Entertain_Guests") == "A12"
    assert map_casas("Housekeeping") == "A07"
    assert map_casas("Work_At_Table") == "A14"
    assert map_casas("Step_Out") == "A15"
    assert map_casas("Bed_Toilet_Transition") == "A02"
    assert map_casas("Sleep") == "A01"
    assert map_casas("Wash_Dinner_Dishes") == "A05"
