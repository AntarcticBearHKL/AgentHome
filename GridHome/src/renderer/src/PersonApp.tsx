import { useMemo } from 'react'
import { Moon, Sun } from 'lucide-react'
import { PersonConsole } from './components/PersonConsole'
import { activityLabel, activityOf } from './lib/personActivity'
import { useHouse } from './lib/useHouse'
import { usePersonChat } from './lib/usePersonChat'

export default function PersonApp({ personId }: { personId: string }) {
  const { house } = useHouse()
  const { chat, send, cancel } = usePersonChat(personId)

  const person = house?.people.find((item) => item.id === personId) ?? null
  const room = useMemo(() => {
    if (!house || !person) return null
    return (
      house.rooms.find(
        (item) =>
          person.x >= item.x &&
          person.x < item.x + item.w &&
          person.y >= item.y &&
          person.y < item.y + item.h,
      ) ?? null
    )
  }, [house, person])

  if (!person) {
    return <div className="person-page" />
  }

  const activity = activityOf(person.activity)
  const suspended = Boolean(person.suspended)
  const stateLabel = chat.streaming
    ? '思考'
    : suspended
      ? '挂起'
      : activityLabel(activity)
  const labelState = chat.streaming
    ? 'live'
    : suspended
      ? 'suspended'
      : activity
  const toggleSuspended = (): void => {
    void window.grid.invoke('update_person', {
      id: person.id,
      suspended: !suspended,
    })
  }

  return (
    <div className="person-page">
      <span className="person-page-rail" style={{ background: person.color }} />
      <header className="person-page-head">
        <span className="person-page-avatar" style={{ background: person.color }}>
          {person.name.slice(0, 2)}
        </span>
        <div className="person-page-id">
          <span className="person-page-kicker">AGENT / PERSON</span>
          <span className="person-page-name">{person.name}</span>
        </div>
        <div className="person-page-loc">
          <span className="person-page-room">{room?.name ?? '—'}</span>
          <span className="person-page-pos">
            X {person.x} / Y {person.y}
          </span>
        </div>
        <div className="person-page-state">
          <span className={`person-page-dot ${labelState}`} />
          <span className={`person-page-state-label ${labelState}`}>
            {stateLabel}
          </span>
        </div>
        <button
          type="button"
          className={`person-page-suspend ${suspended ? 'active' : ''}`}
          onClick={toggleSuspended}
          aria-label={suspended ? '恢复' : '挂起'}
          title={
            suspended
              ? '恢复人物，下一步重新参与 Agent 思考'
              : '挂起人物，之后每步跳过 Agent 思考'
          }
        >
          {suspended ? <Sun size={14} /> : <Moon size={14} />}
        </button>
      </header>
      <PersonConsole
        turns={chat.turns}
        streaming={chat.streaming}
        onSend={(text) => void send(text)}
        onCancel={() => void cancel()}
      />
      {chat.turns.length === 0 ? (
        <span className="person-watermark" aria-hidden="true">
          {person.name}
        </span>
      ) : null}
    </div>
  )
}
