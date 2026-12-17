from eval import paper_numbers as P


def test_a_wake_with_several_reasons_counts_under_the_first():
    assert P.first_reason("step_rejected+action_finished") == "step_rejected"
    assert P.first_reason("say:p2") == "say"
    assert P.first_reason("plan_finished") == "plan_finished"
