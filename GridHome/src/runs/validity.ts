import fs from 'node:fs'
import path from 'node:path'
import type { ActivityRow, Audit, LoggedEvent } from '../kernel/types'
import { validityOf, type ValidityReport } from '../kernel/validity'
import { readConfig, readEvents, readManifest } from '../kernel/package'

export { validityOf }
export type { ValidityReport }

function jsonl<T>(file: string): T[] {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T)
}

export function validityOfDir(dir: string): ValidityReport {
  const events = readEvents(dir)
  const activity = jsonl<ActivityRow>(path.join(dir, 'activity.jsonl'))
  const audit = JSON.parse(fs.readFileSync(path.join(dir, 'audit.json'), 'utf8')) as Audit
  const manifest = readManifest(dir)
  const config = readConfig(dir)
  const report = validityOf({
    events, activity, audit,
    people: config.people.map((p) => ({ ...p, roomId: '', x: 0, y: 0, awake: false, away: false, hunger: 0, tiredness: 0 })),
  })
  if (manifest.agentKinds) {
    for (const [id, kind] of Object.entries(manifest.agentKinds)) {
      if (kind === 'rule' && !report.metrics.wakesByPerson[id]) {
        // A rule person is allowed to have no model wake-ups.
        continue
      }
    }
  }
  return report
}

export function writeValidityFile(dir: string, report: ValidityReport): string {
  const file = path.join(dir, 'validity.json')
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n', 'utf8')
  return file
}

export function summarizeValidity(report: ValidityReport): string {
  return report.valid ? 'valid' : `invalid: ${report.reasons.join('; ')}`
}
