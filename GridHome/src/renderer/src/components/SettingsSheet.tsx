import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { PublicSettings, ReasoningEffort } from '@shared/types'

export function SettingsSheet({
  open,
  settings,
  onClose,
  onSaved,
}: {
  open: boolean
  settings: PublicSettings | null
  onClose: () => void
  onSaved: (settings: PublicSettings) => void
}) {
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState<ReasoningEffort>('low')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || !settings) return
    setBaseUrl(settings.baseUrl)
    setModel(settings.model)
    setEffort(settings.reasoningEffort)
    setError('')
  }, [open, settings])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open || !settings) return null

  const save = async (): Promise<void> => {
    try {
      const next = await window.grid.settingsSave({
        baseUrl,
        model,
        reasoningEffort: effort,
      })
      onSaved(next)
      onClose()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError))
    }
  }

  const sourceLabel =
    settings.source === 'opencode'
      ? 'OpenCode Go'
      : settings.source === 'settings'
        ? '本地密钥'
        : '—'

  return (
    <div className="sheet-backdrop" onMouseDown={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-label="设置"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="sheet-head">
          <div className="sheet-head-text">
            <span className="sheet-kicker">CONFIG / 01</span>
            <div className="sheet-title">设置</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="sheet-body">
          <section className="sheet-section">
            <div className="sheet-section-head">
              <span className="sheet-section-index">01</span>
              <span className="sheet-section-title">接口</span>
              <span className="sheet-section-en">CONNECTION</span>
            </div>
            <label className="field">
              <span className="field-label">BASE URL</span>
              <input
                className="field-input"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                spellCheck={false}
              />
            </label>
          </section>

          <section className="sheet-section">
            <div className="sheet-section-head">
              <span className="sheet-section-index">02</span>
              <span className="sheet-section-title">模型</span>
              <span className="sheet-section-en">MODEL</span>
            </div>
            <label className="field">
              <span className="field-label">MODEL ID</span>
              <input
                className="field-input"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span className="field-label">REASONING</span>
              <select
                className="field-input"
                value={effort}
                onChange={(event) => setEffort(event.target.value as ReasoningEffort)}
              >
                <option value="low">low</option>
                <option value="high">high</option>
                <option value="max">max</option>
              </select>
            </label>
          </section>

          <section className="sheet-section">
            <div className="sheet-section-head">
              <span className="sheet-section-index">03</span>
              <span className="sheet-section-title">凭据</span>
              <span className="sheet-section-en">CREDENTIAL</span>
            </div>
            <div className="field">
              <span className="field-label">ACTIVE SOURCE</span>
              <div className="source-row">
                <span className={`field-dot ${settings.source === 'none' ? 'off' : ''}`} />
                <span>{sourceLabel}</span>
              </div>
            </div>
          </section>

          {error ? <div className="sheet-error">{error}</div> : null}

          <button type="button" className="sheet-save" onClick={() => void save()}>
            保存设置
          </button>
        </div>
      </div>
    </div>
  )
}
