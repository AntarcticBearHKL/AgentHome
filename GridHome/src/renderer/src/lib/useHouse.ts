import { useEffect, useState } from 'react'
import type { HouseState, ToolResult } from '@shared/types'

export function useHouse() {
  const [house, setHouse] = useState<HouseState | null>(null)

  useEffect(() => {
    let alive = true
    void window.grid.getHouse().then((state) => {
      if (alive) setHouse(state)
    })
    const off = window.grid.onHouse((state) => setHouse(state))
    return () => {
      alive = false
      off()
    }
  }, [])

  async function invoke(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    return window.grid.invoke(name, args)
  }

  return { house, invoke }
}
