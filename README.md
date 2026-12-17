# AgentHome: simulator, data and results

Code and data for the paper *Simulating Residential Electricity Demand Responses from Textual Event Descriptions*. The simulator is called GridHome in the code and AgentHome in the paper.

| Folder | Content |
|---|---|
| [`GridHome/`](GridHome/README.md) | the simulator, its input data (`data/`), the data processing and analysis scripts (`analysis/`), tests |
| [`experiments/`](experiments/README.md) | the household-days behind the paper, the result files, and the scripts of single experiments |

[`experiments/experiment-id-map.md`](experiments/experiment-id-map.md) maps the paper's EX numbers to folders.

## Getting the files

The repository holds everything, about 6 GB when checked out. Most of it is the stored household-days in `experiments/**/jobs/` (configuration, events, model answers, power per minute). `GridHome/data/traces/trace_library.json` is stored with [Git LFS](https://git-lfs.com); install it before cloning, or run `git lfs pull` afterwards. On Windows, allow long paths first: `git config --global core.longpaths true`.

## Check it

```bash
cd GridHome
npm install
npm run typecheck && npm test
npm run kernel:day -- --replay ../experiments/exp/T1/jobs/Ours__t1-1__2013-03-29__hol
```

Every stored day can be rebuilt from its event log, byte for byte, without calling a model. See [`GridHome/README.md`](GridHome/README.md) for the Python environment, the analyses and new runs.

## Notes on the stored runs

- Paths in `manifest.json` were made relative to `GridHome/`. Nothing else in the stored days was changed.
- `invalid/` holds the attempts that were voided and run again.
- The launch scripts are not included. Each day's `config.json` and each experiment's `design.json`, `pairs.json` or `jobs.list.json` hold the full set-up.
- Some plans and reports mention `snapshot/`, `_archive/` or launch scripts. These are working files that are not published: copies of the simulator's source made before a run, and earlier runs that the paper does not use.
- Comparisons with smart meters, appliance meters and time-use diaries need the original data sets. `GridHome/analysis/data_scripts/download.sh` downloads most of them.

## Licences

The code is under the MIT licence, except the parts derived from the CREST Demand Model (GPL-3.0). The data sources and their licences are listed in [`GridHome/README.md`](GridHome/README.md#data-sources-and-licences).
