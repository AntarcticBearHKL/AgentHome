import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = path.join(project, 'node_modules', 'electron', 'dist', 'electron.exe')
const outDir = path.join(os.tmpdir(), 'gridhome-research-shots')
fs.mkdirSync(outDir, { recursive: true })
const userData = path.join(outDir, 'userdata')
fs.rmSync(userData, { recursive: true, force: true })
fs.mkdirSync(userData, { recursive: true })

const app = await electron.launch({
  executablePath: electronPath,
  args: ['.'],
  cwd: project,
  timeout: 30000,
  env: { ...process.env, GRIDHOME_USER_DATA: userData, GRIDHOME_TEST: '1' },
})
const main = await app.firstWindow()
const errors = []
main.on('pageerror', (e) => errors.push(e.message))
main.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await main.waitForLoadState('domcontentloaded')
await main.waitForSelector('.rh-shell', { timeout: 20000 })
await main.waitForTimeout(1200)
await main.screenshot({ path: path.join(outDir, 'home.png') })
console.log('home title', await main.title())
console.log('home text', (await main.locator('.rh-shell').innerText()).slice(0, 300).replace(/\n/g, ' | '))
const generated = await main.evaluate(async () => {
  const cases = [['ATUS', 'ATUS-20240101240107'], ['REFIT', 'REFIT04'], ['CASAS', 'hh104'], ['LONDON', 'synthetic-1']]
  const out = []
  for (const [source, id] of cases) {
    const config = await window.grid.generateHousehold(source, id, 20241124)
    out.push({ source, id, people: config.people.length, rooms: config.rooms.length })
  }
  let rejected = false
  try { await window.grid.generateHousehold('REFIT', 'REFIT01', 20241124) } catch { rejected = true }
  return { out, rejected }
})
console.log('generated', JSON.stringify(generated))
if (generated.out.length !== 4) errors.push('not all four sources generated')
if (!generated.rejected) errors.push('backend accepted a test-split household')
await main.getByRole('button', { name: /Open LLM run/ }).click()
await main.waitForTimeout(1200)
await main.screenshot({ path: path.join(outDir, 'day.png') })
const ruleLanes = await main.locator('.rh-rule-lane').count()
console.log('rule lanes', ruleLanes)
if (!ruleLanes) errors.push('no rule-person lane in Day view')
const invalid = await main.evaluate(async (dir) => {
  const run = await window.grid.researchLoad(dir)
  return run.validity ? { valid: run.validity.valid, reasons: run.validity.reasons } : null
}, path.join(project, 'fixtures', 'f8-three'))
console.log('f8 validity', JSON.stringify(invalid))
if (!invalid || invalid.valid) errors.push('f8-three was not marked invalid')
await main.evaluate(async (dir) => {
  await window.grid.researchLoad(dir)
}, path.join(project, 'fixtures', 'x1b', 'jobs', 'x1-child'))
console.log('day text', (await main.locator('.rh-shell').innerText()).slice(0, 400).replace(/\n/g, ' | '))
const frameMs = await main.evaluate(async () => {
  const el = document.querySelector('.rh-tl-body')
  if (!el) return -1
  const r = el.getBoundingClientRect()
  const t = performance.now()
  el.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + r.width * 0.4, clientY: r.top + 20, bubbles: true }))
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  return performance.now() - t
})
console.log('playhead frame ms', frameMs)
if (frameMs < 0 || frameMs > 50) errors.push(`playhead update ${frameMs} ms`)
const personButton = main.locator('.rh-person-row').first()
if (await personButton.count()) {
  await personButton.click()
  await main.waitForTimeout(300)
  const btn = main.getByRole('button', { name: /Open person window/ })
  if (await btn.count()) {
    const personPromise = app.waitForEvent('window')
    await btn.click()
    const person = await personPromise
    person.on('pageerror', (e) => errors.push('person: ' + e.message))
    await person.waitForLoadState('domcontentloaded')
    await person.waitForSelector('.rh-person-window', { timeout: 10000 })
    const expand = person.getByRole('button', { name: 'Expand all' })
    if (await expand.count()) await expand.click()
    await person.waitForTimeout(400)
    await person.screenshot({ path: path.join(outDir, 'person.png') })
    console.log('person text', (await person.locator('.rh-person-window').innerText()).slice(0, 500).replace(/\n/g, ' | '))
    const pt = await person.locator('.rh-person-window').innerText()
    if (!pt.includes('Thinking')) {
      errors.push('person window missing Thinking')
    }
  }
}
console.log('errors', errors)
await app.close()
