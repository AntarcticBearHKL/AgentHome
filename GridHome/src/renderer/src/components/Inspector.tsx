import { Moon, Sun, Trash2 } from 'lucide-react'
import type { HouseState, Selection } from '@shared/types'
import { ROOM_COLORS, getFurnitureDef } from '@shared/catalog'
import { FurnitureIcon } from './FurnitureIcon'
import { actionEffect, actionTitle, stateValue } from '../lib/furnitureText'

function NameField({
  value,
  onCommit,
}: {
  value: string
  onCommit: (value: string) => void
}) {
  return (
    <input
      className="inline-input"
      defaultValue={value}
      spellCheck={false}
      onBlur={(event) => onCommit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

export function Inspector({
  house,
  selection,
  onInteract,
  onRemoveFurniture,
  onRemovePerson,
  onRemoveRoom,
  onRenameRoom,
  onColorRoom,
  onRenamePerson,
  onToggleSuspended,
}: {
  house: HouseState
  selection: Selection
  onInteract: (id: string, action: string) => void
  onRemoveFurniture: (id: string) => void
  onRemovePerson: (id: string) => void
  onRemoveRoom: (id: string) => void
  onRenameRoom: (id: string, name: string) => void
  onColorRoom: (id: string, color: string) => void
  onRenamePerson: (id: string, name: string) => void
  onToggleSuspended: (id: string, suspended: boolean) => void
}) {
  if (!selection) return null

  if (selection.kind === 'room') {
    const room = house.rooms.find((item) => item.id === selection.id)
    if (!room) return null
    return (
      <div className="inspector">
        <div className="inspector-identity">
          <span className="room-swatch" style={{ background: room.color }} />
          <NameField
            key={`${room.id}:${room.name}`}
            value={room.name}
            onCommit={(name) => onRenameRoom(room.id, name)}
          />
          <span className="inspector-pos">
            {room.x},{room.y} · {room.w}×{room.h}
          </span>
        </div>
        <div className="inspector-colors">
          {ROOM_COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              className={`color-dot ${room.color === color.value ? 'active' : ''}`}
              style={{ background: color.value }}
              onClick={() => onColorRoom(room.id, color.value)}
              aria-label={color.label}
            />
          ))}
        </div>
        <div className="inspector-spacer" />
        <button
          type="button"
          className="icon-btn danger"
          onClick={() => onRemoveRoom(room.id)}
          aria-label="删除房间"
        >
          <Trash2 size={15} />
        </button>
      </div>
    )
  }

  if (selection.kind === 'person') {
    const person = house.people.find((item) => item.id === selection.id)
    if (!person) return null
    return (
      <div className="inspector">
        <div className="inspector-identity">
          <span className="person-swatch" style={{ background: person.color }}>
            {person.name.slice(0, 2)}
          </span>
          <NameField
            key={`${person.id}:${person.name}`}
            value={person.name}
            onCommit={(name) => onRenamePerson(person.id, name)}
          />
          <span className="inspector-pos">
            {person.x},{person.y}
          </span>
        </div>
        <span className="state-chip">
          <b>状态</b>
          {person.suspended ? '挂起' : '正常'}
        </span>
        <div className="inspector-spacer" />
        <button
          type="button"
          className="action-btn person-suspend-btn"
          onClick={() => onToggleSuspended(person.id, !person.suspended)}
          title={
            person.suspended
              ? '恢复人物，下一步重新参与 Agent 思考'
              : '挂起人物，之后每步跳过 Agent 思考'
          }
        >
          {person.suspended ? <Sun size={13} /> : <Moon size={13} />}
          <span>{person.suspended ? '恢复' : '挂起'}</span>
        </button>
        <button
          type="button"
          className="icon-btn danger"
          onClick={() => onRemovePerson(person.id)}
          aria-label="删除人物"
        >
          <Trash2 size={15} />
        </button>
      </div>
    )
  }

  const object = house.objects.find((item) => item.id === selection.id)
  if (!object) return null
  const def = getFurnitureDef(object.type)
  if (!def) return null

  return (
    <div className="inspector">
      <div className="inspector-identity">
        <FurnitureIcon type={object.type} size={16} />
        <span className="inspector-name">{def.label}</span>
        <span className="inspector-id">{object.id.slice(0, 8)}</span>
        <span className="inspector-pos">
          {object.x},{object.y}
        </span>
      </div>

      <div className="inspector-state">
        {Object.entries(object.state).map(([key, value]) => (
          <span key={key} className="state-chip">
            <b>{key}</b>
            {stateValue(value)}
          </span>
        ))}
        {object.remainingMinutes !== undefined ? (
          <span className="state-chip">
            <b>remaining</b>
            {object.remainingMinutes}m
          </span>
        ) : null}
      </div>

      <div className="inspector-actions">
        <span className="inspector-actions-label">互动</span>
        {def.actions.map((action) => (
          <button
            key={action.id}
            type="button"
            className="action-btn action-btn-interaction"
            onClick={() => onInteract(object.id, action.id)}
            title={actionTitle(action)}
          >
            <span className="action-btn-label">{action.label}</span>
            <span className="action-btn-meta">
              {action.id} · {actionEffect(action)}
            </span>
          </button>
        ))}
      </div>

      <button
        type="button"
        className="icon-btn danger"
        onClick={() => onRemoveFurniture(object.id)}
        aria-label="删除家具"
      >
        <Trash2 size={15} />
      </button>
    </div>
  )
}
