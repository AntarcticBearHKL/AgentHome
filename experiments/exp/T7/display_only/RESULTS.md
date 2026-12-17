# EX5 (T7) display-only arm

Same 24 households and 48 household-days as the EX5 display arm (M1), with
the meter display on but the line "Money is tight this month, so the household
tries to keep its running costs down." removed from `meter.ts`
(`run` snapshot of commit `788583e4`, made by `snapshot_setup.py --drop-money-line`).
Job ids use the prefix `M2__`; the stored condition is `M1` because the runner
has no separate condition. This folder is kept apart from `T7/jobs` so that
`eval.t6t7_eval` does not mix the two arms.

- Validity: 48 / 48 valid and replay-clean; two first attempts were re-simulated
  (`invalid/`). The system prompt of every run was checked to contain the meter
  line and not the money line.
- Analysis: `analyse.py` (window 17:00-20:00, household bootstrap 2,000 draws)
  writes `results.json`.

| Quantity (kWh, n = 24) | Mean | 95% CI |
|---|---:|---|
| display only: event - normal, window | -1.152 | [-1.613, -0.713] |
| display + money line (M1): event - normal, window | -0.443 | [-0.659, -0.229] |
| display only - M1 | -0.709 | [-1.242, -0.183] |
| display only: 14:00-17:00, event - normal | +0.030 | [-0.437, +0.501] |
| M1: 14:00-17:00, event - normal | +0.569 | [+0.237, +0.942] |
| display only: daily, event - normal | -0.956 | [-2.044, +0.123] |
| M1: daily, event - normal | +0.638 | [-0.123, +1.465] |

Mean window kWh: display only 0.42 (event) / 1.57 (normal); M1 0.37 / 0.81;
no display, event day 2.18.
