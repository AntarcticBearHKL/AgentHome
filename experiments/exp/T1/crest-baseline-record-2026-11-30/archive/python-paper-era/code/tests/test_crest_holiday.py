from __future__ import annotations

import numpy as np

from eval import crest_full
from eval.crest_holiday import DAYTIME, _actual_weekend, _minute_load, _next_date, half_profile


def test_t1_daytime_window_is_09_to_16():
    # The kernel day starts at 04:00, so 09:00 is half-hour slot 10 and
    # 16:00 is slot 24.  This guards the CREST baseline against using the
    # wrong window (13:00-20:00), which changes the sign of the comparison.
    assert DAYTIME == slice(10, 24)


def test_crest_half_profile_is_deterministic_and_48_slots():
    a = half_profile("2013-03-29", True, 1, 20241124)
    b = half_profile("2013-03-29", True, 1, 20241124)
    assert a.shape == (48,)
    assert np.allclose(a, b)
    assert a.sum() > 0


def test_crest_profile_uses_the_0400_to_0400_day():
    date = "2013-03-29"
    day_index = int(np.datetime64(date, "D").astype("datetime64[D]").view("int64")) % 365
    today = _minute_load(crest_full.simulate_day(1, 20241124, day_index, True))
    tomorrow = _minute_load(crest_full.simulate_day(1, 20241124, (day_index + 1) % 365, _actual_weekend(_next_date(date))))
    expected = np.r_[today[240:], tomorrow[:240]].reshape(48, 30).mean(axis=1) * 0.5 / 1000.0
    assert np.allclose(half_profile(date, True, 1, 20241124), expected)
