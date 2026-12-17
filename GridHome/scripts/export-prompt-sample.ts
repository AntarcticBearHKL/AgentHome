import fs from 'node:fs'
import { writePromptSample } from '../src/runs/prompt_sample'

const dir = process.argv[2]
if (!dir) {
  console.error('usage: tsx scripts/export-prompt-sample.ts <run-dir>')
  process.exitCode = 2
} else if (!fs.existsSync(dir)) {
  console.error(`no such run: ${dir}`)
  process.exitCode = 2
} else {
  console.log(writePromptSample(dir))
}
