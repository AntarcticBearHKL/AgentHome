# AgentHome

Code and data for the paper

> **Simulated lives of language model agents foreshadow real shifts in household electricity demand**

AgentHome simulates a household as language model agents. Each person is one agent that lives through a day by using the furniture in the home. The language model never outputs electricity use: a deterministic environment works it out from the state of the appliances and from measured power curves. An event, such as a public holiday, enters as a few words in the agents' instructions, and the change in electricity use follows from what the agents then do.

The simulator is called GridHome in the code and AgentHome in the paper.

## Contents

| Folder | Content |
|---|---|
| [`GridHome/`](GridHome/README.md) | the simulator, its input data (`data/`), the data processing and analysis scripts (`analysis/`), tests |
| [`experiments/`](experiments/README.md) | the 1,443 household-days behind the paper, the result files, and the scripts of single experiments |

## Experiments

| Paper | Experiment | Household-days | Folder in `experiments/` |
|---|---|---:|---|
| EX1 | Public holiday | 160 | `exp/T1`, `magnitude_calib/n1` |
| EX2 | Stay-at-home order | 39 | `exp/T4` |
| EX3 | Holiday prompt robustness | 158 | `temperature_sens`, `exp/T5` |
| EX4 | Fictitious event (ash cloud) | 72 | `exp/T8` |
| EX5 | Price with feedback | 120 | `exp/T7` |
| EX6 | Price message | 576 | `exp/T10` |
| EX7 | Policy instruments | 96 | `exp/T14` |
| EX8 | Ordinary-day control | 39 | `exp/T9` |
| EX9 | Purpose disclosure | 24 | `exp/T11` |
| EX10 | REFIT control days | 4 | `exp/T12` |
| EX11 | One-shot schedule | 10 | `exp/T13` |
| EX12 | Holiday prompt information | 49 | `EX15-holiday-prompt` |
| EX13 | Notice exposure | 96 | `friction_F/EX7-F` |

The folders keep the code names of the runs. [`experiments/experiment-id-map.md`](experiments/experiment-id-map.md) has the full map.

## Getting the files

The repository takes about 6 GB when checked out. Most of it is the stored household-days in `experiments/**/jobs/`: configuration, events, model answers and power per minute.

```bash
git lfs install                             # https://git-lfs.com
git config --global core.longpaths true     # Windows only
git clone https://github.com/AntarcticBearHKL/AgentHome.git
```

`GridHome/data/traces/trace_library.json` is stored with Git LFS. If it is only a few lines long, run `git lfs pull`. The ZIP file that GitHub offers for download may hold that short pointer instead of the file.

## Check it

This needs Node.js 22 or later and no model key.

```bash
cd GridHome
npm install
npm run typecheck && npm test
npm run kernel:day -- --replay ../experiments/exp/T1/jobs/Ours__t1-1__2013-03-29__hol
```

Every stored day can be rebuilt from its event log, byte for byte, without calling a model. With the stored model answers, the present code also sends the same prompts as the original runs, character for character (`npx tsx src/runs/check_prompts.ts`).

See [`GridHome/README.md`](GridHome/README.md) for the Python environment, the analyses and figures, and new runs. New runs call a language model and cost money, about US$0.03 per household-day in the paper.

## Notes on the stored runs

- Paths in `manifest.json` were made relative to `GridHome/`. Nothing else in the stored days was changed.
- `invalid/` holds the attempts that were voided and run again.
- The launch scripts are not included. Each day's `config.json` and each experiment's `design.json`, `pairs.json` or `jobs.list.json` hold the full set-up.
- Some plans and reports mention `snapshot/`, `_archive/` or launch scripts. These are working files that are not published: copies of the simulator's source made before a run, and earlier runs that the paper does not use.
- Comparisons with smart meters, appliance meters and time-use diaries need the original data sets. `GridHome/analysis/data_scripts/download.sh` downloads most of them.

## Licences

| Part | Licence |
|---|---|
| Code and simulation results, except the parts below | [MIT](LICENSE) |
| Parts derived from the CREST Demand Model: `GridHome/analysis/eval/crest_full.py`, `GridHome/data/crest/`, `GridHome/data/crest_*.csv`, and `experiments/exp/T1/crest-baseline-record-2026-11-30/`, which includes the original workbook | [GPL-3.0](LICENSES/GPL-3.0.txt) |
| The app's font, Resource Han Rounded | [OFL-1.1](LICENSES/OFL-1.1.txt) |
| Data derived from other sources | the terms of each source, listed in [`GridHome/README.md`](GridHome/README.md#data-sources-and-licences) |

## Citation

The paper has not been published yet. Until then, please cite its title and the address of this repository.
