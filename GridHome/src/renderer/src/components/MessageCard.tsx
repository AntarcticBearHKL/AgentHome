import type { ReactNode } from 'react'
import type { ChatUsage } from '@shared/types'

export type CardKind =
  | 'agent'
  | 'thinking'
  | 'process'
  | 'tool-call'
  | 'tool-result'
  | 'tool-error'

export function compactTokens(value: unknown): string {
  const number = Number(value) || 0
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`
  if (number >= 1000) return `${(number / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(number)
}

export function usageText(usage?: ChatUsage | null): string {
  if (!usage) return ''
  return `${compactTokens(usage.inputTokens)}/${compactTokens(usage.outputTokens)}`
}

export function formatDuration(ms: unknown): string {
  const value = Number(ms)
  if (!Number.isFinite(value) || value < 0) return ''
  if (value < 1000) return `${Math.round(value)}ms`
  if (value < 60_000) return `${(value / 1000).toFixed(1)}s`
  const minutes = Math.floor(value / 60_000)
  const seconds = Math.round((value % 60_000) / 1000)
  return `${minutes}m${String(seconds).padStart(2, '0')}s`
}

export function MessageCard({
  title,
  meta,
  timing,
  usage,
  badge,
  preview,
  expanded,
  onToggle,
  kind,
  primary = false,
  process = false,
  streaming = false,
  children,
}: {
  title?: string
  meta?: string
  timing?: string
  usage?: ChatUsage | null
  badge?: { text: string; error?: boolean } | null
  preview?: string
  expanded: boolean
  onToggle: () => void
  kind: CardKind
  primary?: boolean
  process?: boolean
  streaming?: boolean
  children?: ReactNode
}) {
  const className = [
    'msg-card',
    expanded ? 'open' : '',
    primary ? 'primary' : '',
    process ? 'process' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className={className}
      role="button"
      tabIndex={0}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onToggle()
        }
      }}
    >
      <div className="msg-head">
        <span className={`msg-dot ${kind}`} />
        {title ? <span className={`msg-title ${kind}`}>{title}</span> : null}
        {meta ? <span className="msg-meta">{meta}</span> : <span className="msg-spacer" />}
        {timing ? <span className="msg-timing">{timing}</span> : null}
        {usage ? <span className="msg-usage">{usageText(usage)}</span> : null}
        {badge ? (
          <span className={`msg-badge ${badge.error ? 'error' : 'ok'}`}>{badge.text}</span>
        ) : null}
      </div>

      {!expanded && preview ? <div className="msg-preview">{preview}</div> : null}

      {expanded ? (
        <div className="msg-body">
          {children}
          {streaming ? <span className="stream-cursor">▍</span> : null}
        </div>
      ) : null}
    </div>
  )
}
