import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  FurnitureType,
  HouseObject,
  HouseState,
  Person,
  Room,
  Selection,
  Tool,
} from '@shared/types'
import { ROOM_COLORS, getFurnitureDef } from '@shared/catalog'
import { placementError, roomError } from '@shared/house'
import { activityOf, personStatus } from '../lib/personActivity'
import { FurnitureIcon } from './FurnitureIcon'

const CELL = 32
const MIN_ZOOM = 0.2
const MAX_ZOOM = 3

type Cell = { x: number; y: number }

type DragState = {
  kind: 'furniture' | 'person'
  id: string
  offsetX: number
  offsetY: number
  startX: number
  startY: number
  moved: boolean
  captured: boolean
  x: number
  y: number
  w: number
  h: number
  valid: boolean
  color: string
}

type DrawState = {
  startX: number
  startY: number
  currentX: number
  currentY: number
}

function boundsOf(house: HouseState): {
  minX: number
  minY: number
  maxX: number
  maxY: number
} | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const add = (x: number, y: number, w: number, h: number): void => {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + w)
    maxY = Math.max(maxY, y + h)
  }
  for (const room of house.rooms) add(room.x, room.y, room.w, room.h)
  for (const object of house.objects) add(object.x, object.y, object.w, object.h)
  for (const person of house.people) add(person.x, person.y, 1, 1)
  if (!Number.isFinite(minX)) return null
  return { minX, minY, maxX, maxY }
}

function drawBounds(draw: DrawState): { x: number; y: number; w: number; h: number } {
  const x = Math.min(draw.startX, draw.currentX)
  const y = Math.min(draw.startY, draw.currentY)
  return {
    x,
    y,
    w: Math.abs(draw.currentX - draw.startX) + 1,
    h: Math.abs(draw.currentY - draw.startY) + 1,
  }
}

export function Grid({
  house,
  tool,
  selection,
  onSelect,
  onAddObject,
  onAddRoom,
  onAddPerson,
  onMoveObject,
  onMovePerson,
  onInteract,
  onOpenPerson,
}: {
  house: HouseState
  tool: Tool
  selection: Selection
  onSelect: (selection: Selection) => void
  onAddObject: (type: FurnitureType, x: number, y: number) => void
  onAddRoom: (x: number, y: number, w: number, h: number) => void
  onAddPerson: (x: number, y: number) => void
  onMoveObject: (id: string, x: number, y: number) => void
  onMovePerson: (id: string, x: number, y: number) => void
  onInteract: (id: string, action: string) => void
  onOpenPerson: (id: string) => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } })
  const panRef = useRef<{
    startX: number
    startY: number
    origX: number
    origY: number
  } | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const drawRef = useRef<DrawState | null>(null)
  const centeredRef = useRef(false)

  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [draw, setDraw] = useState<DrawState | null>(null)
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 })

  useEffect(() => {
    cameraRef.current = { zoom, pan }
  }, [zoom, pan])

  useEffect(() => {
    const element = stageRef.current
    if (!element) return
    const update = (): void => {
      setStageSize({ w: element.clientWidth, h: element.clientHeight })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const bounds = useMemo(() => boundsOf(house), [house])

  useEffect(() => {
    if (!stageSize.w || !stageSize.h || !bounds) return
    if (centeredRef.current) return

    const pad = 48
    const worldW = Math.max(1, (bounds.maxX - bounds.minX) * CELL)
    const worldH = Math.max(1, (bounds.maxY - bounds.minY) * CELL)
    const fit = Math.min(
      (stageSize.w - pad * 2) / worldW,
      (stageSize.h - pad * 2) / worldH,
    )
    const nextZoom = Math.min(1.2, Math.max(0.3, fit))
    const cx = ((bounds.minX + bounds.maxX) / 2) * CELL
    const cy = ((bounds.minY + bounds.maxY) / 2) * CELL
    const nextPan = {
      x: stageSize.w / 2 - cx * nextZoom,
      y: stageSize.h / 2 - cy * nextZoom,
    }
    cameraRef.current = { zoom: nextZoom, pan: nextPan }
    setZoom(nextZoom)
    setPan(nextPan)
    centeredRef.current = true
  }, [stageSize, bounds])

  useEffect(() => {
    const element = stageRef.current
    if (!element) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      const current = cameraRef.current
      const factor = event.deltaY < 0 ? 1.1 : 0.9
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.zoom * factor))
      const mx = event.clientX - rect.left
      const my = event.clientY - rect.top
      const wx = (mx - current.pan.x) / current.zoom
      const wy = (my - current.pan.y) / current.zoom
      const nextPan = {
        x: mx - wx * nextZoom,
        y: my - wy * nextZoom,
      }
      cameraRef.current = { zoom: nextZoom, pan: nextPan }
      setZoom(nextZoom)
      setPan(nextPan)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  const cellAt = (clientX: number, clientY: number): Cell => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    const worldX = (clientX - rect.left - pan.x) / zoom
    const worldY = (clientY - rect.top - pan.y) / zoom
    return { x: Math.floor(worldX / CELL), y: Math.floor(worldY / CELL) }
  }

  const finishDrag = (): void => {
    const current = dragRef.current
    dragRef.current = null
    setDrag(null)
    if (!current) return
    if (!current.moved) {
      if (current.kind === 'person') onOpenPerson(current.id)
      return
    }
    if (!current.valid) return
    if (current.kind === 'furniture') onMoveObject(current.id, current.x, current.y)
    else onMovePerson(current.id, current.x, current.y)
  }

  const finishDraw = (): void => {
    const current = drawRef.current
    drawRef.current = null
    setDraw(null)
    if (!current) return
    const rect = drawBounds(current)
    if (rect.w >= 2 && rect.h >= 2) onAddRoom(rect.x, rect.y, rect.w, rect.h)
  }

  const startObjectDrag = (
    event: React.PointerEvent,
    kind: 'furniture' | 'person',
    item: HouseObject | Person,
    color: string,
  ): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    const cell = cellAt(event.clientX, event.clientY)
    const width = kind === 'furniture' ? (item as HouseObject).w : 1
    const height = kind === 'furniture' ? (item as HouseObject).h : 1
    onSelect({ kind, id: item.id })
    dragRef.current = {
      kind,
      id: item.id,
      offsetX: cell.x - item.x,
      offsetY: cell.y - item.y,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      captured: false,
      x: item.x,
      y: item.y,
      w: width,
      h: height,
      valid: true,
      color,
    }
    setDrag(dragRef.current)
  }

  const stageClass = [
    'canvas-stage',
    tool ? 'tool-active' : '',
    panning ? 'panning' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      ref={stageRef}
      className={stageClass}
      onPointerDownCapture={(event) => {
        if (event.button !== 1) return
        event.preventDefault()
        event.stopPropagation()
        panRef.current = {
          startX: event.clientX,
          startY: event.clientY,
          origX: pan.x,
          origY: pan.y,
        }
        setPanning(true)
        stageRef.current?.setPointerCapture(event.pointerId)
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        if (event.target !== event.currentTarget) return
        const cell = cellAt(event.clientX, event.clientY)
        if (tool === 'room') {
          drawRef.current = {
            startX: cell.x,
            startY: cell.y,
            currentX: cell.x,
            currentY: cell.y,
          }
          setDraw(drawRef.current)
          onSelect(null)
          stageRef.current?.setPointerCapture(event.pointerId)
          return
        }
        if (tool === 'person') {
          onAddPerson(cell.x, cell.y)
          return
        }
        if (tool) {
          onAddObject(tool, cell.x, cell.y)
          return
        }
        onSelect(null)
      }}
      onPointerMove={(event) => {
        const cell = cellAt(event.clientX, event.clientY)

        if (panRef.current) {
          const current = panRef.current
          setPan({
            x: current.origX + (event.clientX - current.startX),
            y: current.origY + (event.clientY - current.startY),
          })
          return
        }

        if (drawRef.current) {
          const next = {
            ...drawRef.current,
            currentX: cell.x,
            currentY: cell.y,
          }
          drawRef.current = next
          setDraw(next)
          return
        }

        const current = dragRef.current
        if (!current) return
        if (
          Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 3
        ) {
          current.moved = true
          if (!current.captured) {
            current.captured = true
            stageRef.current?.setPointerCapture(event.pointerId)
          }
        }
        const x = cell.x - current.offsetX
        const y = cell.y - current.offsetY
        const valid =
          current.kind === 'furniture'
            ? placementError(house, x, y, current.w, current.h, current.id) === null
            : true
        current.x = x
        current.y = y
        current.valid = valid
        setDrag({ ...current })
      }}
      onPointerUp={() => {
        if (panRef.current) {
          panRef.current = null
          setPanning(false)
          return
        }
        if (drawRef.current) {
          finishDraw()
          return
        }
        finishDrag()
      }}
      onPointerCancel={() => {
        panRef.current = null
        drawRef.current = null
        dragRef.current = null
        setPanning(false)
        setDraw(null)
        setDrag(null)
      }}
      onAuxClick={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        className="grid-background"
        style={{
          backgroundSize: `${CELL * zoom}px ${CELL * zoom}px, ${CELL * zoom}px ${CELL * zoom}px, ${CELL * 5 * zoom}px ${CELL * 5 * zoom}px, ${CELL * 5 * zoom}px ${CELL * 5 * zoom}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px`,
        }}
      />

      <div
        className="world"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {house.rooms.map((room) => (
          <div
            key={room.id}
            className={`room ${
              selection?.kind === 'room' && selection.id === room.id ? 'selected' : ''
            }`}
            style={{
              left: room.x * CELL,
              top: room.y * CELL,
              width: room.w * CELL,
              height: room.h * CELL,
              background: room.color,
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return
              event.stopPropagation()
              const cell = cellAt(event.clientX, event.clientY)
              if (tool === 'person') {
                onAddPerson(cell.x, cell.y)
                return
              }
              if (tool && tool !== 'room') {
                onAddObject(tool, cell.x, cell.y)
                return
              }
              onSelect({ kind: 'room', id: room.id })
            }}
          >
            <span className="room-name">{room.name}</span>
          </div>
        ))}

        {house.objects.map((object) => {
          const def = getFurnitureDef(object.type)
          if (!def) return null
          const active = Object.values(object.state).some((value) => value === true)
          const dragging = drag?.kind === 'furniture' && drag.id === object.id
          const showLabel = object.w * CELL >= 42 && object.h * CELL >= 30
          return (
            <div
              key={object.id}
              className={`furniture ${
                selection?.kind === 'furniture' && selection.id === object.id
                  ? 'selected'
                  : ''
              } ${dragging ? 'dragging' : ''}`}
              style={{
                left: object.x * CELL,
                top: object.y * CELL,
                width: object.w * CELL,
                height: object.h * CELL,
                background: def.color,
                color: def.ink,
              }}
              onPointerDown={(event) => startObjectDrag(event, 'furniture', object, def.color)}
              onDoubleClick={(event) => {
                event.stopPropagation()
                const action = def.actions[0]
                if (action) onInteract(object.id, action.id)
              }}
            >
              <div className="furniture-inner">
                <FurnitureIcon type={object.type} size={18} />
                {showLabel ? <span className="furniture-label">{def.label}</span> : null}
              </div>
              {active ? <span className="furniture-active" /> : null}
            </div>
          )
        })}

        {house.people.map((person) => (
          <div
            key={person.id}
            className={`person ${
              selection?.kind === 'person' && selection.id === person.id ? 'selected' : ''
            } ${drag?.kind === 'person' && drag.id === person.id ? 'dragging' : ''} ${
              person.suspended ? 'suspended' : ''
            }`}
            style={{
              left: person.x * CELL,
              top: person.y * CELL,
              width: CELL,
              height: CELL,
              transition:
                activityOf(person.activity) === 'interacting'
                  ? 'none'
                  : undefined,
            }}
            onPointerDown={(event) => startObjectDrag(event, 'person', person, person.color)}
          >
            <span className="person-marker" style={{ background: person.color }}>
              {person.name.slice(0, 2)}
            </span>
            <span className="person-name">{person.name}</span>
            <span className={`person-activity ${personStatus(person).key}`}>
              {personStatus(person).label}
            </span>
          </div>
        ))}

        {drag ? (
          drag.kind === 'furniture' ? (
            <div
              className={`drag-ghost ${drag.valid ? 'valid' : 'invalid'}`}
              style={{
                left: drag.x * CELL,
                top: drag.y * CELL,
                width: drag.w * CELL,
                height: drag.h * CELL,
              }}
            />
          ) : (
            <div
              className={`drag-ghost person ${drag.valid ? 'valid' : 'invalid'}`}
              style={{
                left: drag.x * CELL,
                top: drag.y * CELL,
                width: CELL,
                height: CELL,
              }}
            >
              <span className="drag-person-dot" style={{ background: drag.color }} />
            </div>
          )
        ) : null}

        {draw
          ? (() => {
              const rect = drawBounds(draw)
              const error = roomError(house, rect.x, rect.y, rect.w, rect.h)
              return (
                <div
                  className={`draw-ghost ${error ? 'invalid' : ''}`}
                  style={{
                    left: rect.x * CELL,
                    top: rect.y * CELL,
                    width: rect.w * CELL,
                    height: rect.h * CELL,
                    background: ROOM_COLORS[0]?.value ?? '#e8d6c5',
                  }}
                />
              )
            })()
          : null}
      </div>
    </div>
  )
}
