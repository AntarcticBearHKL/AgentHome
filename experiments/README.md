# Experiments

All household-days behind the paper, run between 28 November and 10 December 2026 with `../GridHome`. The map from the paper's EX numbers to folders is in [experiment-id-map.md](experiment-id-map.md).

| Folder | Content |
|---|---|
| `exp/` | T1–T14: most experiments |
| `magnitude_calib/n1/` | EX1, the 15 at-home households |
| `temperature_sens/` | EX3, the temperature runs |
| `EX15-holiday-prompt/` | EX12 |
| `friction_F/` | EX13 (`EX7-F`), and EX5-F, which is not in the paper |
| `policy_baselines/` | elasticity model |
| `refit_appliances/` | appliance use on the EX1 holidays against appliance meters (the two REFIT tables) |

Each household-day folder holds the configuration, the event log, the model's answers and the power per minute. `GridHome` rebuilds the power of every stored day byte for byte from its event log.
