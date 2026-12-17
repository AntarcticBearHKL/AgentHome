/**
 * EX13: a weaker exposure to the notice.  Each home has one of three levels of attention to running
 * costs (eight of the 24 homes each, drawn with the study seed; see experiments/friction_F/PLAN.md).
 */
import type { WorldView } from '../kernel/types'

export const ATTENTION_LEVEL: Record<string, 'high' | 'medium' | 'low'> = {
  "t7-23": "high",
  "t7-17": "high",
  "t7-21": "high",
  "t7-19": "high",
  "t7-10": "high",
  "t7-13": "high",
  "t7-15": "high",
  "t7-16": "high",
  "t7-1": "medium",
  "t7-7": "medium",
  "t7-24": "medium",
  "t7-12": "medium",
  "t7-8": "medium",
  "t7-22": "medium",
  "t7-9": "medium",
  "t7-5": "medium",
  "t7-2": "low",
  "t7-18": "low",
  "t7-11": "low",
  "t7-3": "low",
  "t7-6": "low",
  "t7-4": "low",
  "t7-20": "low",
  "t7-14": "low"
}

const ATTENTION_TEXT = {
  "high": "You keep a close eye on household running costs and on the kitchen display, and you read notices and messages about them carefully.",
  "medium": "You glance at the kitchen display and at notices and messages about household running costs now and then, without following them closely.",
  "low": "You rarely look at the kitchen display or read notices and messages about household running costs."
}

const TRADEOFF = "Like most people, you weigh the effort of changing your usual routine against what it would gain."

/** Extra system-prompt lines for an adult; children get none. */
export function frictionLines(houseId: string, age: number): string[] {
  if (age < 18) return []
  const level = ATTENTION_LEVEL[houseId] ?? 'medium'
  return [ATTENTION_TEXT[level], TRADEOFF]
}

/** The kitchen display is seen only from the room it hangs in. */
export function seesDisplay(world: WorldView, roomId: string): boolean {
  const monitor = world.objects.find((o) => o.type === 'monitor')
  return roomId === (monitor ? monitor.roomId : 'kitchen')
}
