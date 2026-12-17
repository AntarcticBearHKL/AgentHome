import { useState, type CSSProperties } from 'react'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import type { HouseState, Selection, Tool } from '@shared/types'
import { FURNITURE } from '@shared/catalog'
import { personStatus } from '../lib/personActivity'
import { FurnitureIcon } from './FurnitureIcon'

type PanelKey = 'rooms' | 'people' | 'furniture'

export function Sidebar({
  house,
  tool,
  selection,
  onTool,
  onSelect,
  onOpenPerson,
  style,
}: {
  house: HouseState
  tool: Tool
  selection: Selection
  onTool: (tool: Tool) => void
  onSelect: (selection: Selection) => void
  onOpenPerson: (id: string) => void
  style?: CSSProperties
}) {
  const [collapsed, setCollapsed] = useState<Record<PanelKey, boolean>>({
    rooms: false,
    people: false,
    furniture: false,
  })

  const toggle = (key: PanelKey): void => {
    setCollapsed((current) => ({ ...current, [key]: !current[key] }))
  }

  const title = (key: PanelKey, label: string, count: number, canAdd: boolean) => (
    <div className="side-head">
      <span className="side-index">
        {key === 'rooms' ? '01' : key === 'people' ? '02' : '03'}
      </span>
      <button type="button" className="side-title-btn" onClick={() => toggle(key)}>
        {collapsed[key] ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
        <span className="side-title">{label}</span>
      </button>
      <span className="side-count">{String(count).padStart(2, '0')}</span>
      {canAdd ? (
        <button
          type="button"
          className={`side-add ${tool === (key === 'rooms' ? 'room' : 'person') ? 'active' : ''}`}
          onClick={() => {
            const next = key === 'rooms' ? 'room' : 'person'
            onTool(tool === next ? null : next)
          }}
          aria-label={key === 'rooms' ? '添加房间' : '添加人物'}
        >
          <Plus size={13} />
        </button>
      ) : null}
    </div>
  )

  return (
    <aside className="sidebar" style={style}>
      <section className="side-panel">
        {title('rooms', '房间', house.rooms.length, true)}
        {!collapsed.rooms ? (
          <div className="side-list">
            {house.rooms.map((room) => (
              <button
                key={room.id}
                type="button"
                className={`side-row ${
                  selection?.kind === 'room' && selection.id === room.id ? 'active' : ''
                }`}
                onClick={() => onSelect({ kind: 'room', id: room.id })}
              >
                <span className="side-dot" style={{ background: room.color }} />
                <span className="side-name">{room.name}</span>
              </button>
            ))}
          </div>
        ) : null}
      </section>

      <section className="side-panel">
        {title('people', '人物', house.people.length, true)}
        {!collapsed.people ? (
          <div className="side-list">
            {house.people.map((person) => (
              <button
                key={person.id}
                type="button"
                className={`side-row ${
                  selection?.kind === 'person' && selection.id === person.id ? 'active' : ''
                }`}
                onClick={() => onOpenPerson(person.id)}
              >
                <span className="side-avatar" style={{ background: person.color }}>
                  {person.name.slice(0, 2)}
                </span>
                <span className="side-name">{person.name}</span>
                <span className={`side-status ${personStatus(person).key}`}>
                  {personStatus(person).label}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </section>

      <section className="side-panel">
        {title('furniture', '家具', FURNITURE.length, false)}
        {!collapsed.furniture ? (
          <div className="furniture-grid">
            {FURNITURE.map((item) => (
              <button
                key={item.type}
                type="button"
                className={`furniture-item ${tool === item.type ? 'active' : ''}`}
                onClick={() => onTool(tool === item.type ? null : item.type)}
              >
                <FurnitureIcon type={item.type} size={17} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        ) : null}
      </section>
    </aside>
  )
}
