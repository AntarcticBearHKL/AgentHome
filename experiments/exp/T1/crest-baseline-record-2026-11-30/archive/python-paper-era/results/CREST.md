# T1 CREST holiday baseline

CREST v2.3.3 port; 25 T1 households; 100 seeds per day; daytime window 09:00--16:00.

| Model | Daytime change (kWh) | Ratio to real | Profile RMSE | Profile r |
|---|---:|---:|---:|---:|
| Real LCL | +0.206 | 1.00 | -- | -- |
| AgentHome | +2.246 | 10.93 | 0.139 | +0.57 |
| CREST weekend mapping (H vs C±) | +0.442 | 2.15 | 0.020 | +0.69 |
| CREST same-date mapping (weekend vs weekday) | +0.077 | 0.37 | 0.017 | +0.45 |
| CREST no mapping (holiday as weekday) | +0.366 | 1.78 | 0.020 | +0.64 |

`full`: holiday as weekend, controls as weekdays (same design as the LCL comparison). `same_date`: holiday date as weekend versus the same date as weekday (pure mapping effect). `nomap`: holiday as weekday, controls as weekdays (no mapping; CREST's date-to-date variation).

CREST has one weekday and one weekend matrix; it cannot distinguish Saturday from Sunday.

| CREST level (09:00--16:00) | Holiday kWh | Control kWh |
|---|---:|---:|
| CREST weekend mapping (H vs C±) | 3.460 | 3.018 |
| CREST same-date mapping (weekend vs weekday) | 3.460 | 3.384 |
| CREST no mapping (holiday as weekday) | 3.384 | 3.018 |

The real daytime level is 3.014 kWh; the AgentHome level is not used here because the paper reports it separately.
