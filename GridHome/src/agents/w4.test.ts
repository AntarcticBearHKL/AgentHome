import { describe, expect, it } from 'vitest'
import { MemoryStore } from './memory'

describe('W4 batch memory compression', () => {
  it('waits for 20 entries, compresses 8 and keeps 12', () => {
    const m = new MemoryStore()
    for (let i = 0; i < 19; i++) {
      m.addCommitment({ minute: i, activity: 'read_or_rest', room: 'living', minutes: 1 })
    }
    expect(m.compressionBatch()).toHaveLength(0)
    m.addCommitment({ minute: 19, activity: 'read_or_rest', room: 'living', minutes: 1 })
    m.finalizeAt(20)
    const first = m.compressionBatch()
    expect(first).toHaveLength(8)
    m.applyCompression(first, 'Earlier summary.')
    expect(m.compressionBatch()).toHaveLength(0)
    for (let i = 0; i < 8; i++) m.addCommitment({ minute: 20 + i, activity: 'read_or_rest', room: 'living', minutes: 1 })
    m.finalizeAt(40)
    expect(m.compressionBatch()).toHaveLength(8)
  })
})
