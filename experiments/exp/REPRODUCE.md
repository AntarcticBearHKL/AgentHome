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

The command does not cover every paper experiment. Run the others by name:

| Paper | Run | Stored days and analysis |
|---|---|---|
| EX1, 15 at-home households | `npx tsx src/runs/exp.ts --exp T1N` | `../magnitude_calib/n1` |
| EX5, display-only arm | `npx tsx src/runs/exp.ts --exp T7D` | `T7/display_only` |
| EX7 | `npx tsx src/runs/run_t14.ts --labels <key labels>` | `T14` |
| EX12 | `npx tsx src/runs/exp.ts --exp T15` | `../EX15-holiday-prompt` |
| EX13 | `npx tsx src/runs/run_t14.ts --exp T16 --labels <key labels>` | `../friction_F` |

EX3's temperature runs are stored in `../temperature_sens`, EX6's analysis is in `T10/run`.
The stored EX5 display-only, EX6, EX12 and EX13 days came from patched copies of the
simulator. The present code sends the same prompts: fed with the stored model answers, it
reproduces every prompt of all 1,443 household-days, character for character
(`npx tsx src/runs/check_prompts.ts`).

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
