import { app, BrowserWindow, ipcMain, Menu, screen, session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { SettingsStore } from './settings'
import { HouseStore } from './house-store'
import { OpenCodeCredentialStore } from './opencode-credentials'
import { PersonChatStore } from './person-chats'
import { ClockStore } from './clock'
import { WindowStateStore, type WindowBounds } from './window-state'
import { findPerson, settlePerson } from '../shared/house'
import { executeTool } from './tools'
import { personToolInfo } from './person-tools'
import { runAgent } from './agent'
import type { AgentRequest, SettingsPatch, SimTime } from '../shared/types'
import type { ExperimentResults, ExperimentStatus, ResearchBatch, ResearchEval, ResearchRun } from '../shared/research'
import { demoHouse } from '../kernel/catalog'
import { ScriptPolicy } from '../kernel/scriptPolicy'
import { TraceLibrary } from '../kernel/power'
import { runDay } from '../kernel/sim'
import { readConfig, readManifest, readEvents, writeRunPackage } from '../kernel/package'
import { validityOf } from '../kernel/validity'
import { validateExperiment, type ExperimentRequest } from '../runs/experiment'
import { LLMController } from '../agents/controller'
import { DeepSeekClient, RecordingClient, readRecordedCalls, writeRecordedCalls, sumUsage } from '../agents/model'
import { generateHousehold, listSources, checkHousehold } from '../runs/households'
import { writePromptSample } from '../runs/prompt_sample'
import { dataFile, experimentsDir, fixture, scratchDir, traceLibraryFile } from '../paths'

app.setName('GridHome')
app.setPath(
  'userData',
  process.env.GRIDHOME_USER_DATA || path.join(app.getPath('appData'), 'GridHome'),
)

const testMode = process.env.GRIDHOME_TEST === '1'
if (!testMode) {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
  }
}

let mainWindow: BrowserWindow | null = null
const personWindows = new Map<string, BrowserWindow>()
const researchPersonWindows = new Map<string, BrowserWindow>()
let settingsStore: SettingsStore | null = null
let houseStore: HouseStore | null = null
let credentials: OpenCodeCredentialStore | null = null
let chats: PersonChatStore | null = null
let clock: ClockStore | null = null
let windowState: WindowStateStore | null = null
let activeController: AbortController | null = null
let lastResearchRun: ResearchRun | null = null

function currentSettings() {
  if (!settingsStore) throw new Error('settings unavailable')
  const base = settingsStore.publicSettings()
  const key = credentials?.getActiveKey() ?? null
  return {
    ...base,
    hasKey: Boolean(key || settingsStore.get().apiKey),
    source: key ? ('opencode' as const) : base.source,
  }
}

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload)
  }
}

function broadcastHouse(): void {
  if (houseStore) broadcast('house:changed', houseStore.get())
}

function routeUrl(route: string): { type: 'url'; url: string } | { type: 'file'; file: string; hash: string } {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (dev) return { type: 'url', url: `${dev}#${route}` }
  return {
    type: 'file',
    file: path.join(__dirname, '../renderer/index.html'),
    hash: route,
  }
}

function loadRoute(window: BrowserWindow, route: string): void {
  const target = routeUrl(route)
  if (target.type === 'url') {
    void window.loadURL(target.url)
  } else {
    void window.loadURL(`${pathToFileURL(target.file).toString()}#${target.hash}`)
  }
}

function visibleOnSomeDisplay(bounds: WindowBounds): boolean {
  const displays = screen.getAllDisplays()
  return displays.some((display) => {
    const area = display.workArea
    return (
      bounds.x < area.x + area.width - 80 &&
      bounds.x + bounds.width > area.x + 80 &&
      bounds.y < area.y + area.height - 80 &&
      bounds.y + bounds.height > area.y + 80
    )
  })
}

function centerOnPrimary(width: number, height: number): { x: number; y: number } {
  const area = screen.getPrimaryDisplay().workArea
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
  }
}

function normalizeBounds(
  saved: WindowBounds | undefined,
  fallbackWidth: number,
  fallbackHeight: number,
  cascade = 0,
): WindowBounds {
  if (saved) {
    const bounds: WindowBounds = {
      ...saved,
      width: Math.max(320, Math.round(saved.width)),
      height: Math.max(240, Math.round(saved.height)),
    }
    if (visibleOnSomeDisplay(bounds)) return bounds
    const center = centerOnPrimary(bounds.width, bounds.height)
    return { ...bounds, ...center }
  }

  if (cascade === 0 && mainWindow) {
    const base = mainWindow.getNormalBounds()
    return {
      x: base.x + 100,
      y: base.y + 80,
      width: fallbackWidth,
      height: fallbackHeight,
    }
  }

  const center = centerOnPrimary(fallbackWidth, fallbackHeight)
  return {
    x: center.x + cascade,
    y: center.y + cascade,
    width: fallbackWidth,
    height: fallbackHeight,
  }
}

function saveWindowBounds(key: string, window: BrowserWindow): void {
  if (!windowState || window.isDestroyed()) return
  const normal = window.getNormalBounds()
  windowState.set(key, {
    x: normal.x,
    y: normal.y,
    width: normal.width,
    height: normal.height,
    maximized: window.isMaximized(),
    zoom: window.webContents.getZoomFactor(),
  })
}

function trackWindow(key: string, window: BrowserWindow): void {
  const save = (): void => saveWindowBounds(key, window)
  window.on('move', save)
  window.on('resize', save)
  window.on('maximize', save)
  window.on('unmaximize', save)
  window.on('close', () => {
    save()
    windowState?.flush()
  })
  window.webContents.on('did-finish-load', () => {
    const saved = windowState?.get(key)
    window.webContents.setZoomFactor(saved?.zoom && saved.zoom > 0.2 ? saved.zoom : 1)
  })
  window.webContents.on('zoom-changed', () => {
    setTimeout(save, 100)
  })
}

function createWindow(options: {
  key: string
  route: string
  title: string
  width: number
  height: number
  minWidth: number
  minHeight: number
  cascade?: number
  onClosed?: () => void
}): BrowserWindow {
  const saved = windowState?.get(options.key)
  const bounds = normalizeBounds(saved, options.width, options.height, options.cascade ?? 0)
  const window = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: options.minWidth,
    minHeight: options.minHeight,
    show: false,
    title: options.title,
    backgroundColor: '#f2efe8',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  })

  window.on('page-title-updated', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://') && !url.startsWith('http://localhost:')) {
      event.preventDefault()
    }
  })

  loadRoute(window, options.route)
  trackWindow(options.key, window)

  window.once('ready-to-show', () => {
    if (bounds.maximized) window.maximize()
    window.show()
  })
  window.on('closed', () => options.onClosed?.())

  return window
}

function createMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus()
    return
  }
  mainWindow = createWindow({
    key: 'main',
    route: '/research',
    title: 'GridHome',
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    onClosed: () => {
      mainWindow = null
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.close()
      }
    },
  })
}

// PROVISIONAL(Q8): legacy furniture/catalog windows are retained for rollback.
function openPersonWindow(personId: string): { ok: boolean; error?: string } {
  if (!houseStore) return { ok: false, error: 'store unavailable' }
  const person = findPerson(houseStore.get(), personId)
  if (!person) return { ok: false, error: '未找到人物' }
  const existing = personWindows.get(personId)
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
    return { ok: true }
  }

  const window = createWindow({
    key: `person:${personId}`,
    route: `/person/${encodeURIComponent(personId)}`,
    title: `${person.name} — GridHome`,
    width: 440,
    height: 640,
    minWidth: 340,
    minHeight: 380,
    cascade: personWindows.size * 28,
    onClosed: () => {
      personWindows.delete(personId)
    },
  })
  personWindows.set(personId, window)
  return { ok: true }
}

function researchTracePath(): string {
  const file = traceLibraryFile()
  return fs.existsSync(file) ? file : ''
}

async function runResearchDay(seed = 20241124, date = '2024-03-11'): Promise<ResearchRun> {
  const config = demoHouse(seed, date)
  const tracePath = researchTracePath()
  const library = tracePath ? TraceLibrary.fromFile(tracePath) : TraceLibrary.empty()
  const result = await runDay(config, new ScriptPolicy(), library)
  const run = toResearchRun(result, config)
  lastResearchRun = run
  return run
}

function toResearchRun(
  result: Awaited<ReturnType<typeof runDay>>,
  config: ReturnType<typeof demoHouse>,
  llm?: ResearchRun['llm'],
): ResearchRun {
  const configOut = JSON.parse(JSON.stringify(config)) as ResearchRun['config']
  configOut.people = config.people.map((p) => {
    const roomId = config.positions?.[p.id] ?? config.rooms[0]?.id ?? 'hall'
    const room = config.rooms.find((r) => r.id === roomId)
    return {
      ...p, roomId,
      x: room ? room.x + room.w / 2 : 0,
      y: room ? room.y + room.h / 2 : 0,
      awake: false, away: false, hunger: 3, tiredness: 6,
    } as unknown as Record<string, unknown>
  })
  configOut.objects = JSON.parse(JSON.stringify(result.objects ?? config.objects)) as ResearchRun['config']['objects']
  configOut.stocks = JSON.parse(JSON.stringify(config.stocks)) as ResearchRun['config']['stocks']
  return {
    manifest: {
      runId: result.manifest.runId, kernelVersion: result.manifest.kernelVersion,
      houseId: result.manifest.houseId, date: result.manifest.date,
      seed: result.manifest.seed, powerHash: result.powerHash,
      conditions: result.manifest.conditions, agentKinds: result.manifest.agentKinds,
    },
    config: configOut,
    events: JSON.parse(JSON.stringify(result.events)) as ResearchRun['events'],
    activity: JSON.parse(JSON.stringify(result.activity)) as ResearchRun['activity'],
    power: result.power,
    totalPower: result.totalPower,
    audit: result.audit,
    validity: validityOf(result),
    llm,
  }
}

async function runResearchLlm(seed = 20241124, date = '2024-03-11'): Promise<ResearchRun> {
  const config = demoHouse(seed, date)
  const tracePath = researchTracePath()
  const library = tracePath ? TraceLibrary.fromFile(tracePath) : TraceLibrary.empty()
  const inner = new DeepSeekClient()
  const recording = new RecordingClient(inner, 'deepseek-v4.1-flash', 0.7)
  const controller = new LLMController(config, recording, { maxCalls: 8 })
  const result = await runDay(config, controller, library)
  const out = scratchDir('f4-live')
  writeRunPackage(out, result, config)
  const run = toResearchRun(result, config, recording.records as unknown as ResearchRun['llm'])
  lastResearchRun = run
  return run
}

async function runResearchConfig(config: ReturnType<typeof demoHouse>, llm = false, seed = config.seed): Promise<ResearchRun> {
  const tracePath = researchTracePath()
  const library = tracePath ? TraceLibrary.fromFile(tracePath) : TraceLibrary.empty()
  const out = scratchDir('home', `${config.houseId}-${Date.now()}`)
  if (!llm) {
    const result = await runDay(config, new ScriptPolicy(), library)
    writeRunPackage(out, result, config)
    writePromptSample(out)
    const run = toResearchRun(result, config)
    lastResearchRun = run
    return run
  }
  const inner = new DeepSeekClient()
  const recording = new RecordingClient(inner, 'deepseek-v4.1-flash', 0.7)
  const controller = new LLMController(config, recording, { maxCalls: 8 })
  const result = await runDay(config, controller, library)
  const usage = sumUsage(recording.records)
  result.audit.allowanceUsd = usage.allowanceUsd
  result.audit.listCostUsd = usage.listCostUsd
  writeRunPackage(out, result, config)
  writeRecordedCalls(path.join(out, 'llm.jsonl'), recording.records)
  writePromptSample(out)
  const run = toResearchRun(result, config, recording.records as unknown as ResearchRun['llm'])
  lastResearchRun = run
  return run
}

function readJsonl<T>(file: string): T[] {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as T)
}

function loadResearchRun(dir: string): ResearchRun {
  const manifest = readManifest(dir)
  const hash = fs.readFileSync(path.join(dir, 'power.hash'), 'utf8').trim()
  const config = readConfig(dir)
  const cfg = JSON.parse(JSON.stringify(config)) as ResearchRun['config']
  cfg.people = (config.people as unknown as Array<Record<string, unknown>>).map((p) => {
    const id = String(p.id)
    const roomId = config.positions?.[id] ?? config.rooms[0]?.id ?? 'hall'
    const room = config.rooms.find((r) => r.id === roomId)
    return {
      ...p, roomId,
      x: room ? room.x + room.w / 2 : 0,
      y: room ? room.y + room.h / 2 : 0,
      awake: false, away: false, hunger: 3, tiredness: 6,
    }
  })
  const activity = readJsonl<ResearchRun['activity'][number]>(path.join(dir, 'activity.jsonl'))
  const audit = JSON.parse(fs.readFileSync(path.join(dir, 'audit.json'), 'utf8'))
  let validity: ResearchRun['validity']
  if (fs.existsSync(path.join(dir, 'validity.json'))) {
    validity = JSON.parse(fs.readFileSync(path.join(dir, 'validity.json'), 'utf8'))
  } else {
    validity = validityOf({
      events: readEvents(dir) as unknown as Parameters<typeof validityOf>[0]['events'],
      activity: activity as unknown as Parameters<typeof validityOf>[0]['activity'],
      audit,
      people: config.people.map((p) => ({
        ...p, roomId: '', x: 0, y: 0, awake: false, away: false, hunger: 0, tiredness: 0,
      })),
    })
  }
  const run: ResearchRun = {
    manifest: {
      runId: manifest.runId, kernelVersion: manifest.kernelVersion,
      houseId: manifest.houseId, date: manifest.date, seed: manifest.seed,
      powerHash: hash, conditions: manifest.conditions, agentKinds: manifest.agentKinds,
    },
    config: cfg,
    events: readEvents(dir) as unknown as ResearchRun['events'],
    activity,
    power: readJsonl(path.join(dir, 'power.jsonl')),
    totalPower: readJsonl(path.join(dir, 'power_total.jsonl')),
    audit,
    validity,
    llm: readJsonl(path.join(dir, 'llm.jsonl')) as ResearchRun['llm'],
  }
  lastResearchRun = run
  return run
}

function expRoot(): string {
  const dir = path.join(experimentsDir(), 'exp')
  return fs.existsSync(dir) ? dir : ''
}

/** View 3: progress of every experiment in the results folder. */
function experimentStatuses(): ExperimentStatus[] {
  const root = expRoot()
  if (!root) return []
  const out: ExperimentStatus[] = []
  for (const id of fs.readdirSync(root).filter((d) => /^E\d$/.test(d)).sort()) {
    const listFile = path.join(root, id, 'jobs.list.json')
    if (!fs.existsSync(listFile)) continue
    const list = JSON.parse(fs.readFileSync(listFile, 'utf8')) as Array<{ id: string; condition: string; houseId: string; date: string }>
    const status = fs.existsSync(path.join(root, id, 'jobs.json'))
      ? JSON.parse(fs.readFileSync(path.join(root, id, 'jobs.json'), 'utf8')) as { failed?: Array<{ id: string }> } : {}
    const failed = new Set((status.failed ?? []).map((f) => f.id))
    const byCond = new Map<string, ExperimentStatus['conditions'][number] & { actions: number; rejections: number }>()
    const cells: ExperimentStatus['cells'] = []
    for (const job of list) {
      const dir = path.join(root, id, 'jobs', job.id)
      const summaryFile = path.join(dir, 'summary.json')
      const c = byCond.get(job.condition) ?? { id: job.condition, total: 0, done: 0, valid: 0, failed: 0, tokens: 0, rejectionRate: null, actions: 0, rejections: 0 }
      c.total += 1
      let state: ExperimentStatus['cells'][number]['state'] = failed.has(job.id) ? 'failed' : 'pending'
      if (fs.existsSync(summaryFile)) {
        const s = JSON.parse(fs.readFileSync(summaryFile, 'utf8')) as { valid?: boolean; tokens?: number }
        c.done += 1
        c.tokens += Number(s.tokens ?? 0)
        if (s.valid) c.valid += 1
        state = s.valid ? 'done' : 'invalid'
        const vfile = path.join(dir, 'validity.json')
        if (fs.existsSync(vfile)) {
          const m = (JSON.parse(fs.readFileSync(vfile, 'utf8')) as { metrics?: { actions?: number; rejections?: number } }).metrics
          c.actions += m?.actions ?? 0
          c.rejections += m?.rejections ?? 0
        }
      }
      if (state === 'failed') c.failed += 1
      byCond.set(job.condition, c)
      cells.push({ id: job.id, condition: job.condition, houseId: job.houseId, date: job.date, state, dir })
    }
    out.push({
      id, total: list.length, cells,
      conditions: [...byCond.values()].map(({ actions, rejections, ...c }) => ({ ...c, rejectionRate: actions ? rejections / actions : null })),
    })
  }
  return out
}

function researchEvalPath(): string {
  const file = dataFile('evals', 'demo_eval.json')
  return fs.existsSync(file) ? file : ''
}

function researchBatchPath(): string {
  const file = scratchDir('p7-demo', 'batch.json')
  return fs.existsSync(file) ? file : ''
}

function defaultLlmRunDir(): string {
  const candidates = [
    fixture('x1b', 'jobs', 'x1-child'),
    fixture('x1b', 'jobs', 'x1-adult'),
    fixture('x1', 'jobs', 'x1-child'),
    fixture('x1', 'jobs', 'x1-adult'),
    scratchDir('f4-live'),
  ]
  return candidates.find((p) => fs.existsSync(p)) ?? ''
}

function openResearchPersonWindow(personId: string): { ok: boolean } {
  const existing = researchPersonWindows.get(personId)
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
    return { ok: true }
  }
  const window = createWindow({
    key: `research-person:${personId}`,
    route: `/research-person/${encodeURIComponent(personId)}`,
    title: 'GridHome — Person',
    width: 620,
    height: 760,
    minWidth: 420,
    minHeight: 420,
    cascade: researchPersonWindows.size * 28,
    onClosed: () => {
      researchPersonWindows.delete(personId)
    },
  })
  researchPersonWindows.set(personId, window)
  return { ok: true }
}

function registerIpc(): void {
  ipcMain.handle('house:get', () => houseStore?.get() ?? null)

  ipcMain.handle('tool:invoke', (_event, payload: { name?: unknown; args?: unknown }) => {
    if (!houseStore) return { ok: false, error: 'store unavailable' }
    const name = typeof payload?.name === 'string' ? payload.name : ''
    const args =
      payload?.args && typeof payload.args === 'object' && !Array.isArray(payload.args)
        ? (payload.args as Record<string, unknown>)
        : {}
    return executeTool(name, args, houseStore)
  })

  ipcMain.handle('agent:send', async (_event, request: AgentRequest) => {
    if (!houseStore || !settingsStore || !credentials || !chats) {
      return { ok: false, error: 'store unavailable' }
    }
    if (activeController) return { ok: false, error: 'busy' }
    if (
      !request ||
      typeof request.turnId !== 'string' ||
      typeof request.personId !== 'string' ||
      typeof request.prompt !== 'string' ||
      !request.simTime ||
      typeof request.simTime.date !== 'string' ||
      typeof request.simTime.minute !== 'number'
    ) {
      return { ok: false, error: 'invalid request' }
    }
    if (!findPerson(houseStore.get(), request.personId)) {
      return { ok: false, error: '未找到人物' }
    }

    const controller = new AbortController()
    activeController = controller
    const history = chats.history(request.personId)
    chats.begin(request.personId, request.turnId, request.prompt)

    const onEvent = (event: unknown): void => {
      chats?.apply(request.personId, event as never)
    }

    try {
      await runAgent(
        { ...request, history },
        houseStore,
        settingsStore,
        credentials,
        controller.signal,
        onEvent as never,
      )
      return { ok: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      chats.apply(request.personId, {
        type: 'error',
        turnId: request.turnId,
        message,
      })
      return { ok: false, error: message }
    } finally {
      houseStore?.mutate((state) => settlePerson(state, request.personId))
      chats.finish(request.personId)
      if (activeController === controller) activeController = null
    }
  })

  ipcMain.handle('agent:cancel', () => {
    activeController?.abort()
    return { ok: true }
  })

  ipcMain.handle('person:chat-get', (_event, personId: string) => {
    return chats?.get(String(personId)) ?? { turns: [], streaming: false }
  })

  ipcMain.handle('sim:get', () => clock?.get() ?? { date: '2026-01-01', minute: 0 })
  ipcMain.handle('sim:set', (_event, time: SimTime) => {
    clock?.set(time)
    broadcast('sim:changed', clock?.get())
    return { ok: true }
  })

  ipcMain.handle('window:open-person', (_event, personId: string) =>
    openPersonWindow(String(personId)),
  )
  ipcMain.handle('window:open-research-person', (_event, personId: string) =>
    openResearchPersonWindow(String(personId)),
  )
  ipcMain.handle('research:start', (_event, payload: { seed?: number; date?: string }) =>
    runResearchDay(payload?.seed ?? 20241124, payload?.date ?? '2024-03-11'),
  )
  ipcMain.handle('research:start-llm', (_event, payload: { seed?: number; date?: string }) =>
    runResearchLlm(payload?.seed ?? 20241124, payload?.date ?? '2024-03-11'),
  )
  ipcMain.handle('household:sources', () => listSources())
  ipcMain.handle('household:generate', (_event, payload: { source: string; id: string; seed?: number }) => {
    const config = generateHousehold(payload.source as never, payload.id, payload.seed ?? 20241124)
    const errors = checkHousehold(config)
    if (errors.length) throw new Error(errors.join('; '))
    return config
  })
  ipcMain.handle('research:start-config', (_event, payload: { config: ReturnType<typeof demoHouse>; llm?: boolean }) =>
    runResearchConfig(payload.config, payload.llm === true),
  )
  ipcMain.handle('research:load', (_event, payload: { dir?: string }) => {
    const dir = payload?.dir?.trim() || defaultLlmRunDir()
    if (!dir) throw new Error('No run directory found.')
    return loadResearchRun(dir)
  })
  ipcMain.handle('research:last', () => lastResearchRun)
  ipcMain.handle('research:eval', (): ResearchEval | null => {
    const file = researchEvalPath()
    return file ? JSON.parse(fs.readFileSync(file, 'utf8')) as ResearchEval : null
  })
  ipcMain.handle('research:experiments', (): ExperimentStatus[] => experimentStatuses())
  ipcMain.handle('research:results', (): ExperimentResults | null => {
    const root = expRoot()
    const file = root ? path.join(root, 'RESULTS.json') : ''
    return file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as ExperimentResults : null
  })
  ipcMain.handle('research:batch', (): ResearchBatch | null => {
    const file = researchBatchPath()
    return file ? JSON.parse(fs.readFileSync(file, 'utf8')) as ResearchBatch : null
  })
  ipcMain.handle('experiment:validate', (_event, req: ExperimentRequest) => validateExperiment(req))

  ipcMain.handle('agent:tools', () => personToolInfo())

  ipcMain.handle('settings:get', () => (settingsStore ? currentSettings() : null))

  ipcMain.handle('settings:save', (_event, patch: SettingsPatch) => {
    if (!settingsStore) throw new Error('settings unavailable')
    settingsStore.update(patch ?? {})
    return currentSettings()
  })

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
  }))
}

app.on('second-instance', () => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
})

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  if (!process.env['ELECTRON_RENDERER_URL']) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'",
          ],
        },
      })
    })
  }

  settingsStore = new SettingsStore()
  credentials = new OpenCodeCredentialStore()
  houseStore = new HouseStore()
  chats = new PersonChatStore()
  clock = new ClockStore()
  windowState = new WindowStateStore()

  houseStore.subscribe((state) => {
    broadcastHouse()
    for (const [personId, window] of personWindows) {
      if (!findPerson(state, personId) && !window.isDestroyed()) window.close()
    }
  })
  chats.subscribe((personId, chat) => {
    broadcast('person:chat', { personId, chat })
  })

  registerIpc()
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  windowState?.flush()
  if (process.platform !== 'darwin') app.quit()
})
