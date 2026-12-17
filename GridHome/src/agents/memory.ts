export interface Commitment {
  minute: number
  activity: string
  room: string
  objectId?: string
  minutes?: number
}

interface Entry {
  start: number
  end: number
  activity: string
  room: string
  object?: string
}

interface OpenEntry {
  start: number
  activity: string
  room: string
  object?: string
  expectedEnd: number
}

export class MemoryStore {
  private entries: Entry[] = []
  private open: OpenEntry | undefined
  private summary = ''
  private yesterday = ''
  private household: string[] = []

  /** D-58: close the previous activity at the next wake-up. */
  finalizeAt(minute: number): void {
    if (!this.open) return
    const end = Math.max(this.open.start + 1, Math.min(minute, this.open.expectedEnd))
    this.entries.push({
      start: this.open.start, end,
      activity: this.open.activity, room: this.open.room, object: this.open.object,
    })
    this.open = undefined
  }

  addCommitment(c: Commitment): void {
    this.finalizeAt(c.minute)
    this.open = {
      start: c.minute,
      activity: c.activity,
      room: c.room,
      object: c.objectId,
      expectedEnd: c.minute + Math.max(1, c.minutes ?? 15),
    }
  }

  /** D-58/D-72: a completed activity whose start is known from the kernel. */
  addCompleted(step: { activity: string; start: number; end: number; objectId?: string }, room: string, object?: string): void {
    if (step.end <= step.start) return
    this.entries.push({
      start: step.start, end: step.end, activity: step.activity, room, object,
    })
  }

  /** D-73: at 20 entries compress the oldest 8 and keep the newest 12. */
  compressionBatch(): Entry[] {
    if (this.entries.length < 20) return []
    return this.entries.slice(0, 8)
  }

  applyCompression(batch: Entry[], summary: string): void {
    this.entries = this.entries.slice(batch.length)
    this.summary = [this.summary, summary.trim()].filter(Boolean).join(' ')
  }

  /** D-83: a line already in prompt form, e.g. `07:05 You said to Allen: "..."`. */
  addSpeech(line: string): void {
    this.household.push(line)
    if (this.household.length > 5) this.household = this.household.slice(-5)
  }

  addBoardNote(note: string): void {
    this.household.push(`Notice board: ${note}`)
    if (this.household.length > 5) this.household = this.household.slice(-5)
  }

  setYesterday(text: string): void {
    this.yesterday = text
  }

  /** 02 §6.6: the whole day (summary + log) for the 04:00 yesterday-summary call. */
  dayText(): string {
    this.finalizeAt(1440)
    return [this.summary, ...this.entries.map((e) => this.entryText(e))].filter(Boolean).join('\n')
  }

  entryText(e: Entry): string {
    const item = e.object ? `, ${e.object}` : ''
    return `${clock(e.start)}–${clock(e.end)} ${e.activity} (${e.room}${item})`
  }

  prompt(_date: string, _minute: number): string {
    const log = this.entries.map((e) => this.entryText(e))
    if (this.open) {
      log.unshift(`Now: ${this.open.activity} (${this.open.room}) since ${clock(this.open.start)}`)
    }
    const today = [this.summary, log.join('\n')].filter(Boolean).join('\n')
    const parts = [
      `Yesterday: ${this.yesterday || 'an ordinary day.'}`,
      `Today so far: ${today || 'nothing yet.'}`,
      this.household.length ? `What your household has said:\n${this.household.join('\n')}` : 'What your household has said: nothing.',
    ]
    return parts.join('\n\n')
  }

  get size(): number {
    return this.entries.length + (this.open ? 1 : 0)
  }

  get openEntry(): OpenEntry | undefined {
    return this.open
  }
}

export function clock(minute: number): string {
  const total = (4 * 60 + minute) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}
