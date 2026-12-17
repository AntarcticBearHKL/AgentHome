from eval import t8_eval as V


def test_roles_follow_the_job_suffix():
    assert V.TAGS == {"plan": "O", "planash": "A", "planhome": "S"}


def test_verdicts_use_the_predicted_directions_and_holm_over_three():
    r = {"H8a_work_trips_A_minus_S": {"p_gt0": 0.001}, "H8b_work_at_home_A_minus_S": {"p_lt0": 0.01},
         "H8c_other_outings_A_minus_O": {"p_lt0": 0.04}}
    v = V.verdicts(r)
    assert all(x["holds"] for x in v.values())
    assert v["H8a"]["p_holm"] == 0.003
    assert not V.verdicts({**r, "H8c_other_outings_A_minus_O": {"p_lt0": 0.5}})["H8c"]["holds"]
