# EX6 (T10) text-described tariff events: 48-household results

These are the current EX6 results. They replace the 6-household clock-corrected
rerun used in the paper up to commit 03f4771.

- Design: `t10HouseDays(48, 2)`, seed 20241124; the first 6 households are
  identical to the earlier rerun (asserted in `run/prepare.cjs`). 576 household-days.
- Source: snapshot of commit `6e57103e` with the clock patch (`run/snapshot`).
- Model: deepseek-v4.1-flash, temperature 0.7.
- Validity: 576 / 576 valid and replay-clean. Seven first attempts failed the
  validity checks and were re-simulated under the pre-written rule
  (`run/PLAN.md`); the failed attempts are kept in `run/invalid/`.
- Analysis: `run/analyse.py` (same estimator as the earlier rerun) writes
  `run/results.json`. Run from `GridHome/analysis` with the venv python.

Event-window kWh, event day minus matched ordinary day, mean over households,
bootstrap 95% CI (2,000 draws; 5,000 before 2026-12-05, kept in `run/results.5000draws.json`). Primary: windows fully inside the 04:00-04:00 day.

| Quantity | n | Mean kWh | 95% CI |
|---|---:|---:|---|
| standard (`HIGH price`) | 47 | -0.326 | [-1.110, +0.318] |
| placebo (pool notice) | 47 | +0.222 | [-0.306, +0.826] |
| stronger (`VERY HIGH, about 5x`) | 47 | -0.828 | [-1.294, -0.343] |
| standard - placebo | 47 | -0.548 | [-1.490, +0.279] |
| stronger - placebo | 47 | -1.050 | [-1.920, -0.284] |
| stronger - standard | 47 | -0.502 | [-1.249, +0.287] |
| LCL ToU households | 79 | -0.107 | [-0.223, -0.013] |

Sensitivity (observed part of all windows, n = 48): standard -0.262, placebo
+0.044, stronger -0.763 [-1.208, -0.339], stronger - placebo -0.807 [-1.442, -0.191].

## Archived

- `experiments/_archive/T10-clock-rerun-n6/`: the 6-household rerun (paper numbers before this update).
- `experiments/_archive/T10-clock-bug/`: the original T10 run with the clock bug, including `CLOCK_RERUN.md`.
