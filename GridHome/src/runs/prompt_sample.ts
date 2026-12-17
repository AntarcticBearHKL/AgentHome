import fs from 'node:fs'
import path from 'node:path'
import { TOOL_DEFS } from '../agents/tools'
import { assertNoBanned } from '../agents/audit'
import { CONDITION_IDS, flagsFor } from '../agents/conditions'
import { perceptionText } from '../agents/perception'
import { systemPrompt } from '../agents/prompt'
import { createWorld } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { readConfig, readManifest } from '../kernel/package'
import type { RecordedCall } from '../agents/model'

export function readRecords(file: string): RecordedCall[] {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as RecordedCall)
}

/** P4: export the exact system prompt, memory, perception, tools and context. */
export function buildPromptSample(runDir: string): string {
  const config = readConfig(runDir)
  const manifest = readManifest(runDir)
  const records = readRecords(path.join(runDir, 'llm.jsonl'))
  const lines: string[] = [
    `# Prompt sample`,
    '',
    `Run: ${manifest.runId} · ${config.houseId} · ${config.date}`,
    '',
  ]
  const ids = config.people.map((p) => p.id)
  const world = createWorld(config, TraceLibrary.empty())
  const view = {
    minute: 0, date: config.date, people: world.people, rooms: config.rooms,
    doors: config.doors, objects: config.objects, stocks: config.stocks, bedrooms: config.bedrooms,
  }
  lines.push('## Condition system prompts', '')
  for (const condition of CONDITION_IDS) {
    const flags = flagsFor(condition)
    const person = config.people[0]!
    const text = systemPrompt(config, person, flags.hawthorne)
    assertNoBanned(flags.hawthorne ? text.replace('This research is about household electricity use.', '') : text)
    lines.push(`### ${condition}`, '', '```text', text, '```', '')
  }
  lines.push('## Typical perceptions', '')
  const p1 = world.people[0]!
  const away = world.people[1]
  if (away) {
    away.away = true
    away.outSince = 196
    away.outPurpose = 'work'
  }
  const outText = perceptionText(view, p1.id)
  assertNoBanned(outText)
  lines.push('### Someone is out', '', '```text', outText, '```', '')
  if (away) {
    away.away = false
    away.outSince = undefined
    away.outPurpose = undefined
  }
  p1.roomId = 'kitchen'
  const board = world.objects.find((o) => o.type === 'board')
  if (board) board.state.notes = ['buy milk', 'call Sam']
  p1.boardSeen = 0
  const boardText = perceptionText(view, p1.id)
  assertNoBanned(boardText)
  lines.push('### Kitchen with new board notes', '', '```text', boardText, '```', '')
  lines.push('### Plan interrupted', '', '```text',
    'Your plan was interrupted. Steps not done: do(cook)\n' + outText, '```', '')
  for (const id of ids) {
    const person = config.people.find((p) => p.id === id)!
    const kind = manifest.agentKinds?.[id] ?? (person.age >= 12 ? 'llm' : 'rule')
    lines.push(`## ${person.name} (${id}, ${kind})`, '')
    if (kind === 'rule') {
      lines.push('Rule person: no model call.', '')
      continue
    }
    const call = records.find((r) => r.key.startsWith(`${id}:`))
    if (!call) {
      lines.push('No recorded wake-up for this person.', '')
      continue
    }
    const system = call.messages.find((m) => m.role === 'system')
    lines.push('### System prompt', '', '```text', String(system?.content ?? ''), '```', '')
    lines.push('### Wake-up messages', '')
    for (const message of call.messages) {
      lines.push(`- ${message.role}:`, '', '```text', String(message.content ?? ''), '```', '')
    }
    lines.push('### Tools', '', '```json', JSON.stringify(TOOL_DEFS, null, 2), '```', '')
  }
  return lines.join('\n')
}

export function writePromptSample(runDir: string): string {
  const out = path.join(runDir, 'prompt_sample.md')
  fs.writeFileSync(out, buildPromptSample(runDir) + '\n', 'utf8')
  return out
}
