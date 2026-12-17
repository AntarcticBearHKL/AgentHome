# EX7 (T14) peak-shaving policy: 24-household results

These are the current EX7 results. They replace the 8-household run
(archived at `experiments/_archive/T14-n8/`).

- Design: `t7HouseDays(24)` normal days x 4 arms (control, appeal, 3x price,
  reward), seed 20241124; 96 household-days. The original 32 household-days
  are the first 8 households and were reused unchanged; their control windows
  were reproduced exactly when the reward baselines were rebuilt.
- Source: snapshot of commit `b49cd9e9` (`run/snapshot`), launched by
  `run/supp_launch.cjs`. Model deepseek-v4.1-flash, temperature 0.7.
- Validity: 96 / 96 valid and replay-clean, no re-simulation needed.
- Analysis: `eval.policy_eval` -> `POLICY.json/.md`; `eval/policy_contrasts.py`
  -> `CONTRASTS.json/.md`.

Window 17:00-20:00 kWh, paired over 24 households, bootstrap 95% CI:

| Contrast | Mean diff | 95% CI | Households lower |
|---|---:|---|---:|
| 3x price - appeal | -0.840 | [-1.341, -0.470] | 22/24 |
| reward - appeal | -0.747 | [-1.273, -0.338] | 20/24 |
| 3x price - reward | -0.093 | [-0.263, +0.054] | 12/24 |
| appeal - control | -0.661 | [-1.316, -0.117] | 16/24 |
| 3x price - control | -1.501 | [-2.054, -1.016] | 23/24 |
| reward - control | -1.408 | [-1.899, -0.987] | 24/24 |

Dropping any one household keeps the order 3x price < reward < appeal and the
price - appeal interval below zero.
