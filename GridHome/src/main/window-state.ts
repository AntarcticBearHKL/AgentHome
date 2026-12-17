import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export type WindowBounds = {
  x: number
  y: number
  width: number
  height: number
  maximized?: boolean
  zoom?: number
}

type Saved = {
  main?: WindowBounds
  catalog?: WindowBounds
  furniture?: WindowBounds
  people: Record<string, WindowBounds>
}

export class WindowStateStore {
  private readonly file: string
  private data: Saved
  private timer: NodeJS.Timeout | null = null

  constructor() {
    const dir = app.getPath('userData')
    fs.mkdirSync(dir, { recursive: true })
    this.file = path.join(dir, 'windows.json')
    this.data = this.load()
  }

  private load(): Saved {
    try {
      if (!fs.existsSync(this.file)) return { people: {} }
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Saved>
      return {
        main: parsed.main,
        catalog: parsed.catalog,
        furniture: parsed.furniture,
        people: parsed.people ?? {},
      }
    } catch {
      return { people: {} }
    }
  }

  get(key: 'main' | 'catalog' | 'furniture' | string): WindowBounds | undefined {
    if (key === 'main') return this.data.main
    if (key === 'catalog') return this.data.catalog
    if (key === 'furniture') return this.data.furniture
    return this.data.people[key]
  }

  set(key: 'main' | 'catalog' | 'furniture' | string, bounds: WindowBounds): void {
    if (key === 'main') this.data.main = bounds
    else if (key === 'catalog') this.data.catalog = bounds
    else if (key === 'furniture') this.data.furniture = bounds
    else this.data.people[key] = bounds
    this.schedule()
  }

  private schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, 250)
  }

  flush(): void {
    try {
      if (this.timer !== null) {
        clearTimeout(this.timer)
        this.timer = null
      }
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8')
    } catch {
      // ignore persistence failures
    }
  }
}
