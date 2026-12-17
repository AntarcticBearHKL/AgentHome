import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { demoHouse, stocksFor } from '../kernel/catalog'
import { createWorld, resolveObject, runDay, type RunResult } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { FURNITURE } from '../kernel/catalog'
import type { ObjectState } from '../kernel/types'
import { assertNoBanned } from './audit'
import { LLMController } from './controller'
import { MemoryStore } from './memory'
import { dataFile } from '../paths'
import { applyPersonas, relationOf, sampleWorkStart, workStartFor } from './personas'
import { perceptionText } from './perception'
import { systemPrompt } from './prompt'
import { writeRunPackage } from '../kernel/package'
import { writeRecordedCalls } from './model'
import { buildPromptSample } from '../runs/prompt_sample'
import type { ChatMessage, ChatResponse, ModelClient } from './model'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  calls: ChatMessage[][] = []
  constructor(private replies: ChatResponse[]) {}
  async chat(messages: ChatMessage[]): Promise<ChatResponse> {
    this.calls.push(messages.map((m) => ({ ...m })))
    return this.replies.shift() ?? { content: '', reasoning: '', toolCalls: [] }
  }
}

function reply(...calls: ChatResponse['toolCalls']): ChatResponse {
  return { content: '', reasoning: '', toolCalls: calls }
}

function t(name: string, args: Record<string, unknown>, id = `${name}-x`): ChatResponse['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) }
}

function onePerson(seed = 1) {
  const c = demoHouse(seed)
  c.people = [c.people[0]!]
  c.positions = { p1: 'hall' }
  c.bedrooms = { p1: 'bedroom1' }
  c.stocks = stocksFor(1)
  return c
}

function userText(fake: Fake): string {
  return fake.calls.map((ms) => ms.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n')).join('\n')
}

describe('P1 perception and names', () => {
  it('accepts display name, id spelling and underscored spelling', async () => {
    for (const room of ['Bedroom 1', 'bedroom1', 'bedroom_1']) {
      const c = onePerson(11)
      const fake = new Fake([
        reply(t('go_to', { room, intent: 'go to bed' }, 'a'), t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
      ])
      const run = await runDay(c, new LLMController(c, fake), empty)
      expect(run.events.some((e) => e.type === 'travel_done' && e.payload.roomId === 'bedroom1')).toBe(true)
    }
  })

  it('lists all rooms for an ambiguous room name', async () => {
    const c = onePerson(12)
    const fake = new Fake([
      reply(t('go_to', { room: 'bedroom', intent: 'sleep' }, 'a'), t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const rejection = run.events.find((e) => e.ok === false && e.action === 'go_to')
    expect(String(rejection?.reason)).toBe('There is no room called "bedroom". Rooms: hall, living room, kitchen, bathroom, bedroom 1, bedroom 2.')
  })

  it('shows a Rooms line and exactly one own bedroom, and passes the audit', () => {
    const c = demoHouse(13)
    const world = createWorld(c, empty)
    const view = {
      minute: 0, date: c.date, people: world.people, rooms: c.rooms, doors: c.doors,
      objects: c.objects, stocks: c.stocks, bedrooms: c.bedrooms,
    }
    const text = perceptionText(view, 'p2')
    expect(text).toContain('Rooms: hall, living room, kitchen, bathroom, bedroom 1 (yours), bedroom 2.')
    expect((text.match(/\(yours\)/g) ?? []).length).toBe(1)
    expect(() => assertNoBanned(text)).not.toThrow()
  })

  it('numbers duplicate furniture and resolves the numbered name', () => {
    const c = demoHouse(14)
    c.people = [c.people[0]!]
    c.positions = { p1: 'living' }
    const chair: ObjectState = { id: 'chair2', type: 'chair', roomId: 'living', x: 8, y: 3, w: FURNITURE.chair!.w, h: FURNITURE.chair!.h, state: {} }
    c.objects.push(chair)
    const world = createWorld(c, empty)
    const p1 = world.people[0]!
    expect(resolveObject(world, p1, 'Chair 2').id).toBe('chair2')
    expect(resolveObject(world, p1, 'chair2').id).toBe('chair2')
    expect(resolveObject(world, p1, 'chair').ok).toBe(false)
    const view = { minute: 0, date: c.date, people: world.people, rooms: c.rooms, doors: c.doors, objects: world.objects, stocks: c.stocks, bedrooms: c.bedrooms }
    const text = perceptionText(view, 'p1')
    expect(text).toContain('chair 1')
    expect(text).toContain('chair 2')
  })
})

describe('P2 persona wording', () => {
  it('derives partner and daughter relations from each person', () => {
    const c = applyPersonas(demoHouse(21), 2024)
    const parent = c.people.find((p) => p.role === 'respondent')!
    const otherParent = c.people.find((p) => p.role === 'spouse')!
    const child = c.people.find((p) => p.role === 'child')!
    expect(relationOf(parent, otherParent)).toBe('your partner')
    expect(relationOf(parent, child)).toBe('your daughter')
    const prompt = systemPrompt(c, parent)
    expect(prompt).toContain(`${otherParent.name} (${otherParent.age}, your partner)`)
    expect(prompt).toContain(`${child.name} (${child.age}, your daughter)`)
    expect(prompt).not.toMatch(/\brespondent\b|\bmember\b/i)
  })

  it('is deterministic by seed and changes with the seed', () => {
    const a = applyPersonas(demoHouse(22), 2024)
    const b = applyPersonas(demoHouse(22), 2024)
    const c = applyPersonas(demoHouse(22), 2025)
    expect(a.people.map((p) => p.name)).toEqual(b.people.map((p) => p.name))
    expect(a.people.map((p) => p.name)).not.toEqual(c.people.map((p) => p.name))
    const p = a.people[0]!
    expect(workStartFor(a, p, 2024)).toBe(workStartFor(b, p, 2024))
    expect(sampleWorkStart(1)).toBe(sampleWorkStart(1))
    expect(sampleWorkStart(1)).not.toBe(sampleWorkStart(2))
  })

  it('keeps data-field words out of every message to the model', async () => {
    const c = applyPersonas(demoHouse(23), 2024)
    const fake = new Fake([reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'a'))])
    await runDay(c, new LLMController(c, fake), empty)
    const text = fake.calls.flat().map((m) => String(m.content ?? '')).join('\n')
    for (const word of ['respondent', 'member', 'household id', 'case id', 'persona', 'diary', 'split', 'weight', 'trcodep', 'atus', 'refit', 'casas', 'lcl']) {
      expect(text.toLowerCase()).not.toMatch(new RegExp(`\\b${word}\\b`, 'i'))
    }
  })

  it('reads the work-start distribution, not a single diary', () => {
    const dist = fs.readFileSync(dataFile('work_start_distribution.csv'), 'utf8')
    expect(dist.split(/\r?\n/)[0]).toBe('start_minute,weight,probability')
    expect(dist).not.toContain('case_id')
  })
})

describe('P3 memory format and compression', () => {
  it('writes a start-end entry with the room display name', async () => {
    const c = onePerson(31)
    c.positions = { p1: 'bathroom' }
    const fake = new Fake([
      reply(t('do', { activity: 'personal_care', minutes: 15, intent: 'wash' }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    await runDay(c, new LLMController(c, fake), empty)
    expect(userText(fake)).toContain('04:00–04:15 personal_care (bathroom)')
  })

  it('shows an ongoing activity before the log', () => {
    const m = new MemoryStore()
    m.addCommitment({ minute: 0, activity: 'personal_care', room: 'bathroom', minutes: 30 })
    const prompt = m.prompt('2024-03-11', 10)
    expect(prompt.startsWith('Yesterday:')).toBe(true)
    expect(prompt).toContain('Today so far: Now: personal_care (bathroom) since 04:00')
  })

  it('compresses after 12 entries, records the call and replays offline', async () => {
    let compressionCalls = 0
    class CompressFake implements ModelClient {
      name = 'compress'
      calls: ChatMessage[][] = []
      async chat(messages: ChatMessage[], _tools: unknown, key?: string): Promise<ChatResponse> {
        this.calls.push(messages.map((m) => ({ ...m })))
        if (key?.startsWith('compress:')) {
          compressionCalls += 1
          return { content: 'Earlier the person rested and washed.', reasoning: '', toolCalls: [] }
        }
        return reply(t('do', { activity: 'personal_care', minutes: 10, intent: 'SECRETINTENT' }, 'a'))
      }
    }
    const c = onePerson(32)
    c.positions = { p1: 'bathroom' }
    const fake = new CompressFake()
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(compressionCalls).toBeGreaterThan(0)
    const text = fake.calls.flat().map((m) => String(m.content ?? '')).join('\n')
    expect(text).not.toContain('SECRETINTENT')
    expect(run.audit.bannedHits).toBe(0)

    const { RecordingClient, ReplayClient } = await import('./model')
    const recorded = new RecordingClient(fake as ModelClient, 'fake', 0.7)
    const first = await runDay(c, new LLMController(c, recorded), empty)
    const replay = await runDay(c, new LLMController(c, new ReplayClient(recorded.records)), empty)
    expect(replay.powerHash).toBe(first.powerHash)
  })

  it('exports a prompt sample with one section per person', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridhome-p4-'))
    const c = applyPersonas(demoHouse(33), 2024)
    const fake = new Fake(Array.from({ length: 10 }, () => reply(t('do', { activity: 'sleep', minutes: 120, intent: 'rest' }, 'a'))))
    const { RecordingClient } = await import('./model')
    const rec = new RecordingClient(fake, 'fake', 0.7)
    const run = await runDay(c, new LLMController(c, rec), empty)
    writeRunPackage(dir, run, c)
    writeRecordedCalls(path.join(dir, 'llm.jsonl'), rec.records)
    const sample = buildPromptSample(dir)
    for (const p of c.people) expect(sample).toContain(`## ${p.name} (${p.id},`)
    expect(sample).toContain('### System prompt')
    expect(sample).toContain('### Tools')
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
