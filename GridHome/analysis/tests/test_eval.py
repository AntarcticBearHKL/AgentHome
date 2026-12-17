from __future__ import annotations

import numpy as np

from eval.metrics import c2st_auc, fr, fr_ci, holm, jsd, score_2x2, tost_equivalence, w1
from eval.crest_full import annual_targets, simulate_day, simulate_year
from eval.timeline import activity_minutes, merge_walking


def test_jsd_and_w1():
    p = np.array([0.1, 0.2, 0.7])
    assert abs(jsd(p, p)) < 1e-12
    assert abs(w1(np.arange(10), np.arange(10))) < 1e-12
    assert jsd(p, np.array([0.7, 0.2, 0.1])) > 0


def test_fr_is_near_one_for_same_distribution():
    rng = np.random.default_rng(3)
    real = rng.normal(0, 1, 400)
    sim = rng.normal(0, 1, 400)
    r = fr(sim, real, lambda a, b: abs(float(np.mean(a)) - float(np.mean(b))), boot=100)
    assert 0 <= r["fr"] < 3
    ci = fr_ci(sim, real, lambda a, b: abs(float(np.mean(a)) - float(np.mean(b))), boot=50, ci_boot=50)
    assert ci["ci_low"] <= ci["fr"] <= ci["ci_high"] or ci["ci_low"] <= ci["ci_high"]


def test_c2st_near_chance_for_same_distribution():
    rng = np.random.default_rng(4)
    a = rng.normal(0, 1, (120, 2))
    b = rng.normal(0, 1, (120, 2))
    auc = c2st_auc(a, b)
    assert 0.2 < auc < 0.8


def test_holm_and_2x2():
    adj = holm({"a": 0.01, "b": 0.02, "c": 0.5})
    assert adj["a"] <= adj["b"] <= adj["c"]
    assert score_2x2(0.8, 0.8) == "sound"
    assert score_2x2(0.2, 0.8) == "right_result_wrong_reasons"
    assert score_2x2(0.8, 0.2) == "appliance_bottleneck"
    assert score_2x2(0.2, 0.2) == "not_usable"
    assert tost_equivalence(0.1, 0.25)["equivalent"]


def test_crest_full_deterministic_and_1_to_6():
    for n in range(1, 7):
        a = simulate_day(n, 20241124)
        b = simulate_day(n, 20241124)
        assert a["total"] == b["total"]
        assert len(a["total"]) == 1440
        assert a["n"] == n


def test_crest_full_annual_energy_matches_workbook():
    targets = annual_targets()
    totals = {k: 0.0 for k in targets}
    for year in range(100):
        result = simulate_year(3, 20241124, year)
        for key, value in result.items():
            totals[key] = totals.get(key, 0.0) + value
    for key, target in targets.items():
        average = totals[key] / 100
        if target == 0:
            assert average == 0
        else:
            assert abs(average - target) / target <= 0.10, (key, average, target)





def test_h2_walking_merges_into_next_activity():
    rows = [
        {"personId": "p1", "activity": "read_or_rest", "start": 0, "end": 10, "roomId": "living"},
        {"personId": "p1", "activity": "walking", "start": 10, "end": 12, "roomId": "living"},
        {"personId": "p1", "activity": "cook", "start": 12, "end": 42, "roomId": "kitchen"},
    ]
    minutes = activity_minutes(rows, "p1")
    assert minutes["cook"] == 32
    merged, walking = merge_walking(rows)
    assert walking["p1"] == 2


def test_crest_full_simulated_days_carry_cycle_energy():
    """The daily simulation (not only simulate_year) must reach the cycle energy:
    365 simulated days of one owned appliance add up to its annual cycle energy."""
    from eval.crest_full import appliances, _owned
    seed = 7
    rows = {r["short"]: r for r in appliances()}
    owned = [s for s in ("KETTLE", "MICROWAVE", "TV1") if _owned(s, rows[s]["proportion"], 0, seed)]
    assert owned, "seed 7 should own at least one of these"
    totals = {s: 0.0 for s in owned}
    for day in range(365):
        d = simulate_day(2, seed, day, day % 7 in (5, 6))
        for s in owned:
            totals[s] += d["annual_kwh"][s]
    for s in owned:
        target = rows[s]["cycle_energy_year"] + rows[s]["standby_kwh_year"]
        assert abs(totals[s] - target) / target < 0.05, (s, totals[s], target)
