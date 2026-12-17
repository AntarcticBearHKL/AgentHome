# T1 CREST baseline record, 2026-11-30

Use `official-v2.3.3/results/CREST_official.json` as the result for the native official Excel/VBA rerun.
The directory contains ten half-hour output packages, 25 households, four arms, and eight repetitions per household and arm (800 dwelling-condition days). Both figures are included. The intermediate native-reps8 and native-verified-reps8 directories contained workbook copies only.

Rebuild the official summary and figures from the saved draws with this command from the record directory:

    python official-v2.3.3/analyze_native.py official-v2.3.3/results archive/python-aligned-diagnostic/results/CREST.json

The analysis uses that diagnostic JSON for the fixed LCL and AgentHome benchmarks and for the older points marked in the comparison plot. The native program exports half-hour profiles rather than minute-level load. The unmodified VBA makes fresh random draws on a new execution. Reanalysis of the archived draws reproduces the saved JSON exactly.

## Superseded Python artifacts

- `archive/python-pilot` contains the exploratory standalone and hybrid runs, scripts, manifest and figure.
- `archive/python-aligned-diagnostic` contains the later Python alignment and confidence-interval reanalysis.
- `archive/python-paper-era` contains snapshots of the results and the separate figure used in the local draft before the native rerun. The draft and original project paths were not altered.
- `archive/pre-alignment-checksums.json` contains the earlier pre-alignment hashes. The exact original four result files with these hashes were not found in the inspected result locations. Do not infer that these files are recoverable from their hashes.

The superseded Python outputs are supplied for provenance. Cite the native rerun for the current official CREST result. All archived file copies have been checked against their source bytes.
