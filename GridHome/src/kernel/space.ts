import type { Door, Room } from './types'

export function roomById(rooms: Room[], id: string): Room | undefined {
  return rooms.find((r) => r.id === id)
}

export function roomsAdjacent(a: Room, b: Room): boolean {
  const ax2 = a.x + a.w
  const ay2 = a.y + a.h
  const bx2 = b.x + b.w
  const by2 = b.y + b.h
  const xOverlap = Math.max(0, Math.min(ax2, bx2) - Math.max(a.x, b.x))
  const yOverlap = Math.max(0, Math.min(ay2, by2) - Math.max(a.y, b.y))
  return (a.x === bx2 || b.x === ax2) && yOverlap >= 1
    || (a.y === by2 || b.y === ay2) && xOverlap >= 1
}

export function hasDoor(doors: Door[], a: string, b: string): boolean {
  return doors.some((d) => (d.a === a && d.b === b) || (d.a === b && d.b === a))
}

export function buildGraph(rooms: Room[], doors: Door[]): Map<string, string[]> {
  const graph = new Map<string, string[]>()
  for (const room of rooms) graph.set(room.id, [])
  for (const door of doors) {
    const a = graph.get(door.a)
    const b = graph.get(door.b)
    if (a && !a.includes(door.b)) a.push(door.b)
    if (b && !b.includes(door.a)) b.push(door.a)
  }
  // Stable ordering regardless of input order.
  for (const list of graph.values()) list.sort()
  return graph
}

/** Number of rooms crossed: same room 0, each door crossing 1 minute. */
export function pathMinutes(rooms: Room[], doors: Door[], from: string, to: string): number | null {
  if (from === to) return 0
  const graph = buildGraph(rooms, doors)
  const queue: Array<[string, number]> = [[from, 0]]
  const seen = new Set([from])
  while (queue.length) {
    const [node, dist] = queue.shift() as [string, number]
    for (const next of graph.get(node) ?? []) {
      if (next === to) return dist + 1
      if (!seen.has(next)) {
        seen.add(next)
        queue.push([next, dist + 1])
      }
    }
  }
  return null
}

export function validateHouse(rooms: Room[], doors: Door[]): string[] {
  const errors: string[] = []
  if (!rooms.length) errors.push('The house has no rooms.')
  const graph = buildGraph(rooms, doors)
  const start = rooms[0]?.id
  if (start) {
    const seen = new Set([start])
    const queue = [start]
    while (queue.length) {
      const node = queue.shift() as string
      for (const next of graph.get(node) ?? []) {
        if (!seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
      }
    }
    if (seen.size !== rooms.length) errors.push('Some rooms are not connected by a door.')
  }
  return errors
}

export function roomOfPoint(rooms: Room[], x: number, y: number): Room | undefined {
  return rooms.find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)
}
