import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { buildPromptSample } from '../runs/prompt_sample'
import { fixture } from '../paths'

describe('C9 condition recheck', () => {
  it('exports the D-79 go_out description in the prompt sample', () => {
    const dir = fixture('x1b', 'jobs', 'x1-child')
    const sample = buildPromptSample(dir)
    expect(sample).toContain('Clock time you will be back')
    expect(sample).not.toContain('Return this many minutes from now.')
  })
})
