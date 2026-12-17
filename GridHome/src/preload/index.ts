import { contextBridge, ipcRenderer } from 'electron'
import type {
  AgentRequest,
  AgentToolInfo,
  GridApi,
  HouseState,
  PersonChat,
  SettingsPatch,
  SimTime,
} from '../shared/types'
import type { ExperimentResults, ExperimentStatus, ResearchBatch, ResearchEval, ResearchRun } from '../shared/research'

const api: GridApi = {
  getHouse: () => ipcRenderer.invoke('house:get'),
  onHouse: (callback: (state: HouseState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: HouseState): void =>
      callback(state)
    ipcRenderer.on('house:changed', handler)
    return () => ipcRenderer.removeListener('house:changed', handler)
  },
  invoke: (name, args) => ipcRenderer.invoke('tool:invoke', { name, args }),
  agentSend: (request: AgentRequest) => ipcRenderer.invoke('agent:send', request),
  agentCancel: () => ipcRenderer.invoke('agent:cancel'),
  agentTools: () => ipcRenderer.invoke('agent:tools') as Promise<AgentToolInfo[]>,
  personChatGet: (personId: string) => ipcRenderer.invoke('person:chat-get', personId),
  onPersonChat: (callback: (personId: string, chat: PersonChat) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { personId: string; chat: PersonChat },
    ): void => callback(payload.personId, payload.chat)
    ipcRenderer.on('person:chat', handler)
    return () => ipcRenderer.removeListener('person:chat', handler)
  },
  openPerson: (personId: string) => ipcRenderer.invoke('window:open-person', personId),
  simGet: () => ipcRenderer.invoke('sim:get'),
  simSet: (time: SimTime) => ipcRenderer.invoke('sim:set', time),
  settingsGet: () => ipcRenderer.invoke('settings:get'),
  settingsSave: (patch: SettingsPatch) => ipcRenderer.invoke('settings:save', patch),
  appInfo: () => ipcRenderer.invoke('app:info'),
  researchStart: (seed?: number, date?: string) => ipcRenderer.invoke('research:start', { seed, date }) as Promise<ResearchRun>,
  researchStartLlm: (seed?: number, date?: string) => ipcRenderer.invoke('research:start-llm', { seed, date }) as Promise<ResearchRun>,
  researchStartConfig: (config, llm) => ipcRenderer.invoke('research:start-config', { config, llm }) as Promise<ResearchRun>,
  householdSources: () => ipcRenderer.invoke('household:sources') as Promise<Array<{ source: string; id: string; label: string }>>,
  generateHousehold: (source: string, id: string, seed?: number) => ipcRenderer.invoke('household:generate', { source, id, seed }) as Promise<Record<string, unknown>>,
  researchLoad: (dir?: string) => ipcRenderer.invoke('research:load', { dir }) as Promise<ResearchRun>,
  researchLast: () => ipcRenderer.invoke('research:last') as Promise<ResearchRun | null>,
  researchEval: () => ipcRenderer.invoke('research:eval') as Promise<ResearchEval | null>,
  researchBatch: () => ipcRenderer.invoke('research:batch') as Promise<ResearchBatch | null>,
  researchExperiments: () => ipcRenderer.invoke('research:experiments') as Promise<ExperimentStatus[]>,
  researchResults: () => ipcRenderer.invoke('research:results') as Promise<ExperimentResults | null>,
  validateExperiment: (req) => ipcRenderer.invoke('experiment:validate', req),
  openResearchPerson: (personId: string) => ipcRenderer.invoke('window:open-research-person', personId),
}

contextBridge.exposeInMainWorld('grid', api)
