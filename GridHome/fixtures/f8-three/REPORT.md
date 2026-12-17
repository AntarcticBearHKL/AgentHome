# F8 three-person DeepSeek run

- Run: `fixtures/f8-three`
- Model: `deepseek-v4.1-flash`, temperature 0.7, max 8 tool calls per wake
- House: DEMO-01, 2024-03-11, 3 people, seed 20241124
- Calls (model replies): 85; tool calls: 97
- Input tokens: 159,126; output tokens: 17,334
- Duration: 274 s
- Wakes: 37; uncommitted: 0 (0.0%)
- Rejections: 5; actions: 44; activity starts: 25
- Devices started: fridge only
- Banned-word hits: 0
- Power hash: `07b3861e932f7409369723c82abccaa6d89d3e8ed11ceb0646a5ee60d9e4965d`
- Replay without `--max-calls`: matches true
- Manifest was completed after the run with controller and frozen-file hashes; replay verifies them.

Uncommitted rate is below 10%, so F9 is allowed by the FIX-GOAL gate.
