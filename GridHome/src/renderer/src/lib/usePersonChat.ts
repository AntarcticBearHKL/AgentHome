import { useCallback, useEffect, useState } from 'react'
import type { PersonChat } from '@shared/types'

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function usePersonChat(personId: string) {
  const [chat, setChat] = useState<PersonChat>({ turns: [], streaming: false })

  useEffect(() => {
    let alive = true
    void window.grid.personChatGet(personId).then((snapshot) => {
      if (alive) setChat(snapshot)
    })
    const off = window.grid.onPersonChat((id, next) => {
      if (id === personId) setChat(next)
    })
    return () => {
      alive = false
      off()
    }
  }, [personId])

  const send = useCallback(
    async (text: string): Promise<{ ok: boolean; error?: string }> => {
      const time = await window.grid.simGet()
      return window.grid.agentSend({
        turnId: makeId(),
        personId,
        prompt: text,
        simTime: time,
      })
    },
    [personId],
  )

  const cancel = useCallback(async (): Promise<void> => {
    await window.grid.agentCancel()
  }, [])

  return { chat, send, cancel }
}
