import numpy as np

from eval import events_eval as E


def test_slots_map_clock_hours_to_the_0400_day():
    assert E.slots(4, 5) == slice(0, 2)
    assert E.DAYTIME_T1 == slice(10, 24)
    assert E.EVENING == slice(26, 32)


def test_peak_hour_reads_the_morning_window():
    h = np.zeros(48)
    h[E.slots(7, 7.5)] = 1.0
    assert E.peak_hour(h) == 7.25


def test_boot_mean_direction_p_values():
    r = E.boot_mean([1.0, 2.0, 3.0, 1.5])
    assert r["mean"] > 0 and r["p_gt0"] < 0.05 and r["p_lt0"] > 0.9


def test_holm_is_monotone_and_capped():
    adj = E.holm({"a": 0.01, "b": 0.04, "c": 0.5})
    assert adj["a"] == 0.03 and adj["b"] == 0.08 and adj["c"] == 0.5


def test_sign_test():
    assert E.sign_test_p(5, 5) == 1 / 32
    assert E.sign_test_p(0, 4) == 1.0


def test_block_agreement_counts_signs():
    s = [np.r_[np.ones(24), -np.ones(24)]]
    r = [np.r_[np.ones(24), np.ones(24)]]
    out = E.block_agreement(s, r)
    assert out["share"] == 0.5


def test_ratio_matched_band():
    out = E.ratio([1.0, 1.1, 0.9], [1.0, 1.0, 1.0])
    assert out["matched"] and abs(out["ratio"] - 1.0) < 1e-9


def test_t5_key_reads_integer_temperature():
    assert E.t5_key({"event": "holiday", "temperature": 1}) == "H1.0"
    assert E.t5_key({"event": None, "temperature": 0.3}) == "P0.3"
    assert E.t5_key({"event": "holiday_alt", "temperature": 0.7}) == "alt"
    # temperature_sens: the 0.7 second draw is its own arm, separate from the wording arm
    assert E.t5_key({"event": "holiday", "temperature": 0.7}) == "H0.7"
    assert E.t5_key({"event": None, "temperature": 0.7}) == "P0.7"


def test_atus_2020_uses_its_own_weight():
    import pandas as pd
    r = pd.DataFrame({"TUYEAR": [2019, 2020], "TUFNWGTP": [5.0, -1.0], "TU20FWGT": [0.0, 7.0]})
    assert E.atus_weight(r).tolist() == [5.0, 7.0]
