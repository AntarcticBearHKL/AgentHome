# X1B pilot

Model: deepseek-v4.1-flash · seed 20241124 · started 2026-11-24T10:02:07.799Z
Jobs: 2 · valid: 2 · failed: 0 · stopped: completed
Tokens: 1920004 input + 225136 output = 2145140 · USD: 0.1798
Usage windows: weekly 55% · monthly 40%

## Gate

- All valid/replayed/awake/no token cap: true
- Uncommitted rate: 2.69% (limit 10%)
- Rejection rate: 5.86% (limit 15%)
- Calls ≤ 400: true
- Tokens ≤ 1M: false
- Wakes per LLM person ≤ 80: true
- Walking share ≤ 10% and back-and-forth ≤ 5: false
- Rule child asleep by 21:00: true
- Failed jobs: 0
- Gate: FAIL

## Before/after comparison (X1 vs X1′)

### x1-adult

| Metric | X1 (before) | X1′ (after) |
|---|---:|---:|
| Model calls | 849 | 281 |
| Tokens | 2620981 | 1040740 |
| USD | 0.3184 | 0.0874 |
| Seconds | 3374 | 3590 |
| Wakes | 225 | 128 |
| Uncommitted | 12 | 4 |
| Rejections | 50 | 20 |
| Walking minutes | {"20240112230663_1":{"wakes":34,"calls":88,"walkingMinutes":18,"walkingSegments":10,"awakeMinutes":451,"walkingShare":0.03991130820399113,"backAndForth":0},"20240112230663_2":{"wakes":161,"calls":568,"walkingMinutes":63,"walkingSegments":40,"awakeMinutes":857,"walkingShare":0.073512252042007,"backAndForth":8},"20240112230663_3":{"wakes":30,"calls":78,"walkingMinutes":20,"walkingSegments":9,"awakeMinutes":221,"walkingShare":0.09049773755656108,"backAndForth":1}} | {"20240112230663_1":{"wakes":53,"calls":96,"walkingMinutes":9,"walkingSegments":8,"awakeMinutes":283,"walkingShare":0.03180212014134275,"backAndForth":1},"20240112230663_2":{"wakes":55,"calls":141,"walkingMinutes":54,"walkingSegments":28,"awakeMinutes":321,"walkingShare":0.16822429906542055,"backAndForth":10},"20240112230663_3":{"wakes":20,"calls":40,"walkingMinutes":5,"walkingSegments":3,"awakeMinutes":43,"walkingShare":0.11627906976744186,"backAndForth":0}} |
| Compressions | 115 | 4 |
| Plan steps avg | 0 | 3.1219512195121952 |
| Tool mix | {} | {"plan":85,"do":80,"go_out":20,"go_to":16,"use":38,"say":34} |

### x1-child

| Metric | X1 (before) | X1′ (after) |
|---|---:|---:|
| Model calls | 754 | 287 |
| Tokens | 1742476 | 1104400 |
| USD | 0.2582 | 0.0924 |
| Seconds | 2678 | 3584 |
| Wakes | 294 | 132 |
| Uncommitted | 3 | 3 |
| Rejections | 35 | 11 |
| Walking minutes | {"20240101241692_1":{"wakes":34,"calls":105,"walkingMinutes":26,"walkingSegments":17,"awakeMinutes":210,"walkingShare":0.12380952380952381,"backAndForth":3},"20240101241692_2":{"wakes":260,"calls":609,"walkingMinutes":328,"walkingSegments":207,"awakeMinutes":890,"walkingShare":0.3685393258426966,"backAndForth":77}} | {"20240101241692_1":{"wakes":80,"calls":159,"walkingMinutes":125,"walkingSegments":64,"awakeMinutes":330,"walkingShare":0.3787878787878788,"backAndForth":39},"20240101241692_2":{"wakes":52,"calls":122,"walkingMinutes":49,"walkingSegments":26,"awakeMinutes":579,"walkingShare":0.0846286701208981,"backAndForth":5}} |
| Compressions | 40 | 6 |
| Plan steps avg | 0 | 3.24 |
| Tool mix | {} | {"do":75,"plan":51,"use":33,"say":37,"go_out":5,"go_to":55} |

| Job | Source | House | Date | Valid | Wakes | Uncommitted | Rejections | Calls | Tokens in/out | USD | Replay | Awake windows |
|---|---|---|---|---|---:|---:|---:|---:|---|---:|---|---|
| x1-adult | ATUS | ATUS-20240112230663 | 2024-01-31 | yes | 128 | 4 | 20 | 281 | 938710/102030 | 0.0874 | match | ok |
| x1-child | ATUS | ATUS-20240101241692 | 2024-01-29 | yes | 132 | 3 | 11 | 287 | 981294/123106 | 0.0924 | match | ok |

## Invalid reasons


## Usage log

- none

