# Reproducing the results

Updated 2026-12-14 from the current JSON files in this folder. `reproduce.ts`
overwrites this file with its own summary when it runs.

## Commands

Run from `GridHome/`.

```bash
npx tsx src/runs/reproduce.ts --dry-run    # print the steps only
npx tsx src/runs/reproduce.ts --skip-run   # analyses and figures from the stored runs
npx tsx src/runs/reproduce.ts --out ../experiments/repro1 --labels <key labels>
```

The last command calls the model and costs money. A new `--out` folder gives a
clean reproduction; an existing one resumes.

The command does not cover every paper experiment. These were launched and
analysed by scripts in their own folders:

| Paper | Folder |
|---|---|
| EX1, 15 at-home households | `../magnitude_calib/n1` |
| EX3, temperature runs | `../temperature_sens` |
| EX5, display-only arm | `T7/display_only` |
| EX6, 48 households | `T10/run` |
| EX7, 24 households | `T14/run` |
| EX12 | `../EX15-holiday-prompt` |
| EX13 | `../friction_F` |

Because of this, `--skip-run` rewrites `RESULTS.md` and `RESULTS.json` with the
old T10 estimator. Use `T10/RESULTS.md` for EX6.

## Current verdicts (Holm-adjusted)

| Hypothesis | Source | p (Holm) | Holds |
|---|---|---:|---|
| H1a holiday daytime demand rises | `EVENTS.json` | < 0.001 | yes |
| H1b holiday morning peak is later | `EVENTS.json` | < 0.001 | yes |
| H1c the prompt alone causes the rise | `EVENTS.json` | < 0.001 | yes |
| H2s spring clock change | `EVENTS.json` | 1.000 | no |
| H2a autumn clock change | `EVENTS.json` | 1.000 | no |
| H3 overcast day | `EVENTS.json` | 1.000 | no |
| H4a stay-at-home, sign agreement over activities | `EVENTS.json` | 0.131 | no |
| H6 overcast day with indoor illuminance | `T6T7.json` | 0.468 | no |
| H7a, H7b price with feedback | `T6T7.json` | < 0.001 | yes |
| H8a, H8b, H8c fictitious event | `T8.json` | < 0.001 | yes |

H2 and H3/H6 (T2, T3, T6) are not in the paper and their runs are not in this
folder; the p values were adjusted with them included. The paper reports effects with
bootstrap intervals; see `multiplicity/REPORT.md`.

## Wakes and calls (`PAPER_NUMBERS.json`)

- Valid household-days: T1 100/100, T4 39/39, T5 158/158, T7 72/72, T8 72/72, T14 96/96.
- Median calls per household-day: 54; median tokens: 190,442.
- Most common wake reasons: plan finished 29.2%, step rejected 25.7%, action finished 19.9%, speech 13.7%.
