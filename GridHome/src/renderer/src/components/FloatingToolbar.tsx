import { Armchair, BookOpen, Settings as SettingsIcon } from 'lucide-react'
import { TimeControl } from './TimeControl'

export function FloatingToolbar({
  date,
  minute,
  stepping,
  onDate,
  onMinute,
  onStep,
  onOpenTools,
  onOpenFurniture,
  onOpenSettings,
}: {
  date: string
  minute: number
  stepping: boolean
  onDate: (date: string) => void
  onMinute: (minute: number) => void
  onStep: () => void
  onOpenTools: () => void
  onOpenFurniture: () => void
  onOpenSettings: () => void
}) {
  return (
    <div className="floating-toolbar">
      <TimeControl
        date={date}
        minute={minute}
        stepping={stepping}
        onDate={onDate}
        onMinute={onMinute}
        onStep={onStep}
      />
      <span className="floating-toolbar-sep" />
      <button
        type="button"
        className="icon-btn"
        onClick={onOpenTools}
        aria-label="工具"
        title="工具"
      >
        <BookOpen size={16} />
      </button>
      <button
        type="button"
        className="icon-btn"
        onClick={onOpenFurniture}
        aria-label="家具"
        title="家具"
      >
        <Armchair size={16} />
      </button>
      <button
        type="button"
        className="icon-btn"
        onClick={onOpenSettings}
        aria-label="设置"
        title="设置"
      >
        <SettingsIcon size={16} />
      </button>
    </div>
  )
}
