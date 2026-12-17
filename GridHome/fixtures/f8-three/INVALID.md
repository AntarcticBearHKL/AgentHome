# INVALID RUN

This run is invalid and must not be used as evidence.

- It was produced while the K1 wake-ending bug was present: a rejected or
  zero-minute `go_to` ended the wake, so people stopped permanently.
- Its manifest was patched after the run by `scripts/patch-manifest.ts`,
  which is prohibited by FIX-GOAL-3 R1.

The files are retained for audit only. They are excluded from analysis and
`validity.json` marks the run invalid.
