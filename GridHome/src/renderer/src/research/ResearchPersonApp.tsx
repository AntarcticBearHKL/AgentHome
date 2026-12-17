import React, { useEffect, useMemo, useState } from 'react'
import type { ResearchEvent, ResearchPerson, ResearchRun } from '../../../shared/research'

function clock(minute: number): string {
  const total = (4 * 60 + minute) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function roomName(run: ResearchRun, id: string): string {
  return run.config.rooms.find((r) => r.id === id)?.name ?? id
}

function personOf(run: ResearchRun, id: string): ResearchPerson | undefined {
  return (run.config.people as unknown as ResearchPerson[]).find((p) => p.id === id)
}

function actionLabel(e: ResearchEvent): string {
  const payload = e.payload.action as Record<string, unknown> | undefined
  if (payload) {
    const a = payload as { type?: string; id?: string; action?: string; activity?: string; room?: string }
    if (a.type === 'use') return `use(${a.id}, ${a.action})`
    if (a.type === 'go_to') return `go_to(${a.room})`
    if (a.type === 'do') return `do(${a.activity})`
    if (a.type === 'say') return 'say'
    if (a.type === 'go_out') return 'go_out'
  }
  return e.action ?? e.type
}

function Group({ run, wake, events, expanded, toggle }: {
  run: ResearchRun; wake: ResearchEvent; events: ResearchEvent[]; expanded: boolean; toggle: () => void
}) {
  const person = personOf(run, String(wake.payload.personId ?? ''))
  const personId = String(wake.payload.personId ?? '')
  const llmCall = run.llm?.find((c) => c.key.startsWith(`${personId}:${wake.t}:`))
  const lastUser = llmCall?.messages.filter((m) => m.role === 'user').at(-1)
  const perceived = typeof lastUser?.content === 'string'
    ? lastUser.content
    : (person ? `It is ${clock(wake.t)}. You are in the ${roomName(run, person.roomId)}.` : '')
  const thinking = llmCall?.response.reasoning || llmCall?.response.content || ''
  const actions = events.filter((e) => e.type === 'action')
  const commitment = actions.find((e) => {
    const a = e.payload.action as { type?: string } | undefined
    return a?.type === 'do' || a?.type === 'go_out'
  })
  return (
    <section className="rh-wake">
      <button className="rh-wake-head" onClick={toggle}>
        <span>{clock(wake.t)}</span>
        <span>Woke up · cause: {String(wake.payload.reason ?? 'wake')}</span>
        <span>{expanded ? '\u25be' : '\u25b8'}</span>
      </button>
      {expanded && (
        <div className="rh-wake-body">
          <div className="rh-perceived"><b>Perceived</b> {perceived}</div>
          <div className="rh-thinking"><b>Thinking</b> {thinking ? thinking : <span className="rh-muted">-</span>}</div>
          {llmCall && (
            <details className="rh-context">
              <summary>Context ▸</summary>
              <pre>{JSON.stringify(llmCall.messages, null, 2)}</pre>
            </details>
          )}
          {actions.map((e, i) => {
            const a = e.payload.action as { type?: string; intent?: string } | undefined
            const isCommit = a?.type === 'do' || a?.type === 'go_out'
            return (
              <div key={i} className={`rh-tool ${e.ok === false ? 'bad' : ''} ${isCommit ? 'commit' : ''}`}>
                <div className="rh-tool-line">
                  <span>{e.ok === false ? 'x' : 'ok'}</span>
                  <span>{actionLabel(e)}</span>
                  {e.intent && <span className="rh-intent">intent · {e.intent}</span>}
                </div>
                {e.ok === false && <div className="rh-return">returned · {e.reason}</div>}
              </div>
            )
          })}
          {!commitment && actions.length === 0 && <div className="rh-muted">No tool calls recorded.</div>}
        </div>
      )}
    </section>
  )
}

export default function ResearchPersonApp({ personId }: { personId: string }) {
  const [run, setRun] = useState<ResearchRun | null>(null)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  useEffect(() => {
    void window.grid.researchLast().then(setRun)
  }, [])
  const person = run ? personOf(run, personId) : undefined
  const compressions = useMemo(
    () => (run?.llm ?? []).filter((c) => c.key.startsWith(`compress:${personId}:`)),
    [run, personId],
  )
  const dayEnd = run?.events.find((e) => e.type === 'day_end')
  const groups = useMemo(() => {
    if (!run) return []
    const mine = run.events.filter((e) => e.type === 'wake' && e.payload.personId === personId)
    return mine.map((w, i) => {
      const end = mine[i + 1]?.t ?? 1440
      return { wake: w, events: run.events.filter((e) => e.t >= w.t && e.t < end && (e.payload.personId === personId || e.personId === personId)) }
    })
  }, [run, personId])

  if (!run) return <div className="rh-person-window"><p className="rh-muted">No run loaded.</p></div>
  if (!person) return <div className="rh-person-window"><p className="rh-muted">Person not found.</p></div>
  const now = run.activity.filter((a) => a.personId === personId && a.start <= 1439).pop()
  return (
    <div className="rh-person-window">
      <header className="rh-pw-head">
        <div>
          <b>{person.name}</b>
          <span> · {roomName(run, person.roomId)} · {now?.activity ?? 'awake'}</span>
        </div>
        <div className="rh-muted">hunger {Math.round(person.hunger)} · tiredness {Math.round(person.tiredness)}</div>
        <button className="rh-btn" onClick={() => setExpanded(new Set(groups.map((_, i) => i)))}>Expand all</button>
      </header>
      <div className="rh-pw-list">
        {groups.map((g, i) => (
          <Group key={i} run={run} wake={g.wake} events={g.events}
            expanded={expanded.size === 0 ? i === groups.length - 1 : expanded.has(i)}
            toggle={() => setExpanded((s) => {
              const next = new Set(s)
              if (next.has(i)) next.delete(i); else next.add(i)
              return next
            })} />
        ))}
        {groups.length === 0 && <p className="rh-muted">This person has no wake-ups in the current run.</p>}
        {compressions.map((c, i) => (
          <details key={`compress-${i}`} className="rh-compression">
            <summary>Memory compression · {clock(Number(c.key.split(':')[2] ?? 0))}</summary>
            <pre>{JSON.stringify(c.messages, null, 2)}</pre>
            <pre>{String(c.response.content ?? '')}</pre>
          </details>
        ))}
        {dayEnd && <div className="rh-day-end">{clock(dayEnd.t)} · day_end</div>}
      </div>
    </div>
  )
}
