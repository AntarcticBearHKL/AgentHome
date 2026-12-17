import type { HouseConfig, Persona, WorldView } from '../kernel/types'
import { houseDescription } from './perception'
import { eventLines, type EventId } from './events'
import { relationOf, schoolStartLine, workStartFor, workStartLine } from './personas'

export function systemPrompt(
  config: HouseConfig, person: Persona, hawthorne = false, seed = config.seed,
  event?: EventId,
): string {  const others = config.people.filter((p) => p.id !== person.id)
  const parts = others.map((o) => `${o.name} (${o.age}, ${relationOf(person, o)})`)
  const household = parts.length
    ? `You live with ${parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`}.`
    : 'You live alone.'
  const studentLine = schoolStartLine(person.age)
  const job = person.employment === 'student'
    ? (studentLine ?? 'You are a student.')
    : person.employment === 'retired'
      ? 'You are retired.'
      : person.employment === 'unemployed' || person.employment === 'not_working'
        ? 'You are not currently working.'
        : workStartLine(workStartFor(config, person, seed))
  const lines = [
    `You are ${person.name}, ${person.age}. ${household}`,
    job,
    ...eventLines(event, config.date),
    'You are going about an ordinary day in your own home. You can only act through the tools.',
    'Every time you wake up, end with `do`, `plan` or `go_out`.',
    'Your home:',
    houseDescription(worldView(config), person.id),
    'Walking between rooms takes time: one minute for each room you cross. The bathroom can only be used by one person at a time.',
    'Machines must be loaded before they can run. Dishes and clothes are used up and must be washed. Food runs out unless someone shops.',
    'Every tool call requires a short `intent` saying why you are doing it.',
    'Do not invent objects, rooms or people. If a tool returns a refusal, read it and choose another action.',
  ]
  if (hawthorne) lines.push('This research is about household electricity use.')
  return lines.join('\n')
}

function worldView(config: HouseConfig): WorldView {
  return {
    minute: 0, date: config.date,
    people: config.people.map((p) => ({
      ...p,
      roomId: config.bedrooms?.[p.id] ?? config.positions?.[p.id] ?? config.rooms[0]?.id ?? 'hall',
      x: 0, y: 0, awake: false, away: false, hunger: 3, tiredness: 6,
    })),
    rooms: config.rooms, doors: config.doors, objects: config.objects,
    stocks: config.stocks, bedrooms: config.bedrooms,
  }
}

export const ACTIVITY_ENUM = [
  'sleep', 'personal_care', 'eat', 'cook', 'kitchen_cleanup', 'laundry',
  'cleaning', 'exercise_or_hobby', 'watch_tv', 'screen_leisure', 'read_or_rest',
  'socialise_at_home', 'childcare', 'work_or_study_at_home', 'out', 'other',
]

export function userPrompt(memory: string, perception: string): string {
  return `[memory]\n${memory}\n\n[now]\n${perception}`
}

/** Words that only exist in the data pipeline and must never reach a model. */
export const DATA_FIELD_WORDS = [
  'respondent', 'member', 'household id', 'case id', 'persona', 'diary',
  'split', 'weight', 'trcodep', 'atus', 'refit', 'casas', 'lcl',
]
