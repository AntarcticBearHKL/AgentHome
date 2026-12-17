# Experiment results (`experiments/exp`)

Updated 2026-12-14. Folders use the code names `T1`–`T14`; the paper uses
`EX1`–`EX13`. The full map, including the paper experiments stored outside this
folder, is [`../experiment-id-map.md`](../experiment-id-map.md).

| Folder | Paper | Experiment | Valid household-days |
|---|---|---|---:|
| T1 | EX1 | Public holiday, 25 households (15 at-home households: `../magnitude_calib/n1`, 60 days) | 100 |
| T4 | EX2 | Stay-at-home order | 39 |
| T5 | EX3 | Holiday prompt robustness (temperature 0.3 / 0.7 / 1.0 and wording) | 158 |
| T7 | EX5 | Price with feedback (`display_only/` holds the arm without the money sentence) | 120 |
| T8 | EX4 | Fictitious event | 72 |
| T9 | EX8 | Ordinary-day control | 39 |
| T10 | EX6 | Price message, 48 households | 576 |
| T11 | EX9 | Purpose disclosure | 24 |
| T12 | EX10 | REFIT control days | 4 |
| T13 | EX11 | One-shot household schedule (descriptive only) | 10 |
| T14 | EX7 | Policy instruments, 24 households | 96 |

EX12 is in `../EX15-holiday-prompt/output/T1` and EX13 in
`../friction_F/EX7-F`.

T2 (clock change, 80 days), T3 (overcast versus bright days, 48) and T6
(overcast days with indoor illuminance, 48) were also run. None gave a clear
effect in the direction of the meter data (H2s, H2a, H3 and H6 in
`REPRODUCE.md`). They are not in the paper, and their runs are not in this folder.

## Where the numbers are

| File | Content |
|---|---|
| `EVENTS.json`, `EVENTS_explore.json` | T1–T5 analyses |
| `T6T7.json`, `T8.json`, `T13.json` | Follow-up analyses |
| `T10/RESULTS.md`, `T14/SUMMARY.md`, `T7/display_only/RESULTS.md` | EX6, EX7 and the EX5 display-only arm |
| `RESULTS.md` | T9, T11, T12 (the T10 values in `RESULTS.json` are superseded) |
| `PAPER_NUMBERS.json` | Wakes, calls and validity |
| `accounting_correction/REPORT.md` | T1, T7, T10, T14 re-scored with UK ownership rates and an always-on load |
| `multiplicity/REPORT.md` | Intervals adjusted for multiple comparisons |
| `cost/REPORT.md` | Cost without the 15 at-home households; the paper's cost table uses `../magnitude_calib/results/cost_with_n1/REPORT.md` |
| `REPRODUCE.md` | Commands and current verdicts |

Superseded runs are not part of this folder.
