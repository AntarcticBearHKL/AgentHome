import type { MemoryStore } from './memory'

/** D-58: the text of the compression call is part of the frozen prompt set. */
export const MEMORY_COMPRESSION_SYSTEM = [
  'You compress a person\'s notes about their own day into 3 to 5 short English sentences.',
  'Keep times, activities and rooms. Do not add advice, motives or anything that is not in the notes.',
].join('\n')

export function compressionMessages(memory: MemoryStore, batchText: string[]): Array<{ role: 'system' | 'user'; content: string }> {
  return [
    { role: 'system', content: MEMORY_COMPRESSION_SYSTEM },
    { role: 'user', content: `Earlier today:\n${batchText.join('\n')}\n\nWrite 3 to 5 short sentences.` },
  ]
}

/** 02 §6.6 / D-101: the one-paragraph yesterday summary made at 04:00 in multi-day runs. */
export const YESTERDAY_SYSTEM = [
  'You summarise a person\'s notes about their own day in one short English paragraph of 3 to 5 sentences.',
  'Keep the main times, activities and rooms, and any chores left undone. Do not add advice, motives or anything that is not in the notes.',
].join('\n')

export function yesterdayMessages(dayText: string): Array<{ role: 'system' | 'user'; content: string }> {
  return [
    { role: 'system', content: YESTERDAY_SYSTEM },
    { role: 'user', content: `Your day:\n${dayText || 'nothing noted.'}\n\nWrite one short paragraph.` },
  ]
}
