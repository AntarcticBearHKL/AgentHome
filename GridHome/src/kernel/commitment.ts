import type { Action } from './types'

export type CommitmentAction = Extract<Action, { type: 'do' | 'plan' | 'go_out' }>

/** D-70: `do`, `plan` and `go_out` end the wake and are commitments. */
export function isCommitment(action: Action): action is CommitmentAction {
  return action.type === 'do' || action.type === 'plan' || action.type === 'go_out'
}
