from eval import explore_events as XE


def test_compare_counts_only_real_changes_above_threshold():
    real = {c: 0.0 for c in XE.CATS}
    real.update({"out": -100.0, "watch_tv": 30.0, "cook": 2.0})
    sim = {c: [0.0] for c in XE.CATS}
    sim.update({"out": [-50.0, -70.0], "watch_tv": [-10.0, -5.0], "cook": [9.0]})
    r = XE.compare(sim, real)
    assert set(r["tested"]) == {"out", "watch_tv"}
    assert r["agree"] == ["out"]
    assert (r["k"], r["n"]) == (1, 2)


def test_employment_benchmark_uses_the_x4_window(monkeypatch, tmp_path):
    import pandas as pd
    wide = pd.DataFrame({"TRHOLIDAY": [0, 0, 1, 0], "TUYEAR": [2020, 2020, 2020, 2019]},
                        index=pd.Index([1, 2, 3, 4], name="TUCASEID"))
    (tmp_path / "atusresp_0324.dat").write_text("TUCASEID,TUDIARYDATE\n1,20200315\n2,20200510\n3,20200601\n4,20191231\n")
    monkeypatch.setattr(XE, "EXTRACT", tmp_path)
    kept = XE.pandemic_window(wide)
    assert list(kept.index) == [2, 4]
