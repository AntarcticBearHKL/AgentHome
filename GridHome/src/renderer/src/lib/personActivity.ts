import type { PersonActivity } from '@shared/types'

export function activityOf(activity?: PersonActivity): PersonActivity {
  return activity ?? 'waiting'
}

export function activityLabel(activity?: PersonActivity): string {
  if (activity === 'walking') return '行走'
  if (activity === 'interacting') return '互动'
  return '等待'
}

export function personStatus(person: {
  activity?: PersonActivity
  suspended?: boolean
}): { key: string; label: string } {
  if (person.suspended) return { key: 'suspended', label: '挂起' }
  return {
    key: activityOf(person.activity),
    label: activityLabel(person.activity),
  }
}
