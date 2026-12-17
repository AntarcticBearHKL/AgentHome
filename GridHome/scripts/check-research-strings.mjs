import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve('src/renderer/src/research')
const files = fs.readdirSync(root).filter((f) => /\.(tsx|ts|css)$/.test(f))
const hits = []
for (const f of files) {
  const text = fs.readFileSync(path.join(root, f), 'utf8')
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (/[\u4e00-\u9fff]/.test(line)) hits.push(`${f}:${i + 1}: ${line.trim()}`)
  }
}
if (hits.length) {
  console.error('Chinese text in research renderer:')
  console.error(hits.join('\n'))
  process.exitCode = 1
} else {
  console.log('research renderer: no Chinese text')
}
