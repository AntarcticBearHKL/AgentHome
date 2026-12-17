# T9, T11 and T12 results (EX8, EX9 and EX10 in the paper)

Written by `eval.exp_eval` on 2026-11-29. Two sections were removed on 2026-12-14
because newer runs replaced them: the cost table (now
`../magnitude_calib/results/cost_with_n1/REPORT.md`) and the 24-household T10 price
response (now `T10/RESULTS.md`, 48 households). Running `eval.exp_eval` again writes
this file from scratch.

FR = distance(sim, real) / median distance between two equal-size real samples (D-88).
✓ FR ≤ 1.2 simulable · ~ 1.2–1.5 partly · ✗ > 1.5 not simulable.

## T9 path A (ATUS test respondents, same households and diary days)

| Metric | Ours |
|---|---:|
| participation | 1.98 ✗ [1.96, 2.43] |
| durations | 2.52 ✗ [2.25, 2.85] |
| wake | 2.10 ✗ [1.72, 2.65] |
| sleep | 1.93 ✗ [1.62, 2.85] |
| sequence | 2.76 ✗ [2.66, 3.29] |
| home | 2.06 ✗ [1.47, 2.68] |
| spouse | 1.71 ✗ [1.64, 1.99] |
| child | 0.37 ✓ [0.36, 0.90] |
| **score (share FR ≤ 1.2)** | 0.12 |
| C2ST AUC | 0.95 |
| n | 39 |

Ours: mean first wake 6.81 h vs real 7.27 h; minutes at home 1332 vs 1160.

Group differences (Ours vs the ATUS test pool):

| Group | Metric | Sim Δ | Real Δ | Rel. error |
|---|---|---:|---:|---:|
| employed | wake | -64 | -27 | 1.37 |
| employed | home_minutes | -152 | -183 | 0.17 |
| kids | wake | -13 | -11 | 0.19 |
| kids | home_minutes | -18 | -76 | 0.77 |
| weekend | wake | 46 | 44 | 0.05 |
| weekend | home_minutes | 104 | 75 | 0.40 |

## T12 path B, appliance layer (REFIT test houses, same days)

| Metric | Ours | B0 |
|---|---:|---:|
| start_time | 1.05 ✓ [1.02, 1.28] | 0.91 ✓ [0.54, 1.10] |
| start_count | 1.01 ✓ [0.87, 1.25] | 0.45 ✓ [0.41, 0.70] |
| interval | ∞ ✗ | ∞ ✗ |
| kwh | 0.90 ✓ [0.22, 2.14] | 0.74 ✓ [0.54, 0.94] |
| shape | 1.38 ~ [1.38, 2.70] | 1.43 ~ [1.43, 2.63] |
| peak | 1.00 ✓ [0.29, 2.71] | 1.17 ✓ [0.67, 1.88] |
| cv | ∞ ✗ | ∞ ✗ |
| **score (share FR ≤ 1.2)** | 0.57 | 0.57 |
| C2ST AUC | – | – |
| n | 4 | 4 |

Ours: mean day 11.70 kWh vs real 9.03 kWh.

B0: mean day 5.59 kWh vs real 9.03 kWh.

## T11 energy blindness, paired Ours vs A6 (n = 24)

| Measure | Ours | A6 | Δ | p | p (Holm) |
|---|---:|---:|---:|---:|---:|
| kwh | 13.32 | 10.10 | -3.22 | 0.002 | 0.011 |
| housework | 156.87 | 156.95 | 0.08 | 0.944 | 0.944 |
| tv | 143.14 | 128.47 | -14.68 | 0.230 | 0.691 |
| out | 76.53 | 51.41 | -25.11 | 0.173 | 0.691 |
| lights_empty | 246.88 | 56.50 | -190.38 | 0.013 | 0.066 |
| standby_empty | 949.92 | 899.96 | -49.96 | 0.204 | 0.691 |
| energy_words_per_call | 0.00 | 0.06 | 0.06 | 0.000 | – |

## J4 LLM behaviour biases (T9 Ours vs the ATUS test pool)

| Bias | Sim | Real |
|---|---:|---:|
| over_regular_wake_sd | 60.91 | 111.95 |
| standardised_wake_entropy | 2.25 | 3.67 |
| stereotype_cook_f_over_m | 1.20 | 1.72 |
| stereotype_laundry_f_over_m | 2.43 | 3.49 |

## J1 2×2 diagnosis (θ = 0.7)

| Condition | A score | B score | Cell |
|---|---:|---:|---|
| Ours | 0.12 | 0.57 | not_usable |
| B0 | – | 0.57 | – |

![2x2](fig_2x2.png)

![map A](fig_map_A.png)

![map B](fig_map_B.png)
