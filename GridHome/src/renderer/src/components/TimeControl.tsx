import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, Footprints } from 'lucide-react'
import { formatMinute, parseMinute, shortDate } from '../lib/simTime'

export function TimeControl({
  date,
  minute,
  stepping,
  onDate,
  onMinute,
  onStep,
}: {
  date: string
  minute: number
  stepping: boolean
  onDate: (date: string) => void
  onMinute: (minute: number) => void
  onStep: () => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  return (
    <div className="time-control" ref={rootRef}>
      <button
        type="button"
        className="time-display"
        onClick={() => setOpen((value) => !value)}
        aria-label="模拟时间设置"
      >
        <CalendarDays className="time-calendar" size={12} />
        <span className="time-date">{shortDate(date).replace('-', '.')}</span>
        <span className="time-value">{formatMinute(minute)}</span>
        <ChevronDown className="time-chevron" size={11} />
      </button>

      <button
        type="button"
        className="time-step"
        onClick={onStep}
        disabled={stepping}
        aria-label="走一步"
        title="走一步（推进 15 分钟）"
      >
        <Footprints size={15} />
        <span>{stepping ? '行动中' : '走一步'}</span>
      </button>

      {open ? (
        <div className="time-popover">
          <label className="time-field">
            <span className="time-label">日期</span>
            <input
              className="time-input"
              type="date"
              value={date}
              onChange={(event) => {
                if (event.target.value) onDate(event.target.value)
              }}
            />
          </label>
          <label className="time-field">
            <span className="time-label">时间</span>
            <input
              className="time-input"
              type="time"
              value={formatMinute(minute)}
              onChange={(event) => {
                const value = parseMinute(event.target.value)
                if (value !== null) onMinute(value)
              }}
            />
          </label>
          <div className="time-static">
            <span className="time-label">每步推进</span>
            <span>15 min</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
