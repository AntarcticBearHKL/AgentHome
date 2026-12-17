import { describe, expect, it } from 'vitest'
import { demoHouse } from '../kernel/catalog'
import { runDay } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { findBanned } from './audit'
import { eventLines, UK_BANK_HOLIDAYS_2013, type EventId } from './events'
import { DATA_FIELD_WORDS, systemPrompt } from './prompt'
import { LLMController } from './controller'
import { runConditionDay } from './runCondition'
import type { ChatMessage, ChatResponse, ModelClient } from './model'
import { experimentJobs, t1HouseDays, t3Pairs, T2_DATES } from '../runs/experiments'

class Capture implements ModelClient {
  name = 'capture'
  systems: string[] = []
  async chat(messages: ChatMessage[]): Promise<ChatResponse> {
    const sys = messages.find((m) => m.role === 'system')
    if (sys) this.systems.push(String(sys.content))
    return { content: '', reasoning: '', toolCalls: [{ id: 'a', name: 'do', arguments: JSON.stringify({ activity: 'sleep', minutes: 1440, intent: 'rest' }) }] }
  }
}

const EVENTS: EventId[] = ['holiday', 'holiday_alt', 'stayhome', 'outing', 'outing_ash', 'outing_stayhome']

describe('D-103 external events', () => {
  it('event text is energy-blind and has no data-pipeline words', () => {
    for (const e of EVENTS) {
      for (const date of [...Object.keys(UK_BANK_HOLIDAYS_2013), '2024-06-16']) {
        const text = eventLines(e, date).join(' ')
        expect(text.length).toBeGreaterThan(10)
        expect(findBanned(text)).toEqual([])
        for (const w of DATA_FIELD_WORDS) expect(text.toLowerCase()).not.toMatch(new RegExp(`\\b${w}\\b`))
      }
    }
  })

  it('names the holiday by date', () => {
    expect(eventLines('holiday', '2013-05-06')[0]).toContain('Early May bank holiday')
    expect(eventLines(undefined, '2013-05-06')).toEqual([])
  })

  it('the system prompt changes only by the event line', () => {
    const c = demoHouse(7)
    c.date = '2013-05-06'
    const p = c.people[0]!
    const plain = systemPrompt(c, p)
    const hol = systemPrompt(c, p, false, c.seed, 'holiday')
    expect(hol).not.toBe(plain)
    expect(hol.replace(`${eventLines('holiday', c.date)[0]}\n`, '')).toBe(plain)
  })

  it('the controller and runConditionDay pass the event to the model', async () => {
    const c = demoHouse(8)
    c.people = [c.people[0]!]
    const direct = new Capture()
    await runDay(c, new LLMController(c, direct, { event: 'stayhome' }), TraceLibrary.empty())
    expect(direct.systems[0]).toContain('contagious disease outbreak')
    const viaRun = new Capture()
    await runConditionDay(c, 'Ours', viaRun, TraceLibrary.empty(), { event: 'holiday' })
    expect(viaRun.systems[0]).toContain('public holiday')
    const none = new Capture()
    await runConditionDay(c, 'Ours', none, TraceLibrary.empty())
    expect(none.systems[0]).not.toContain('public holiday')
  })
})

describe('D-103 job lists', () => {
  it('T1 controls are the same weekday a week either side and never a holiday', () => {
    for (const h of t1HouseDays()) {
      const wd = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay()
      for (const d of h.controls) {
        expect(wd(d)).toBe(wd(h.holiday))
        expect(UK_BANK_HOLIDAYS_2013[d]).toBeUndefined()
      }
    }
    const jobs = experimentJobs('T1')
    expect(jobs).toHaveLength(100)
    expect(jobs.filter((j) => j.event === 'holiday')).toHaveLength(25)
    expect(new Set(jobs.map((j) => j.id)).size).toBe(jobs.length)
  })

  it('T2 dates straddle the 2013 clock changes', () => {
    expect(T2_DATES.spring[0]! < '2013-03-31' && T2_DATES.spring[1]! > '2013-03-31').toBe(true)
    expect(T2_DATES.autumn[0]! < '2013-10-27' && T2_DATES.autumn[1]! > '2013-10-27').toBe(true)
    expect(experimentJobs('T2')).toHaveLength(80)
  })

  it('T3 pairs a dull and a bright weekday in the same month', () => {
    const pairs = t3Pairs()
    expect(pairs.length).toBe(12)
    for (const p of pairs) {
      expect(Number(p.dull.slice(5, 7))).toBe(p.month)
      expect(Number(p.bright.slice(5, 7))).toBe(p.month)
      expect(p.dull).not.toBe(p.bright)
    }
    expect(experimentJobs('T3')).toHaveLength(48)
  })

  it('T4 pairs every stay-at-home day with the T9 Ours day of the same household', () => {
    const jobs = experimentJobs('T4')
    expect(jobs).toHaveLength(39)
    for (const j of jobs) {
      expect(j.event).toBe('stayhome')
      expect(j.pairOf).toBe(`T9/Ours__${j.houseId}__${j.date}`)
    }
  })

  it('T8: weekday households with an employed adult, each on three days with the same planned outings', () => {
    const jobs = experimentJobs('T8')
    expect(jobs).toHaveLength(72)
    const homes = [...new Set(jobs.map((j) => `${j.houseId}|${j.date}`))]
    expect(homes).toHaveLength(24)
    for (const h of homes) {
      const day = new Date(`${h.split('|')[1]}T00:00:00Z`).getUTCDay()
      expect(day >= 1 && day <= 5).toBe(true)
      expect(jobs.filter((j) => `${j.houseId}|${j.date}` === h).map((j) => j.event).sort()).toEqual(['outing', 'outing_ash', 'outing_stayhome'])
    }
    for (const e of ['outing', 'outing_ash', 'outing_stayhome'] as const) {
      expect(eventLines(e, '2024-05-01')[0]).toContain('planned to go to the gym')
    }
    const ash = eventLines('outing_ash', '2024-05-01').join(' ')
    expect(ash).toContain('Workplaces are open as usual')
    expect(ash).toContain('Schools are closed')
    expect(ash).toContain('anyone who is due at work today should travel there as normal')
    expect(eventLines('outing_stayhome', '2024-05-01')[1]).toBe(eventLines('stayhome', '2024-05-01')[0])
  })

  it('T5 is deterministic and covers three temperatures on all T1 households and the alternative wording', () => {
    const a = experimentJobs('T5')
    expect(a).toEqual(experimentJobs('T5'))
    // runs/temperature_sens: 25 households x 3 temperatures x (holiday, placebo) + 8 alternative-wording days
    expect(a).toHaveLength(158)
    expect(new Set(a.map((j) => j.houseId)).size).toBe(25)
    expect(a.filter((j) => j.event === 'holiday_alt')).toHaveLength(8)
    expect(new Set(a.filter((j) => j.temperature).map((j) => j.temperature))).toEqual(new Set([0.3, 0.7, 1.0]))
    for (const t of [0.3, 0.7, 1.0]) {
      expect(a.filter((j) => j.temperature === t && j.event === 'holiday')).toHaveLength(25)
      expect(a.filter((j) => j.temperature === t && !j.event)).toHaveLength(25)
    }
  })
})
