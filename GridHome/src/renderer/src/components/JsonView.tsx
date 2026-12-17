import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

function isContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return Boolean(value) && typeof value === 'object'
}

function valueText(value: unknown): string {
  if (typeof value === 'string') {
    const text = JSON.stringify(value)
    return text.length > 600 ? `${text.slice(0, 599)}…` : text
  }
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  return String(value)
}

function valueClass(value: unknown): string {
  if (typeof value === 'string') return 'json-string'
  if (typeof value === 'number') return 'json-number'
  if (typeof value === 'boolean') return 'json-boolean'
  return 'json-null'
}

function JsonNode({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const [open, setOpen] = useState(depth < 2)
  const container = isContainer(value)

  if (!container) {
    return (
      <div className="json-row">
        {name !== undefined ? <span className="json-key">{name}: </span> : null}
        <span className={`json-value ${valueClass(value)}`}>{valueText(value)}</span>
      </div>
    )
  }

  const entries = Array.isArray(value)
    ? value.map((item, index) => [String(index), item] as const)
    : Object.entries(value)
  const openChar = Array.isArray(value) ? '[' : '{'
  const closeChar = Array.isArray(value) ? ']' : '}'

  return (
    <div className="json-node">
      <button
        type="button"
        className="json-row json-toggle"
        onClick={(event) => {
          event.stopPropagation()
          setOpen((current) => !current)
        }}
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        {name !== undefined ? <span className="json-key">{name}: </span> : null}
        <span className="json-bracket">{openChar}</span>
        {!open ? (
          <>
            <span className="json-count">
              {entries.length} {Array.isArray(value) ? 'items' : 'keys'}
            </span>
            <span className="json-bracket">{closeChar}</span>
          </>
        ) : null}
      </button>

      {open ? (
        <div className="json-children">
          {entries.map(([key, item]) => (
            <JsonNode key={key} name={key} value={item} depth={depth + 1} />
          ))}
          <span className="json-bracket json-close">{closeChar}</span>
        </div>
      ) : null}
    </div>
  )
}

export function JsonView({ value }: { value: unknown }) {
  return (
    <div className="json-view" onClick={(event) => event.stopPropagation()}>
      <JsonNode value={value} depth={0} />
    </div>
  )
}
