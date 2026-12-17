import { describe, expect, it } from 'vitest'
import { isQuotaError } from './exp'

describe('runner quota failover', () => {
  it('recognises provider replies that mean the quota is used up', () => {
    expect(isQuotaError('model request failed (429) {"error":"rate limited"}')).toBe(true)
    expect(isQuotaError('model request failed (402) payment required')).toBe(true)
    expect(isQuotaError('Monthly usage limit reached for this key')).toBe(true)
    expect(isQuotaError('quota exceeded')).toBe(true)
  })
  it('does not treat other failures as quota', () => {
    expect(isQuotaError('model request failed (400) bad tool schema')).toBe(false)
    expect(isQuotaError('Energy-blind audit blocked the call: electricity')).toBe(false)
    expect(isQuotaError('timed out after 120 minutes')).toBe(false)
  })
})
