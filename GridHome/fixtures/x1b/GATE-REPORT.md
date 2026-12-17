# X1B pilot — GATE FAILED

| Check | Value | Threshold | Result |
|---|---:|---:|---|
| Household-days valid (D-68/D-82) | 0/2 | 2/2 | FAIL |
| No token cap (D-77) | 2/2 | 2/2 | PASS |
| Replay hash | 2/2 | 2/2 | PASS |
| Awake windows | 2/2 | 2/2 | PASS |
| Uncommitted rate | 2.69% | ≤ 10% | PASS |
| Rejection rate | 5.86% | < 15% | PASS |
| Model calls per household-day | 287 / 281 | ≤ 400 each | PASS |
| Tokens per household-day | 1,104,400 / 1,040,740 | ≤ 1,000,000 each | FAIL |
| Wakes per LLM person | 80 | ≤ 80 | PASS |
| Walking share | 37.9% | ≤ 10% | FAIL |
| Back-and-forth walks | 39 | ≤ 5 | FAIL |
| Rule child asleep by 21:00 | yes | yes | PASS |
| No unasked return at 04:00 | 3 | 0 | FAIL |
| Every cook_done at start + duration (D-82) | 14 cooks, 14 bad | 0 bad | FAIL |
| Failed jobs | 0 | 0 | PASS |

## Invalid reasons

- x1-child: wake_storm: 20240101241692_2 was woken 7 times in minute 759
- x1-child: wake_storm: 20240101241692_1 was woken 8 times in minute 759
- x1-adult: wake_storm: 20240112230663_1 was woken 10 times in minute 480
- x1-adult: wake_storm: 20240112230663_2 was woken 9 times in minute 475
- x1-adult: wake_storm: 20240112230663_2 was woken 8 times in minute 480
- x1-adult: wake_storm: 20240112230663_3 was woken 10 times in minute 475
