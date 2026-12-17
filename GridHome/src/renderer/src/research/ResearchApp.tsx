import React, { useEffect, useMemo, useRef, useState } from 'react'
import { RunsView as ExperimentRunsView, ValidateView as ExperimentValidateView } from './ExperimentViews'
import type {
  ResearchActivity, ResearchBatch, ResearchEval, ResearchEvent, ResearchObject, ResearchPerson, ResearchRun,
} from '../../../shared/research'

const ACTIVITY_NAMES: Record<string, string> = {
  A01: 'sleep', A02: 'personal_care', A03: 'eat', A04: 'cook',
  A05: 'kitchen_cleanup', A06: 'laundry', A07: 'cleaning',
  A08: 'exercise_or_hobby', A09: 'watch_tv', A10: 'screen_leisure',
  A11: 'read_or_rest', A12: 'socialise_at_home', A13: 'childcare',
  A14: 'work_or_study_at_home', A15: 'out', A16: 'other',
}

const OBJECT_LABELS: Record<string, string> = {
  fridge: 'Fridge', kettle: 'Kettle', hob: 'Hob', oven: 'Oven', microwave: 'Microwave',
  toaster: 'Toaster', sink: 'Sink', dishwasher: 'Dishwasher', washer: 'Washing machine',
  dryer: 'Tumble dryer', tv: 'TV', computer: 'Computer',
  light: 'Light', shower: 'Shower', hair_dryer: 'Hair dryer', bed: 'Bed', sofa: 'Sofa',
  chair: 'Chair', table: 'Table', desk: 'Desk', toilet: 'Toilet', front_door: 'Front door',
  board: 'Notice board', monitor: 'Display',
}

const POWER_COLORS: Record<string, string> = {
  kettle: '#c9a66b', hob: '#b98b50', oven: '#a97843', microwave: '#d3b17c', toaster: '#c9a66b',
  washer: '#7f9e9a', washer_dryer: '#6f8f8a', dishwasher: '#8ba8a4', dryer: '#6f8f8a',
  fridge: '#9aa7b8', freezer: '#8d9aad', tv: '#a597b3', computer: '#9587a6',
  lighting: '#e3cf8f', hair_dryer: '#6f8f8a', iron: '#7f9e9a', heater: '#b98b50', other: '#cfc8bb',
}

const ACTIVITY_COLORS: Record<string, string> = {
  sleep: '#3d3931', personal_care: '#696255', cook: '#b8834f', kitchen_cleanup: '#c29261',
  laundry: '#a98a63', cleaning: '#8a7255', watch_tv: '#80718f', screen_leisure: '#9484a3',
  read_or_rest: '#a89aad', socialise_at_home: '#b7a9bb', eat: '#6f8f7c', childcare: '#84a08c',
  work_or_study_at_home: '#6d8a75', out: '#b6ae9f', other: '#958d7f', exercise_or_hobby: '#7f8f9c',
}

function clock(minute: number): string {
  const total = (4 * 60 + minute) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function weekday(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()] ?? 'day'
}

function roomName(run: ResearchRun | null, id: string): string {
  return run?.config.rooms.find((r) => r.id === id)?.name ?? id
}

function objectLabel(obj: ResearchObject): string {
  return OBJECT_LABELS[obj.type] ?? obj.type
}

function deviceClassOf(obj: ResearchObject): string {
  if (['fridge', 'freezer'].includes(obj.type)) return obj.type
  return obj.type
}

function powerAt(run: ResearchRun, minute: number): number {
  return run.totalPower[Math.max(0, Math.min(1439, Math.floor(minute)))]?.w ?? 0
}

function powerRowsAt(run: ResearchRun, minute: number): Array<{ deviceId: string; deviceClass: string; w: number }> {
  return run.power.filter((r) => r.minute === Math.floor(minute))
}

function objectAt(run: ResearchRun, id: string): ResearchObject | undefined {
  return run.config.objects.find((o) => o.id === id)
}

function personAt(run: ResearchRun, id: string): ResearchPerson | undefined {
  return (run.config.people as unknown as ResearchPerson[]).find((p) => p.id === id)
}

function latestEvent(run: ResearchRun, predicate: (e: ResearchEvent) => boolean): ResearchEvent | undefined {
  let hit: ResearchEvent | undefined
  for (const e of run.events) if (predicate(e)) hit = e
  return hit
}

function firstEventAfter(run: ResearchRun, minute: number, predicate: (e: ResearchEvent) => boolean): ResearchEvent | undefined {
  return run.events.find((e) => e.t >= minute && predicate(e))
}

function perceptionLine(run: ResearchRun, person: ResearchPerson, minute: number): string {
  const room = roomName(run, person.roomId)
  const here = run.config.objects.filter((o) => o.roomId === person.roomId).map(objectLabel)
  return `It is ${weekday(run.config.date)}, ${clock(minute)}. You are in the ${room}. In the ${room}: ${here.join(', ') || 'nothing much'}.`
}

const GUTTER = 72

function hourLabel(h: number): string {
  return `${String((4 + h) % 24).padStart(2, '0')}:00`
}

function StackedPower({ run, onPick }: { run: ResearchRun; onPick: (deviceId: string) => void }) {
  const W = 1440
  const H = 100
  const classes = useMemo(() => {
    const set = new Set(run.power.map((r) => r.deviceClass))
    return [...set].sort()
  }, [run])
  const layers = useMemo(() => {
    const byMinute: Record<number, Record<string, number>> = {}
    for (const row of run.power) {
      byMinute[row.minute] ??= {}
      byMinute[row.minute]![row.deviceClass] = (byMinute[row.minute]![row.deviceClass] ?? 0) + row.w
    }
    const max = Math.max(1, ...run.totalPower.map((r) => r.w))
    return classes.map((cls) => {
      const top: string[] = []
      const bottom: string[] = []
      for (let m = 0; m < 1440; m++) {
        const y = byMinute[m] ?? {}
        let below = 0
        for (const c of classes) {
          if (c === cls) break
          below += y[c] ?? 0
        }
        const v = y[cls] ?? 0
        bottom.push(`${m},${(H - (below / max) * H).toFixed(2)}`)
        top.push(`${m},${(H - ((below + v) / max) * H).toFixed(2)}`)
      }
      return { cls, d: `M${bottom.join('L')}L${top.reverse().join('L')}Z` }
    })
  }, [run, classes])
  return (
    <svg className="rh-tl-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
      onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        const m = Math.max(0, Math.min(1439, Math.round(((e.clientX - r.left) / r.width) * 1439)))
        const pick = powerRowsAt(run, m).sort((a, b) => b.w - a.w).find((row) => row.w > 0 && objectAt(run, row.deviceId))
        if (pick) onPick(pick.deviceId)
      }}>
      {layers.map((l) => <path key={l.cls} d={l.d} fill={POWER_COLORS[l.cls] ?? '#cfc8bb'} />)}
    </svg>
  )
}

function Timeline({ run, minute, setMinute, onPick }: {
  run: ResearchRun; minute: number; setMinute: (m: number) => void; onPick: (id: string) => void
}) {
  const people = run.config.people as unknown as ResearchPerson[]
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef(false)
  const move = (clientX: number) => {
    const el = track.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setMinute(Math.max(0, Math.min(1439, Math.round(((clientX - r.left) / r.width) * 1440))))
  }
  const wakes = run.events.filter((e) => e.type === 'wake' || e.ok === false)
  const pct = (m: number) => `${(m / 1440) * 100}%`
  return (
    <div className="rh-tl" style={{ ['--gutter' as string]: `${GUTTER}px` }}>
      <div className="rh-tl-row rh-tl-axis">
        <div className="rh-tl-label" />
        <div className="rh-tl-track">
          {Array.from({ length: 13 }, (_, i) => i * 2).map((h) => (
            <span key={h} className="rh-tl-tick" style={{ left: pct(h * 60) }}>{h < 24 ? hourLabel(h) : ''}</span>
          ))}
        </div>
      </div>
      <div className="rh-tl-body"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('.rh-tl-label')) return
          drag.current = true
          move(e.clientX)
        }}
        onPointerMove={(e) => { if (drag.current) move(e.clientX) }}
        onPointerUp={() => { drag.current = false }}
        onPointerLeave={() => { drag.current = false }}>
        <div className="rh-tl-row rh-tl-power">
          <div className="rh-tl-label">&#8856; Power</div>
          <div className="rh-tl-track"><StackedPower run={run} onPick={onPick} /></div>
        </div>
        {people.map((p) => {
          const rule = run.manifest.agentKinds?.[p.id] === 'rule'
          return (
            <div key={p.id} className={`rh-tl-row rh-tl-lane ${rule ? 'rh-rule-lane' : ''}`}>
              <div className="rh-tl-label" title={rule ? 'rule person' : p.name}>{p.name}</div>
              <div className="rh-tl-track">
                <svg className="rh-tl-svg" viewBox="0 0 1440 10" preserveAspectRatio="none">
                  {run.activity.filter((a) => a.personId === p.id).map((a, j) => (
                    <rect key={j} x={a.start} y={0} width={Math.max(1, a.end - a.start)} height={10}
                      fill={a.activity === 'out' ? 'url(#rh-out)' : (ACTIVITY_COLORS[a.activity] ?? '#958d7f')}
                      opacity={rule ? 0.6 : 1} />
                  ))}
                </svg>
              </div>
            </div>
          )
        })}
        <div className="rh-tl-row rh-tl-events">
          <div className="rh-tl-label">Wakes</div>
          <div className="rh-tl-track">
            {wakes.map((e, i) => (
              <i key={i} className={e.ok === false ? 'bad' : ''} style={{ left: pct(e.t) }} />
            ))}
          </div>
        </div>
        <div className="rh-tl-head" ref={track}>
          <div className="rh-tl-playhead" style={{ left: pct(minute) }} />
        </div>
      </div>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
        <defs>
          <pattern id="rh-out" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#f8f5ee" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#b6ae9f" strokeWidth="2" />
          </pattern>
        </defs>
      </svg>
    </div>
  )
}

const ROOM_TINTS: Array<[RegExp, string]> = [
  [/kitchen/i, '#efe7d8'], [/living|lounge|dining/i, '#e8e7dd'], [/bath|toilet|shower/i, '#e2e8e6'],
  [/bed/i, '#ebe5e3'], [/hall|entry/i, '#ebe6dc'],
]
const SHORT_LABELS: Record<string, string> = {
  'Washing machine': 'Washer', 'Notice board': 'Board', 'Hair dryer': 'Hair dryer', 'Front door': 'Door',
  'Tumble dryer': 'Dryer', 'Drying rack': 'Rack', Dishwasher: 'Dishwasher', Microwave: 'Microwave',
}

function roomTint(id: string): string {
  return ROOM_TINTS.find(([re]) => re.test(id))?.[1] ?? '#ebe6dc'
}

/** Font size and text that fit a box of the given width (in grid units). */
function fitLabel(label: string, width: number): { text: string; size: number } {
  const room = Math.max(0.2, width - 0.2)
  for (const text of [label, SHORT_LABELS[label] ?? label]) {
    for (const size of [0.26, 0.22, 0.19]) {
      if (text.length * size * 0.56 <= room) return { text, size }
    }
  }
  const size = 0.19
  const n = Math.max(1, Math.floor(room / (size * 0.56)) - 1)
  const base = SHORT_LABELS[label] ?? label
  return { text: base.length > n ? `${base.slice(0, n)}…` : base, size }
}

function HouseCanvas({ run, minute, selected, onSelect, onDouble }: {
  run: ResearchRun | null; minute: number; selected: string | null
  onSelect: (kind: 'object' | 'person', id: string) => void; onDouble: (id: string) => void
}) {
  const runningIds = useMemo(() => {
    const set = new Set<string>()
    if (!run) return set
    for (const r of run.power) {
      if (r.minute === minute && r.w > 15 && r.deviceClass !== 'fridge' && r.deviceClass !== 'freezer') set.add(r.deviceId)
    }
    return set
  }, [run, minute])
  if (!run) {
    return <div className="rh-canvas-empty"><span>Home</span></div>
  }
  const rooms = run.config.rooms
  const minX = Math.min(...rooms.map((r) => r.x)) - 1
  const minY = Math.min(...rooms.map((r) => r.y)) - 1
  const maxX = Math.max(...rooms.map((r) => r.x + r.w)) + 1
  const maxY = Math.max(...rooms.map((r) => r.y + r.h)) + 1
  const people = run.config.people as unknown as ResearchPerson[]
  const placed = people.map((p) => {
    const active = run.activity.filter((x) => x.personId === p.id && x.start <= minute && x.end > minute).pop()
    const room = active ? rooms.find((r) => r.id === active.roomId) : rooms.find((r) => r.id === p.roomId)
    return { p, active, room }
  })
  const lit = new Set(run.config.objects.filter((o) => o.type === 'light' && runningIds.has(o.id)).map((o) => o.roomId))
  return (
    <svg className="rh-house-svg" viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`}>
      {rooms.map((r) => (
        <rect key={r.id} x={r.x} y={r.y} width={r.w} height={r.h}
          fill={lit.has(r.id) ? '#f3e9c9' : roomTint(r.id)} stroke="#b6ae9f" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      ))}
      {run.config.doors.map((d, i) => (
        <rect key={i} x={d.x - 0.22} y={d.y - 0.22} width={0.44} height={0.44} fill="#f8f5ee"
          stroke="#b6ae9f" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      ))}
      {run.config.objects.filter((o) => o.type !== 'light').map((o) => {
        const label = fitLabel(objectLabel(o), o.w)
        const on = selected === o.id
        const running = runningIds.has(o.id)
        return (
          <g key={o.id} className="rh-obj" onClick={() => onSelect('object', o.id)}>
            <title>{objectLabel(o)}</title>
            <rect x={o.x + 0.08} y={o.y + 0.08} width={Math.max(0.35, o.w - 0.16)} height={Math.max(0.35, o.h - 0.16)}
              fill={on ? '#cf4a2a' : '#f8f5ee'} stroke={on ? '#9e321a' : '#958d7f'} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <text x={o.x + o.w / 2} y={o.y + o.h / 2} fontSize={label.size} textAnchor="middle" dominantBaseline="central"
              fill={on ? '#f8f5ee' : '#4b463c'}>{label.text}</text>
            {running && !on && <circle cx={o.x + o.w - 0.2} cy={o.y + 0.2} r={0.07} fill="#cf4a2a" />}
          </g>
        )
      })}
      {rooms.map((r) => {
        // Put the room name in the first corner not covered by furniture.
        const text = r.name.toUpperCase()
        const w = text.length * 0.26 * 0.62 + 0.3
        const h = 0.5
        const corners = [
          { x: r.x, y: r.y + r.h - h, anchor: 'start' as const },
          { x: r.x + r.w - w, y: r.y + r.h - h, anchor: 'end' as const },
          { x: r.x, y: r.y, anchor: 'start' as const },
          { x: r.x + r.w - w, y: r.y, anchor: 'end' as const },
        ]
        const clear = (c: { x: number; y: number }) => !run.config.objects.some((o) => o.type !== 'light'
          && c.x < o.x + o.w && c.x + w > o.x && c.y < o.y + o.h && c.y + h > o.y)
        const c = corners.find(clear) ?? corners[0]!
        const tx = c.anchor === 'start' ? c.x + 0.22 : r.x + r.w - 0.22
        return (
          <text key={`l-${r.id}`} className="rh-room-label" x={tx} y={c.y + 0.34} fontSize={0.26} textAnchor={c.anchor}
            stroke={roomTint(r.id)} strokeWidth={0.12} paintOrder="stroke">{text}</text>
        )
      })}
      {placed.map(({ p, active, room }) => {
        const mates = placed.filter((q) => q.room?.id === room?.id)
        const k = mates.findIndex((q) => q.p.id === p.id)
        const cx = room ? room.x + room.w / 2 + (k - (mates.length - 1) / 2) * 1.1 : (Number(p.x) || 0)
        const cy = room ? room.y + room.h / 2 : (Number(p.y) || 0)
        const on = selected === p.id
        const away = active?.activity === 'out'
        return (
          <g key={p.id} className="rh-person" opacity={away ? 0.35 : 1}
            onClick={() => onSelect('person', p.id)} onDoubleClick={() => onDouble(p.id)}>
            <circle cx={cx} cy={cy} r={0.3} fill={on ? '#cf4a2a' : '#191712'} />
            <text x={cx} y={cy} fontSize={0.28} textAnchor="middle" dominantBaseline="central" fill="#f8f5ee">{p.name.slice(0, 1)}</text>
            <text x={cx} y={cy + 0.62} fontSize={0.24} textAnchor="middle" fill="#191712"
              stroke={room ? roomTint(room.id) : '#e8e4da'} strokeWidth={0.1} paintOrder="stroke">{p.name}</text>
            {active && (
              <text x={cx} y={cy + 0.9} fontSize={0.19} textAnchor="middle" fill="#6d675a"
                stroke={room ? roomTint(room.id) : '#e8e4da'} strokeWidth={0.08} paintOrder="stroke">
                {active.activity.replace(/_/g, ' ')}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

function Inspector({ run, minute, selected, onOpenPerson }: {
  run: ResearchRun | null; minute: number; selected: { kind: 'object' | 'person'; id: string } | null
  onOpenPerson: (id: string) => void
}) {
  if (!run) return <aside className="rh-inspector"><p className="rh-muted">No run yet.</p></aside>
  if (!selected) {
    const kwh = run.totalPower.reduce((a, r) => a + r.w, 0) / 60000
    const peak = run.totalPower.reduce((a, r) => (r.w > a.w ? r : a), { minute: 0, w: 0 })
    return (
      <aside className="rh-inspector">
        <div className="rh-inspector-title">{run.manifest.houseId}</div>
        <div className="rh-kv"><span>&#8856; Day</span><b>{kwh.toFixed(2)} kWh</b></div>
        <div className="rh-kv"><span>&#8856; Peak</span><b>{peak.w.toFixed(0)} W at {clock(peak.minute)}</b></div>
        <div className="rh-kv"><span>Rejections</span><b>{run.audit.rejections}</b></div>
        <div className="rh-kv"><span>Audit hits</span><b>{run.audit.bannedHits}</b></div>
        <div className="rh-kv"><span>Run</span><b>{run.manifest.runId}</b></div>
      </aside>
    )
  }
  if (selected.kind === 'person') {
    const p = personAt(run, selected.id)
    if (!p) return <aside className="rh-inspector"><p className="rh-muted">Person not found.</p></aside>
    const now = run.activity.filter((a) => a.personId === p.id && a.start <= minute && a.end > minute).pop()
    return (
      <aside className="rh-inspector">
        <div className="rh-inspector-title">{p.name} · {p.age} · {p.role}</div>
        <div className="rh-kv"><span>Now</span><b>{now?.activity ?? 'awake'}</b></div>
        <div className="rh-kv"><span>Room</span><b>{roomName(run, p.roomId)}</b></div>
        <div className="rh-kv"><span>Needs</span><b>hunger {Math.round(p.hunger)} · tiredness {Math.round(p.tiredness)}</b></div>
        <button className="rh-link" onClick={() => onOpenPerson(p.id)}>Open person window</button>
        <div className="rh-sub">Today</div>
        {run.activity.filter((a) => a.personId === p.id).map((a, i) => (
          <div key={i} className="rh-log">{clock(a.start)} {a.activity} · {roomName(run, a.roomId)}</div>
        ))}
      </aside>
    )
  }
  const obj = objectAt(run, selected.id)
  if (!obj) return <aside className="rh-inspector"><p className="rh-muted">Object not found.</p></aside>
  const start = latestEvent(run, (e) => e.type === 'device_start' && e.payload.objectId === obj.id && e.t <= minute)
  const action = latestEvent(run, (e) => e.type === 'action' && e.objectId === obj.id && e.t <= minute)
  const wake = action?.personId ? latestEvent(run, (e) => e.type === 'wake' && e.payload.personId === action.personId && e.t <= minute) : undefined
  const p = action?.personId ? personAt(run, action.personId) : undefined
  const running = start && minute < Number(start.payload.start ?? start.t) + Number(start.payload.durationMin ?? 0)
  return (
    <aside className="rh-inspector">
      <div className="rh-inspector-title">{objectLabel(obj)}</div>
      <div className="rh-kv"><span>Room</span><b>{roomName(run, obj.roomId)}</b></div>
      <div className="rh-kv"><span>Now</span><b>{running ? `${'\u2298'} ${powerRowsAt(run, minute).filter((r) => r.deviceId === obj.id).reduce((a, r) => a + r.w, 0).toFixed(0)} W` : 'idle'}</b></div>
      {start && (
        <div className="rh-chain">
          <div>{'\u2298'} Trace {String(start.payload.traceId ?? 'synthetic')}</div>
          <div>{'\u2191'} {String(start.payload.action ?? 'start')} · {clock(start.t)}</div>
          {action && <div>{'\u2191'} {action.personId} · {action.intent ?? action.action}</div>}
          {wake && <div>{'\u2191'} wake {clock(wake.t)} · {String(wake.payload.reason ?? '')}</div>}
          {p && <div>{'\u2191'} perceived: {perceptionLine(run, p, wake?.t ?? start.t)}</div>}
        </div>
      )}
      {!start && <p className="rh-muted">No device trace before this minute.</p>}
    </aside>
  )
}

function previewFromConfig(raw: Record<string, unknown>): ResearchRun {
  const config = raw as unknown as ResearchRun['config'] & {
    positions?: Record<string, string>; bedrooms?: Record<string, string>
  }
  const people = (config.people as unknown as ResearchPerson[]).map((p) => {
    const roomId = config.positions?.[p.id] ?? config.rooms[0]?.id ?? 'hall'
    const room = config.rooms.find((r) => r.id === roomId)
    return { ...p, roomId, x: room ? room.x + room.w / 2 : 0, y: room ? room.y + room.h / 2 : 0 }
  })
  return {
    manifest: { runId: 'preview', kernelVersion: 'preview', houseId: config.houseId, date: config.date, seed: config.seed, powerHash: '', conditions: 'Ours' },
    config: { ...config, people: people as unknown as Array<Record<string, unknown>> },
    events: [], activity: [], power: [], totalPower: [],
    audit: { bannedHits: 0, rejections: 0, calls: 0, interventions: 0, uncommitted: 0 },
  }
}

function ViewHome({ run, onStart, onStartLlm, onOpenLlm, selected, setSelected, onOpenPerson, onPreview }: {
  run: ResearchRun | null; onStart: () => void; onStartLlm: () => void; onOpenLlm: () => void
  selected: { kind: 'object' | 'person'; id: string } | null
  setSelected: (s: { kind: 'object' | 'person'; id: string } | null) => void
  onOpenPerson: (id: string) => void
  onPreview: (run: ResearchRun | null) => void
}) {
  const [source, setSource] = useState('Manual')
  const [sources, setSources] = useState<Array<{ source: string; id: string; label: string }>>([])
  const [picked, setPicked] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => { void window.grid.householdSources().then(setSources) }, [])
  const options = sources.filter((s) => s.source === source)
  const generate = async () => {
    if (!picked) return
    setMessage('')
    try {
      const config = await window.grid.generateHousehold(source, picked, 20241124)
      onPreview(previewFromConfig(config))
    } catch (err) {
      setMessage(String((err as Error).message ?? err))
    }
  }
  const people = (run?.config.people as unknown as ResearchPerson[]) ?? []
  const objects = run?.config.objects ?? []
  const beds = objects.filter((o) => o.type === 'bed').length * 2
  const errors = run ? (beds < people.length ? 1 : 0) + (run.config.doors.length < 1 ? 1 : 0) : 0
  return (
    <div className="rh-view">
      <aside className="rh-left">
        <div className="rh-side-title">Source</div>
        {['REFIT', 'ATUS', 'CASAS', 'LONDON', 'Manual'].map((s) => (
          <label key={s} className="rh-radio"><input type="radio" checked={source === s}
            onChange={() => { setSource(s); setPicked(''); onPreview(null) }} />{s}</label>
        ))}
        {options.length > 0 && (
          <select className="rh-input" value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Select development household</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        )}
        {options.length > 0 && <button className="rh-btn" onClick={generate} disabled={!picked}>Generate</button>}
        {message && <span className="rh-muted">{message}</span>}
        <div className="rh-side-title">Members <span>{people.length}</span></div>
        {people.map((p) => (
          <button key={p.id} className={`rh-person-row ${selected?.kind === 'person' && selected.id === p.id ? 'on' : ''}`}
            onClick={() => setSelected({ kind: 'person', id: p.id })}>{p.name} <span>{p.age} · {p.role}</span></button>
        ))}
        <div className="rh-side-title">Rooms <span>{run?.config.rooms.length ?? 0}</span></div>
        <div className="rh-side-title">Furniture <span>{objects.length}</span></div>
        <div className="rh-side-title">Stocks</div>
        {run && Object.entries(run.config.stocks).map(([k, v]) => <div key={k} className="rh-kv"><span>{k}</span><b>{v}</b></div>)}
      </aside>
      <div className="rh-canvas">
        <HouseCanvas run={run} minute={0} selected={selected?.id ?? null}
          onSelect={(kind, id) => setSelected({ kind, id })} onDouble={onOpenPerson} />
        <div className="rh-float">
          <span className="rh-muted">{run ? `${run.manifest.houseId} · ${run.config.date}` : 'Manual household'}</span>
          <button className="rh-btn" onClick={() => setSelected(null)}>Check {errors || 'ok'}</button>
          <button className="rh-btn" onClick={onOpenLlm}>Open LLM run</button>
          <button className="rh-btn" onClick={onStartLlm}>Start LLM</button>
          <button className="rh-btn primary" onClick={onStart}>Start</button>
        </div>
      </div>
      <Inspector run={run} minute={0} selected={selected} onOpenPerson={onOpenPerson} />
    </div>
  )
}

function ViewDay({ run, minute, setMinute, selected, setSelected, onOpenPerson, playing, setPlaying, speed, setSpeed }: {
  run: ResearchRun | null; minute: number; setMinute: (m: number) => void
  selected: { kind: 'object' | 'person'; id: string } | null
  setSelected: (s: { kind: 'object' | 'person'; id: string } | null) => void
  onOpenPerson: (id: string) => void
  playing: boolean; setPlaying: (v: boolean) => void; speed: number; setSpeed: (v: number) => void
}) {
  const people = (run?.config.people as unknown as ResearchPerson[]) ?? []
  return (
    <div className="rh-view day">
      <aside className="rh-left">
        <div className="rh-side-title">People</div>
        {people.map((p) => {
          const a = run?.activity.filter((x) => x.personId === p.id && x.start <= minute && x.end > minute).pop()
          const rule = run?.manifest.agentKinds?.[p.id] === 'rule'
          return (
            <button key={p.id} className={`rh-person-row ${rule ? 'rule' : ''} ${selected?.kind === 'person' && selected.id === p.id ? 'on' : ''}`}
              onClick={() => setSelected({ kind: 'person', id: p.id })}>
              <span>{p.name}</span><span>{rule ? 'rule person' : (a?.activity ?? 'awake')}</span>
            </button>
          )
        })}
      </aside>
      <div className="rh-center">
        <div className="rh-canvas day">
          <HouseCanvas run={run} minute={minute} selected={selected?.id ?? null}
            onSelect={(kind, id) => setSelected({ kind, id })} onDouble={onOpenPerson} />
        </div>
        <div className="rh-dock">
          <Timeline run={run ?? { ...emptyRun, totalPower: [] } as ResearchRun} minute={minute} setMinute={setMinute}
            onPick={(id) => setSelected({ kind: 'object', id })} />
          <div className="rh-playbar">
            <button className="rh-btn" onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
            <button className="rh-btn" onClick={() => setSpeed(speed === 60 ? 360 : speed === 360 ? 1 : 60)}>{speed}×</button>
            <span>{weekday(run?.config.date ?? '2024-03-11')} {clock(minute)}</span>
            <span className="rh-muted">{playing ? 'Running · replay' : 'Paused'}</span>
          </div>
        </div>
      </div>
      <Inspector run={run} minute={minute} selected={selected} onOpenPerson={onOpenPerson} />
    </div>
  )
}

const emptyRun = {
  manifest: { runId: '', kernelVersion: '', houseId: '', date: '2024-03-11', seed: 0, powerHash: '', conditions: 'Ours' },
  config: { houseId: '', date: '2024-03-11', timezone: '', seed: 0, rooms: [], doors: [], objects: [], people: [], stocks: {} },
  events: [], activity: [], power: [], totalPower: [],
  audit: { bannedHits: 0, rejections: 0, calls: 0, interventions: 0, uncommitted: 0 },
} as ResearchRun

export default function ResearchApp() {
  const [run, setRun] = useState<ResearchRun | null>(null)
  const [homeRun, setHomeRun] = useState<ResearchRun | null>(null)
  const [view, setView] = useState(1)
  const [minute, setMinute] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(60)
  const [selected, setSelected] = useState<{ kind: 'object' | 'person'; id: string } | null>(null)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    void window.grid.researchLast().then((r) => {
      if (r) setRun(r)
      else void window.grid.researchStart(20241124, '2024-03-11').then(setRun)
    })
  }, [])

  useEffect(() => {
    if (!playing || !run) return
    const timer = window.setInterval(() => {
      setMinute((m) => {
        const next = m + Math.max(1, Math.round(speed / 20))
        if (next >= 1439) { setPlaying(false); return 1439 }
        return next
      })
    }, 120)
    return () => window.clearInterval(timer)
  }, [playing, run, speed])

  const start = async () => {
    if (starting) return
    setStarting(true)
    try {
      const r = homeRun
        ? await window.grid.researchStartConfig(homeRun.config as unknown as Record<string, unknown>)
        : await window.grid.researchStart(20241124, '2024-03-11')
      setRun(r); setHomeRun(null); setMinute(0); setView(2); setPlaying(true)
    } finally { setStarting(false) }
  }
  const startLlm = async () => {
    setStarting(true)
    try {
      const r = homeRun
        ? await window.grid.researchStartConfig(homeRun.config as unknown as Record<string, unknown>, true)
        : await window.grid.researchStartLlm(20241124, '2024-03-11')
      setRun(r); setHomeRun(null); setMinute(0); setView(2); setPlaying(false)
    } finally { setStarting(false) }
  }
  const openLlm = async () => {
    setStarting(true)
    try {
      const r = await window.grid.researchLoad()
      setRun(r); setMinute(0); setView(2); setPlaying(false)
    } finally { setStarting(false) }
  }
  const openPerson = (id: string) => { void window.grid.openResearchPerson(id) }

  return (
    <div className="rh-shell">
      <header className="rh-top">
        <nav className="rh-tabs">
          {[['1', 'Home'], ['2', 'Day'], ['3', 'Runs'], ['4', 'Validate']].map(([n, label], i) => (
            <button key={n} className={view === i + 1 ? 'on' : ''} onClick={() => setView(i + 1)}>
              <b>{n}</b> {label}
            </button>
          ))}
        </nav>
        <div className="rh-house">{run ? `${run.manifest.houseId} · ${weekday(run.config.date)} ${run.config.date}` : 'DEMO-01 · Monday 2024-03-11'}</div>
        <span className={`rh-dot ${playing ? 'busy' : ''}`} title={playing ? 'Running' : 'Idle'} />
      </header>
      {run?.validity && !run.validity.valid && (
        <div className="rh-invalid">Invalid run: {run.validity.reasons.join('; ')}</div>
      )}
      {view === 1 && <ViewHome run={homeRun ?? run} onStart={start} onStartLlm={startLlm} onOpenLlm={openLlm} selected={selected} setSelected={setSelected} onOpenPerson={openPerson} onPreview={setHomeRun} />}
      {view === 2 && <ViewDay run={run} minute={minute} setMinute={setMinute} selected={selected} setSelected={setSelected}
        onOpenPerson={openPerson} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} />}
      {view === 3 && <ExperimentRunsView onOpenRun={(dir) => {
        void window.grid.researchLoad(dir).then((r) => { setRun(r); setMinute(0); setSelected(null); setView(2); setPlaying(false) })
      }} />}
      {view === 4 && <ExperimentValidateView />}
    </div>
  )
}
