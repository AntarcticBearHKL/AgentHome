import type { Event } from './types'

/**
 * Event queue ordered by (t, priority, order, seq), exactly 02 §2.1.
 * `order` is filled with a seeded shuffle key for wake-up events so that
 * same-priority, same-minute agents are processed in a seed-dependent order.
 */
export class EventQueue {
  private events: Event[] = []
  private seq = 0

  push(
    t: number,
    priority: number,
    type: string,
    payload: Record<string, unknown> = {},
    order = 0,
  ): Event {
    t = Math.round(t)
    const ev: Event = { t, priority, order, seq: this.seq++, type, payload }
    this.events.push(ev)
    this.events.sort(compareEvents)
    return ev
  }

  peek(): Event | undefined {
    return this.events[0]
  }

  shift(): Event | undefined {
    return this.events.shift()
  }

  get size(): number {
    return this.events.length
  }

  snapshot(): Event[] {
    return this.events.slice()
  }

  remove(predicate: (event: Event) => boolean): void {
    this.events = this.events.filter((e) => !predicate(e))
  }
}

export function compareEvents(a: Event, b: Event): number {
  if (a.t !== b.t) return a.t - b.t
  if (a.priority !== b.priority) return a.priority - b.priority
  if (a.order !== b.order) return a.order - b.order
  return a.seq - b.seq
}

export const PRIORITY = {
  deviceDone: 1,
  returnHome: 2,
  timer: 3,
  wake: 4,
  perception: 5,
  user: 6,
} as const
