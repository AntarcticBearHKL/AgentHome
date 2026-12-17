/**
 * D-103 external events (X1–X8).  An event is one or two plain-English lines
 * added to the system prompt after the work line; nothing else about the day
 * changes.  The agent decides what the event means for its day.  The text is
 * energy-blind (checked against the audit list in events.test.ts).
 */
export type EventId = 'holiday' | 'holiday_alt' | 'holiday_name_only' | 'holiday_public_only' | 'stayhome' | 'outing' | 'outing_ash' | 'outing_stayhome'

/** X12: every member had outings planned for the day, so an event has something to cancel. */
export const PLANNED_OUTINGS = 'Before today, you had planned to go to the gym and to do the weekly shop at the market at some point today.'

/** X12: the ash day, worded so that only people who are due at work go to work. */
export const ASH_DAY = 'Because of volcanic ash in the air, the authorities have asked people to stay indoors with the windows closed'
  + ' and to avoid walks, outdoor exercise, shopping trips and other unnecessary outings today. Schools are closed.'
  + ' Workplaces are open as usual: anyone who is due at work today should travel there as normal.'

/** UK bank holidays used by X1 (2013). */
export const UK_BANK_HOLIDAYS_2013: Record<string, string> = {
  '2013-03-29': 'Good Friday',
  '2013-04-01': 'Easter Monday',
  '2013-05-06': 'the Early May bank holiday',
  '2013-05-27': 'the Spring bank holiday',
  '2013-08-26': 'the Summer bank holiday',
}

export function eventLines(event: EventId | undefined, date: string): string[] {
  if (!event) return []
  if (event === 'holiday') {
    const name = UK_BANK_HOLIDAYS_2013[date] ?? 'a bank holiday'
    return [`Today is ${name}, a public holiday. Most workplaces and all schools are closed today.`]
  }
  if (event === 'holiday_alt') {
    // X8 wording control: same fact, different words.
    return ['It is a bank holiday today, so there is no work or school.']
  }
  if (event === 'holiday_name_only' || event === 'holiday_public_only') {
    // EX12: the holiday sentence with less information.
    const name = UK_BANK_HOLIDAYS_2013[date]
    if (!name) throw new Error(`No EX1 holiday name for ${date}`)
    return [`Today is ${name}${event === 'holiday_public_only' ? ', a public holiday' : ''}.`]
  }
  if (event === 'outing') return [PLANNED_OUTINGS]
  if (event === 'outing_ash') return [PLANNED_OUTINGS, ASH_DAY]
  if (event === 'outing_stayhome') return [PLANNED_OUTINGS, ...eventLines('stayhome', date)]
  return [
    'Because of a contagious disease outbreak, most employers have asked staff to work from home where they can,'
      + ' schools are teaching online, restaurants and gyms are closed or limited,'
      + ' and people are advised to avoid unnecessary trips and gatherings.',
  ]
}
