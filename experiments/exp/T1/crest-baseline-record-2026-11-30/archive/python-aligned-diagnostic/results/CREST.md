# Public holiday CREST benchmark (T1)

CREST v2.3.3-parameter Python implementation. 25 T1 households, 100 seeds per date, 581 LCL households and 2859 matched comparisons.
Daytime is 09:00–16:00 local time. Profile metrics use the shared 04:00–24:00 window.

| Contrast | Daytime change (kWh) | 95% CI | Absolute error (kWh) | Profile RMSE (kWh/half-hour) | Profile r |
|---|---:|---:|---:|---:|---:|
| LCL | +0.206 | [+0.033, +0.358] | — | — | — |
| AgentHome | +2.246 | [+1.289, +3.124] | 2.040 | 0.151 | 0.621 |
| CREST weekend mapping (H vs C±) | +0.442 | [+0.133, +0.745] | 0.236 | 0.022 | 0.734 |
| CREST same-date mapping (weekend vs weekday) | +0.077 | [+0.018, +0.135] | — | — | — |
| CREST no mapping (holiday as weekday) | +0.366 | [+0.041, +0.687] | — | — | — |

The LCL interval resamples meter households with all their dates. AgentHome uses the saved T1 household bootstrap. CREST averages the seed repetitions within each household before resampling households. The JSON also records within-household Monte Carlo intervals across paired seeds.

Only the weekend mapping uses the same contrast as LCL. The same-date and unmapped contrasts are diagnostic.
Within this implementation, weekend represents both Saturday and Sunday. The simulator fixes appliance cycle counts by a calendar index and uses fixed lighting hours. Its dates can therefore produce differences without event input.

| Model or contrast | Holiday-date daytime kWh | Comparator daytime kWh |
|---|---:|---:|
| LCL | 3.220 | 3.014 |
| CREST weekend mapping (H vs C±) | 3.460 | 3.018 |
| CREST same-date mapping (weekend vs weekday) | 3.460 | 3.384 |
| CREST no mapping (holiday as weekday) | 3.384 | 3.018 |
