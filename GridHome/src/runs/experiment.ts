export interface ExperimentRequest {
  path: 'A' | 'B' | 'both'
  split: 'dev' | 'test'
  households: number
  frozen: boolean
}

/** F4: the test split is unavailable until the experiment is frozen. */
export function validateExperiment(req: ExperimentRequest): { ok: boolean; error?: string } {
  if (!['A', 'B', 'both'].includes(req.path)) return { ok: false, error: 'Choose path A, B or both.' }
  if (!Number.isInteger(req.households) || req.households < 1) return { ok: false, error: 'Households must be a positive integer.' }
  if (req.split === 'test' && !req.frozen) {
    return { ok: false, error: 'Test set is available only after the experiment is frozen.' }
  }
  return { ok: true }
}
