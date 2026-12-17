import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { AgentStepView, AgentTurn, ChatUsage, ToolView } from '@shared/types'
import { Composer } from './Composer'
import { JsonView } from './JsonView'
import { MessageCard, formatDuration } from './MessageCard'
import { TextBlocks } from './TextBlocks'

function previewLine(text: string): string {
  const lines = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
  for (const raw of lines) {
    let line = raw.trim()
    if (!line) continue
    if (/^```/.test(line)) continue
    line = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
    if (!line) continue
    return line.length > 80 ? `${line.slice(0, 79)}…` : line
  }
  return ''
}

function previewJson(value: unknown): string {
  try {
    const text = JSON.stringify(value)
    return text.length > 200 ? `${text.slice(0, 199)}…` : text
  } catch {
    return ''
  }
}

function toolName(name: string): string {
  return name
}

function timingText(timing?: AgentTurn['timing']): string {
  if (!timing) return ''
  const parts: string[] = []
  if (Number.isFinite(timing.firstTokenMs)) {
    const value = Number(timing.firstTokenMs)
    parts.push(`首 token ${value < 1000 ? `${Math.round(value)}ms` : `${(value / 1000).toFixed(1)}s`}`)
  }
  if (Number.isFinite(timing.tps)) {
    const value = Number(timing.tps)
    parts.push(`${value >= 100 ? Math.round(value) : value.toFixed(1)} tok/s`)
  }
  return parts.join(' · ')
}

function answerStepIndex(turn: AgentTurn): number {
  for (let index = turn.steps.length - 1; index >= 0; index -= 1) {
    const step = turn.steps[index]
    if (step && step.content.trim() !== '' && step.tools.length === 0) return index
  }
  return -1
}

function processCardCount(step: AgentStepView): number {
  let count = 0
  if (step.reasoning.trim()) count += 1
  if (step.content.trim() && step.tools.length > 0) count += 1
  count += step.tools.length
  return count
}

function ToolCard({
  tool,
  cardKey,
  expanded,
  onToggle,
}: {
  tool: ToolView
  cardKey: string
  expanded: boolean
  onToggle: (key: string) => void
}) {
  const error = tool.ok === false
  const running = tool.pending
  const title = tool.result !== undefined ? '工具返回' : '工具调用'
  const preview = running
    ? `运行中… ${previewLine(previewJson(tool.args))}`
    : tool.result !== undefined
      ? previewLine(previewJson(tool.result))
      : previewLine(previewJson(tool.args))
  const timing = Number.isFinite(tool.durationMs) ? `耗时 ${formatDuration(tool.durationMs)}` : ''

  return (
    <MessageCard
      title={title}
      meta={toolName(tool.name)}
      timing={timing}
      badge={tool.result !== undefined ? { text: tool.ok ? 'ok' : 'error', error } : null}
      preview={preview}
      expanded={expanded}
      onToggle={() => onToggle(cardKey)}
      kind={tool.result !== undefined ? (error ? 'tool-error' : 'tool-result') : 'tool-call'}
      process
    >
      <div className="tool-section">
        <div className="tool-label">调用参数</div>
        <JsonView value={tool.args} />
      </div>
      {tool.result !== undefined ? (
        <div className="tool-section">
          <div className={`tool-label ${error ? 'error' : ''}`}>
            {error ? '返回结果 · 错误' : '返回结果'}
          </div>
          <JsonView value={tool.result} />
        </div>
      ) : (
        <div className="running-text">等待工具返回…</div>
      )}
    </MessageCard>
  )
}

export function AgentTurnView({
  turn,
  opened,
  closed,
  collapsed,
  onToggleCard,
  onToggleProcess,
}: {
  turn: AgentTurn
  opened: Set<string>
  closed: Set<string>
  collapsed: Set<string>
  onToggleCard: (key: string, defaultOpen: boolean) => void
  onToggleProcess: (turnId: string) => void
}) {
  const answerIndex = answerStepIndex(turn)
  const processSteps = turn.steps.filter((step) => step.index !== answerIndex)
  const processCount = processSteps.reduce((sum, step) => sum + processCardCount(step), 0)
  const processKey = `p:${turn.id}`
  const processCollapsed = collapsed.has(processKey)
  const isOpen = (key: string, defaultOpen: boolean): boolean =>
    opened.has(key) ? true : closed.has(key) ? false : defaultOpen

  const answerOpen = isOpen(`a:${turn.id}`, true)
  const answerTiming = timingText(turn.timing)

  return (
    <div className="turn">
      <div className="turn-line" />
      <div className="turn-body">
        <div className="prompt">
          <TextBlocks text={turn.user} variant="prompt" />
        </div>

        {processCount > 0 ? (
          <div className="process-group">
            <button
              type="button"
              className="process-head"
              onClick={() => onToggleProcess(processKey)}
            >
              <span className="process-dot" />
              <span className="process-label">过程</span>
              <span className="process-count">{processCount}</span>
              <span className="process-spacer" />
              {processCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
            {!processCollapsed ? (
              <div className="process-body">
                {processSteps.map((step) => {
                  const cards: React.ReactNode[] = []
                  if (step.reasoning.trim()) {
                    const key = `r:${turn.id}:${step.index}`
                    cards.push(
                      <MessageCard
                        key={key}
                        title="思考"
                        preview={previewLine(step.reasoning)}
                        expanded={isOpen(key, false)}
                        onToggle={() => onToggleCard(key, false)}
                        kind="thinking"
                        process
                        streaming={turn.streaming && step.index === turn.steps.length - 1}
                      >
                        <TextBlocks text={step.reasoning} variant="thinking" />
                      </MessageCard>,
                    )
                  }
                  if (step.content.trim() && step.tools.length > 0) {
                    const key = `c:${turn.id}:${step.index}`
                    cards.push(
                      <MessageCard
                        key={key}
                        title="过程"
                        preview={previewLine(step.content)}
                        expanded={isOpen(key, false)}
                        onToggle={() => onToggleCard(key, false)}
                        kind="process"
                        process
                        streaming={turn.streaming && step.index === turn.steps.length - 1}
                      >
                        <TextBlocks text={step.content} variant="process" />
                      </MessageCard>,
                    )
                  }
                  for (const tool of step.tools) {
                    const key = `t:${turn.id}:${tool.callId}`
                    cards.push(
                      <ToolCard
                        key={key}
                        tool={tool}
                        cardKey={key}
                        expanded={isOpen(key, false)}
                        onToggle={(card) => onToggleCard(card, false)}
                      />,
                    )
                  }
                  return cards.length > 0 ? (
                    <div key={`step-${step.index}`} className="step-block">
                      {cards}
                    </div>
                  ) : null
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {turn.answer.trim() || turn.error ? (
          turn.error ? (
            <MessageCard
              title="错误"
              badge={{ text: 'error', error: true }}
              preview={turn.error}
              expanded={isOpen(`e:${turn.id}`, true)}
              onToggle={() => onToggleCard(`e:${turn.id}`, true)}
              kind="tool-error"
              primary
            >
              <TextBlocks text={turn.error} variant="process" />
            </MessageCard>
          ) : (
            <MessageCard
              title="回答"
              timing={answerTiming}
              usage={turn.usage}
              preview={previewLine(turn.answer)}
              expanded={answerOpen}
              onToggle={() => onToggleCard(`a:${turn.id}`, true)}
              kind="agent"
              primary
              streaming={turn.streaming}
            >
              <TextBlocks text={turn.answer} variant="answer" />
            </MessageCard>
          )
        ) : null}
      </div>
    </div>
  )
}

export function Chat({
  turns,
  streaming,
  model,
  onSend,
  onCancel,
  style,
}: {
  turns: AgentTurn[]
  streaming: boolean
  model: string
  onSend: (text: string) => void
  onCancel: () => void
  style?: CSSProperties
}) {
  const [composerText, setComposerText] = useState('')
  const [opened, setOpened] = useState<Set<string>>(() => new Set())
  const [closed, setClosed] = useState<Set<string>>(() => new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const scrollRef = useRef<HTMLDivElement>(null)
  const nearBottomRef = useRef(true)

  const lastTurn = turns[turns.length - 1]

  useEffect(() => {
    nearBottomRef.current = true
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
    })
  }, [lastTurn?.id])

  useEffect(() => {
    if (!nearBottomRef.current) return
    requestAnimationFrame(() => {
      const node = scrollRef.current
      if (node) node.scrollTop = node.scrollHeight
    })
  }, [turns, streaming])

  const toggleCard = (key: string, defaultOpen: boolean) => {
    const current = opened.has(key) ? true : closed.has(key) ? false : defaultOpen
    if (current) {
      setOpened((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
      setClosed((prev) => new Set(prev).add(key))
    } else {
      setClosed((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
      setOpened((prev) => new Set(prev).add(key))
    }
  }

  const toggleProcess = (turnId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(turnId)) next.delete(turnId)
      else next.add(turnId)
      return next
    })
  }

  const send = () => {
    const text = composerText.trim()
    if (!text || streaming) return
    setComposerText('')
    onSend(text)
  }

  const headerModel = useMemo(() => model || 'deepseek-v4.1-flash', [model])

  return (
    <aside className="chat" style={style}>
      <div className="chat-head">
        <div className="chat-brand">AGENT</div>
        <div className="chat-model">{headerModel}</div>
        <span className={`chat-status ${streaming ? 'live' : ''}`} />
      </div>

      <div
        ref={scrollRef}
        className="chat-scroll"
        onScroll={(event) => {
          const node = event.currentTarget
          nearBottomRef.current =
            node.scrollHeight - node.scrollTop - node.clientHeight < 90
        }}
      >
        {turns.map((turn) => (
          <AgentTurnView
            key={turn.id}
            turn={turn}
            opened={opened}
            closed={closed}
            collapsed={collapsed}
            onToggleCard={toggleCard}
            onToggleProcess={toggleProcess}
          />
        ))}
        <div className="chat-tail" />
      </div>

      <Composer
        value={composerText}
        onChange={setComposerText}
        onSend={send}
        onCancel={onCancel}
        streaming={streaming}
      />
    </aside>
  )
}
