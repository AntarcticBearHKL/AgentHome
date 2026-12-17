import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = process.argv[2]
fs.mkdirSync(out, { recursive: true })
const userData = path.join(out, 'userdata')
fs.rmSync(userData, { recursive: true, force: true })
const app = await electron.launch({ executablePath: path.join(project, 'node_modules', 'electron', 'dist', 'electron.exe'), args: ['.'], cwd: project, env: { ...process.env, GRIDHOME_USER_DATA: userData, GRIDHOME_TEST: '1' } })
const w = await app.firstWindow()
const errors = []
w.on('pageerror', (e) => errors.push(e.message))
await w.waitForSelector('.rh-shell', { timeout: 20000 })
await w.setViewportSize({ width: 1440, height: 900 })
await w.waitForTimeout(800)
for (const [n, name] of [['3', 'runs'], ['4', 'validate'], ['1', 'home']]) {
  await w.locator('.rh-tabs button').nth(Number(n) - 1).click()
  await w.waitForTimeout(1200)
  await w.screenshot({ path: path.join(out, `${name}.png`) })
}
await w.locator('.rh-tabs button').nth(2).click()
await w.waitForTimeout(800)
const cell = w.locator('button.rh-cell.done').first()
if (await cell.count()) {
  await cell.click()
  await w.waitForTimeout(1500)
  await w.screenshot({ path: path.join(out, 'day.png') })
}
console.log('errors', JSON.stringify(errors))
await app.close()
