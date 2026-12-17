import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { type HouseMutation } from '../shared/house'
import { createBaseHouse } from '../shared/baseHouse'
import type { HouseState } from '../shared/types'

export class HouseStore {
  private readonly file: string
  private state: HouseState
  private readonly listeners = new Set<(state: HouseState) => void>()

  constructor() {
    const dir = app.getPath('userData')
    fs.mkdirSync(dir, { recursive: true })
    this.file = path.join(dir, 'house.json')
    this.state = this.load()
  }

  private load(): HouseState {
    try {
      if (!fs.existsSync(this.file)) return createBaseHouse()
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<HouseState>
      if (
        parsed.version !== 2 ||
        !Array.isArray(parsed.rooms) ||
        !Array.isArray(parsed.objects) ||
        !Array.isArray(parsed.people) ||
        !Array.isArray(parsed.events)
      ) {
        return createBaseHouse()
      }
      return {
        version: 2,
        rooms: parsed.rooms,
        objects: parsed.objects,
        people: parsed.people,
        events: parsed.events,
        updatedAt:
          typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      }
    } catch {
      return createBaseHouse()
    }
  }

  private save(): void {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2), 'utf8')
    } catch {
      // The in-memory state remains usable even if the disk is unavailable.
    }
  }

  get(): HouseState {
    return this.state
  }

  subscribe(listener: (state: HouseState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  mutate(operation: (state: HouseState) => HouseMutation): HouseMutation {
    const result = operation(this.state)
    if (result.ok && result.state !== this.state) {
      this.state = result.state
      this.save()
      for (const listener of this.listeners) listener(this.state)
    }
    return result
  }

  replace(state: HouseState): void {
    this.state = state
    this.save()
    for (const listener of this.listeners) listener(this.state)
  }
}
