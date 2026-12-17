import { describe, expect, it } from 'vitest'
import { generateHousehold } from '../runs/households'
import { eventLines } from './events'
import { ATTENTION_LEVEL } from './friction'
import { MONEY_LINE } from './meter'
import type { ChatMessage, ModelClient } from './model'
import { runConditionDay, type MultiDayOptions } from './runCondition'

/** Run the first wakes of a day with a model that only sleeps, and return the prompts it was sent. */
async function prompts(condition: 'M1' | 'P1P', options: MultiDayOptions): Promise<ChatMessage[][]> {
  const config = generateHousehold('LONDON', 't7-1', 20241124, '2013-03-06', 'dev')
  const sent: ChatMessage[][] = []
  const client: ModelClient = {
    name: 'sleeper',
    async chat(messages) {
      sent.push(messages.slice())
      return { content: '', reasoning: '', toolCalls: [{ id: `c${sent.length}`, name: 'do', arguments: '{"activity":"sleep","minutes":240}' }] }
    },
  }
  await runConditionDay(config, condition, client, undefined, options)
  return sent
}

describe('arms of the paper that were first run from patched copies', () => {
  it('EX5 display only: the same prompt without the money sentence', async () => {
    const [full, short] = [await prompts('M1', {}), await prompts('M1', { noMoneyLine: true })]
    expect(full[0]![0]!.content).toContain(MONEY_LINE)
    expect(short[0]![0]!.content).toBe(full[0]![0]!.content!.replace(`\n${MONEY_LINE}`, ''))
  })

  it('EX13: the notice arrives once as a message and the display is read only in the kitchen', async () => {
    const [plain, weak] = [await prompts('P1P', {}), await prompts('P1P', { friction: true })]
    expect(plain[0]![0]!.content).toContain('17:00-20:00')
    expect(weak[0]![0]!.content).not.toContain('17:00-20:00')
    expect(weak[0]![1]!.content).toContain('You just received a text message: "')
    expect(weak.at(-1)![1]!.content).not.toContain('You just received a text message')
    expect(plain[0]![1]!.content).toContain('On the kitchen display:')
    expect(weak[0]![1]!.content).not.toContain('On the kitchen display:')
    const levels = Object.values(ATTENTION_LEVEL)
    for (const level of ['high', 'medium', 'low']) expect(levels.filter((x) => x === level)).toHaveLength(8)
  })

  it('EX12: the holiday sentence with less information', () => {
    expect(eventLines('holiday_name_only', '2013-03-29')).toEqual(['Today is Good Friday.'])
    expect(eventLines('holiday_public_only', '2013-03-29')).toEqual(['Today is Good Friday, a public holiday.'])
    expect(() => eventLines('holiday_name_only', '2013-03-28')).toThrow()
  })
})
