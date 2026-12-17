import { useEffect, useRef } from 'react'
import { ArrowUp, Square } from 'lucide-react'

export function Composer({
  value,
  onChange,
  onSend,
  onCancel,
  streaming,
}: {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  onCancel: () => void
  streaming: boolean
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const canSend = value.trim().length > 0 && !streaming

  useEffect(() => {
    const node = inputRef.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${Math.min(node.scrollHeight, 120)}px`
  }, [value])

  return (
    <div className="composer">
      <div className="composer-bar">
        <textarea
          ref={inputRef}
          className="composer-input"
          value={value}
          rows={1}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              if (canSend) onSend()
            }
          }}
        />
        <button
          type="button"
          className={`composer-send ${streaming ? 'stop' : canSend ? 'active' : 'disabled'}`}
          onClick={streaming ? onCancel : onSend}
          disabled={!streaming && !canSend}
          aria-label={streaming ? '停止' : '发送'}
        >
          {streaming ? <Square size={13} fill="currentColor" /> : <ArrowUp size={17} />}
        </button>
      </div>
    </div>
  )
}
