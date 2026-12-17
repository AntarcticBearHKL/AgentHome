import type { ReactNode } from 'react'

type Variant = 'answer' | 'process' | 'thinking' | 'prompt'

type Piece =
  | { type: 'heading'; lines: string[] }
  | { type: 'paragraph'; lines: string[] }
  | { type: 'list'; ordered: boolean; lines: string[] }

function isHeading(line: string): boolean {
  return (
    /^#{1,6}\s+/.test(line) ||
    /^[一二三四五六七八九十百千零〇]+、/.test(line) ||
    /^（[一二三四五六七八九十百千零〇]+）/.test(line)
  )
}

function headingText(line: string): string {
  return line.replace(/^#{1,6}\s+/, '').trim()
}

function inline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.filter(Boolean).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={index} className="text-inline-code">
          {part.slice(1, -1)}
        </code>
      )
    }
    return part
  })
}

function piecesOf(block: string): Piece[] {
  const pieces: Piece[] = []
  let buffer: string[] = []

  const flush = (): void => {
    if (buffer.length > 0) {
      pieces.push({ type: 'paragraph', lines: buffer })
      buffer = []
    }
  }

  for (const raw of block.split('\n')) {
    const line = raw.trim()
    if (!line) {
      flush()
      continue
    }
    if (isHeading(line)) {
      flush()
      pieces.push({ type: 'heading', lines: [line] })
      continue
    }
    if (/^[-*]\s+/.test(line)) {
      flush()
      const last = pieces[pieces.length - 1]
      if (last?.type === 'list' && !last.ordered) last.lines.push(line)
      else pieces.push({ type: 'list', ordered: false, lines: [line] })
      continue
    }
    if (/^\d+[.)]\s+/.test(line)) {
      flush()
      const last = pieces[pieces.length - 1]
      if (last?.type === 'list' && last.ordered) last.lines.push(line)
      else pieces.push({ type: 'list', ordered: true, lines: [line] })
      continue
    }
    buffer.push(raw)
  }
  flush()
  return pieces
}

export function TextBlocks({ text, variant = 'answer' }: { text: string; variant?: Variant }) {
  const normalized = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
  if (!normalized) return null
  const blocks = normalized.split(/\n{2,}/)

  return (
    <div className={`text-blocks ${variant}`}>
      {blocks.map((raw, blockIndex) => {
        const block = raw.trim()
        if (!block) return null

        if (block.startsWith('```')) {
          const lines = block.split('\n')
          if (lines[0]?.startsWith('```')) lines.shift()
          if (lines[lines.length - 1]?.startsWith('```')) lines.pop()
          return (
            <pre key={`code-${blockIndex}`} className="text-code">
              <code>{lines.join('\n')}</code>
            </pre>
          )
        }

        const pieces = piecesOf(block)
        return (
          <div key={`block-${blockIndex}`} className="text-block">
            {pieces.map((piece, pieceIndex) => {
              const key = `piece-${blockIndex}-${pieceIndex}`
              if (piece.type === 'heading') {
                return (
                  <div key={key} className="text-heading">
                    {inline(headingText(piece.lines[0] ?? ''))}
                  </div>
                )
              }
              if (piece.type === 'list') {
                const Tag = piece.ordered ? 'ol' : 'ul'
                return (
                  <Tag key={key} className="text-list">
                    {piece.lines.map((line, lineIndex) => (
                      <li key={lineIndex}>
                        {inline(line.replace(piece.ordered ? /^\d+[.)]\s+/ : /^[-*]\s+/, ''))}
                      </li>
                    ))}
                  </Tag>
                )
              }
              return (
                <p key={key} className="text-paragraph">
                  {inline(piece.lines.join('\n'))}
                </p>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
