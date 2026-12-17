# INVALID: X1′ household-days (FIX-GOAL-4)

These two household-days were produced on 2026-11-24 with the code that was then
uncommitted.  The equivalent code is now in commits `14a0490c3`, `71c59c0e2`,
`c61319f6a` and `857c9dafa`.  Both runs pass D-68 as implemented at the time, but
they are invalid for the pilot: three mechanism bugs distorted the day.  The run
package itself (manifest, event log, LLM records, power files) is unchanged.

## Bug 1 — `go_out.return_at` had two meanings

`src/agents/controller.ts` treated `return_at` as “minutes from now” for a single
call, while `src/kernel/sim.ts` treated a plan step's `return_at` as an absolute
minute from 04:00.  A model that had been refused started filling arbitrary
numbers, and several people stayed out until the next 04:00.

Evidence from `jobs/x1-child/events.jsonl`:

- minute 759: two `go_out` calls in the same minute, `return_at: 20` and
  `return_at: 1778` (the second is beyond 1440 and therefore meant 04:00 next
  day).
- minute 964: `return_at: 40` and `return_at: 2214`.

Evidence from `jobs/x1-adult/events.jsonl`:

- minute 786: `return_at: 32` and `return_at: 1836`.
- minutes 475–480: ten plan `go_out` attempts with `return_at` from 180 to 1435
  in the same minutes as unrelated calls.

## Bug 2 — time did not advance

`enqueueWake` cancelled the plan and stopped the current activity when the wake
was queued, not when it was delivered.  Stopping a `cook` called `finishCook`,
so meals appeared in the starting minute.  Same-minute `say` wakes were popped
one by one and interrupted every newly submitted plan; `plan` was not treated as
a commitment, so a `continuation` wake was added after it.

Evidence from `jobs/x1-adult/events.jsonl`:

- 10 `wake` events for person `20240112230663_3` at minute 475; 10 for
  `20240112230663_1` at minute 480.
- `cook` starts at 475/480 and `cook_done` at 475/480 (the same minutes), six of
  seven cooks finishing at their start.

Evidence from `jobs/x1-child/events.jsonl`:

- 8 wakes for `20240101241692_1` and 7 for `20240101241692_2` at minute 759.
- `cook` starts at 126/166/759 and `cook_done` at the same minutes.

## Bug 3 — validity did not see it

D-68 only checked suspension, timeline gaps and the 120-minute wake gap.  Both
`validity.json` files said `"valid": true` while the wake storms above were
present.  D-82 (`wake_storm`) and the cook assertion are added in FIX-GOAL-5.

## Gate result

The X1′ gate failed on tokens (1,040,740 and 1,104,400, limit 1,000,000) and on
walking share/back-and-forth.  The original `REPORT.md` Gate section omitted the
token line; it is superseded by the generated gate report in FIX-GOAL-5 N3.
X2 and X3 were not run.
