from __future__ import annotations

import numpy as np

from eval import crest_holiday as crest


def test_crest_profile_preserves_local_clock_and_energy(monkeypatch):
    watts = np.zeros(1440)
    # Distinct markers at midnight, 04:00, the two daytime boundaries and 23:59.
    for minute, power in ((0, 3000), (240, 600), (540, 1200), (959, 1800),
                          (960, 2400), (1439, 3000)):
        watts[minute] = power
    monkeypatch.setattr(crest.crest_full, "simulate_day", lambda *_: {
        "total": [{"minute": m, "w": w} for m, w in enumerate(watts)],
    })
    curve = crest.half_profile("2013-03-29", True, 1, 20241124)
    assert curve.shape == (40,)
    np.testing.assert_allclose(curve[[0, 10, 23, 24, 39]], [0.01, 0.02, 0.03, 0.04, 0.05])
    assert np.isclose(curve[crest.DAYTIME].sum(), 0.05)
    assert np.isclose(curve.sum(), 0.15)


def test_crest_half_profile_is_deterministic():
    a = crest.half_profile("2013-03-29", True, 1, 20241124)
    b = crest.half_profile("2013-03-29", True, 1, 20241124)
    np.testing.assert_array_equal(a, b)
    assert a.sum() > 0


def test_modes_share_repetitions_and_decompose_the_holiday_contrast(monkeypatch):
    def constant_profile(date, weekend, n, seed):
        return np.full(crest.PROFILE_SLOTS, int(date[-2:]) + 3 * weekend, dtype=float)

    monkeypatch.setattr(crest, "half_profile", constant_profile)
    home = {"house": "t1-1", "holiday": "2013-05-10", "controls": ["2013-05-03", "2013-05-17"], "n": 1}
    profiles, _, effects = crest.analyse_home((0, home, 3))
    np.testing.assert_array_equal(profiles["full"], profiles["same_date"] + profiles["nomap"])
    assert effects["full"]["daytime"] == 42
    assert effects["full"]["daytime_mc_ci"] == [42, 42]
