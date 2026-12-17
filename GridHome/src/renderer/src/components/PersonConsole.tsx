import { useEffect, useRef, useState } from 'react'
import type { AgentTurn } from '@shared/types'
import { AgentTurnView } from './Chat'
import { Composer } from './Composer'

export function PersonConsole({
  turns,
  streaming,
  onSend,
  onCancel,
}: {
  turns: AgentTurn[]
  streaming: boolean
  onSend: (text: string) => void
  onCancel: () => void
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

  const toggleCard = (key: string, defaultOpen: boolean): void => {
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

  const toggleProcess = (turnId: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(turnId)) next.delete(turnId)
      else next.add(turnId)
      return next
    })
  }

  const send = (): void => {
    const text = composerText.trim()
    if (!text || streaming) return
    setComposerText('')
    onSend(text)
  }

  return (
    <div className="person-console">
      <div
        ref={scrollRef}
        className="person-console-scroll"
        onScroll={(event) => {
          const node = event.currentTarget
          nearBottomRef.current =
            node.scrollHeight - node.scrollTop - node.clientHeight < 80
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
        <div className="person-console-tail" />
      </div>
      <Composer
        value={composerText}
        onChange={setComposerText}
        onSend={send}
        onCancel={onCancel}
        streaming={streaming}
      />
    </div>
  )
}
