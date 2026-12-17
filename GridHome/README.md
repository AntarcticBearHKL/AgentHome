# GridHome

GridHome (called AgentHome in the paper) simulates a household as language-model agents. Each person is one agent that lives through a day by using the furniture in the home. Electricity use is not predicted by the model: the environment works it out from the state of the appliances and from measured power curves.

- [docs/DESIGN.md](docs/DESIGN.md): how the simulator works
- `../experiments/`: runs and results of the paper

## Requirements

- Node.js 22 or later and Python 3.10 or later
- A key for an OpenAI-compatible endpoint that serves `deepseek-v4.1-flash`, for new runs only. The default is `https://opencode.ai/inference/go/openai/v1`

```bash
npm install
python -m venv analysis/.venv
analysis/.venv/Scripts/python -m pip install -r analysis/requirements.txt   # Linux and macOS: analysis/.venv/bin/python
```

## Try it without a model

```bash
npm run kernel:day -- --out out/day1       # one day with a scripted policy
npm run kernel:day -- --replay out/day1    # replay the event log and compare the power hash
npm run dev                                # desktop app: Home, Day, Runs, Validate
```

In the app, `Start` uses the scripted policy. `Start LLM` calls the model and costs money.

## Reproduce the paper

```bash
npx tsx src/runs/reproduce.ts --dry-run                        # list the steps
npx tsx src/runs/reproduce.ts --skip-run                       # analyses and figures from the stored runs
npx tsx src/runs/reproduce.ts --out ../experiments/repro1      # run again (calls the model)
```

Runs use the keys in `GRIDHOME_API_KEYS` (comma-separated). Keys are never written to files or logs. Runs need a clean git working tree, or `--allow-dirty`. An interrupted run resumes with the same command. `../experiments/exp/REPRODUCE.md` lists the command of every paper experiment. To add an experiment, see [Adding an experiment](#adding-an-experiment).

Results are read from and written to `../experiments/exp`; set `GRIDHOME_EXPERIMENTS` for the runs and `GRIDHOME_EXP_DIR` for the analyses to use another folder.

Two parts need the raw data sets: the comparison with smart meters (Low Carbon London) and the comparison of appliance use (REFIT, UK-DALE). `analysis/data_scripts/download.sh` downloads most of them to `../data/raw`; `GRIDHOME_RAW` points to another place.

The CREST baseline of EX1 uses the official Excel workbook; its scripts and results are in `../experiments/exp/T1/crest-baseline-record-2026-11-30/`.

`data/traces/trace_library.json` (166 MB) is stored with Git LFS; `python run_all.py` in `analysis/` builds it from the raw data.

## Adding an experiment

1. Write the plan first, with the criteria for judging the result, and commit it (`../experiments/<name>/PLAN.md`).
2. New event sentence: add its name to `EventId` and its text to `eventLines` in `src/agents/events.ts`. New display or notice: `src/agents/conditions.ts`, `src/agents/policy.ts`.
3. Add an id to `ExperimentId` and a job list to `experimentJobs` in `src/runs/experiments.ts`. A job is one household, one date and one condition. Keep the existing lists as they are.
4. Run `npm run typecheck` and `npm test`, and check that the paper's prompts have not changed: `npx tsx src/runs/check_prompts.ts --per 3`.
5. Commit, then run: `npx tsx src/runs/exp.ts --exp <id> --out ../experiments/<name>`. The stored days go to `../experiments/<name>/<id>/jobs/`.

## Folders

| Folder | Content |
|---|---|
| `src/kernel/` | time, space, furniture, stocks, power, replay |
| `src/agents/` | perception, tools, memory, prompts, model calls, event and price texts |
| `src/runs/` | experiment lists, batch runs, validity checks |
| `src/main/`, `src/preload/`, `src/renderer/` | desktop app |
| `data/` | processed input data; every file has a `.meta.json` with the hashes of its sources |
| `analysis/` | data processing and evaluation (Python) |
| `fixtures/` | stored days used by the tests |

## Checks

```bash
npm run typecheck
npm test
cd analysis && .venv/Scripts/python -m pytest
```

## Data sources and licences

The code is under the [MIT licence](../LICENSE), except `analysis/eval/crest_full.py`, `data/crest/` and `data/crest_*.csv`, which derive from the CREST Demand Model ([GPL-3.0](../LICENSES/GPL-3.0.txt)). The app's font is Resource Han Rounded ([SIL Open Font License 1.1](../LICENSES/OFL-1.1.txt)).

| Data | Used for | Licence |
|---|---|---|
| [American Time Use Survey](https://www.bls.gov/tus/) | household members, work start times, stay-at-home comparison | US government public data |
| [Low Carbon London](https://data.london.gov.uk/dataset/smartmeter-energy-consumption-data-in-london-households-vqm0d) | measured responses, price events | CC BY 4.0 |
| [REFIT](https://pureportal.strath.ac.uk/en/datasets/refit-electrical-load-measurements-cleaned/) | appliance power curves | CC BY 4.0 |
| [UK-DALE](https://doi.org/10.5286/UKERC.EDC.000004) | appliance power curves | CC BY 4.0 |
| [CREST Demand Model 2.3.3](https://repository.lboro.ac.uk/articles/dataset/CREST_Demand_Model_v2_0/2001129) | baseline model | GPL-3.0 |
| [ONS Census 2021](https://www.nomisweb.co.uk/output/census/2021/) | types and sizes of London households | Open Government Licence |
| [Open-Meteo](https://open-meteo.com/) | hourly weather in London | CC BY 4.0 |
| [CASAS](https://zenodo.org/records/15708568) | activity labels, not used in the paper | CC BY 4.0 |
