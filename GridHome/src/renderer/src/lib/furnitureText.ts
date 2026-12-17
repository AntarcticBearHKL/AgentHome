import type { FurnitureAction } from '@shared/types'

const STATE_NAMES: Record<string, string> = {
  occupied: '占用',
  open: '打开',
  on: '开启',
  uses: '使用次数',
  running: '运行',
  cycles: '循环次数',
  watered: '浇水次数',
  filled: '注水',
}

export function stateName(key: string): string {
  return STATE_NAMES[key] ?? key
}

export function stateValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? '开' : '关'
  if (value === null || value === undefined) return '—'
  return String(value)
}

export function actionEffect(action: FurnitureAction): string {
  const extra = action.inc ? `；${stateName(action.inc)} +1` : ''
  if (action.kind === 'toggle') return `${stateName(action.key)} 取反${extra}`
  if (action.kind === 'set') {
    return `${stateName(action.key)} → ${stateValue(action.value)}${extra}`
  }
  return `${stateName(action.key)} +1${extra}`
}

export function actionCompletion(action: FurnitureAction): string | null {
  if (action.id === 'on') return '关闭'
  if (action.id === 'start') return '停止'
  if (action.id === 'open') return '关闭'
  if (action.id === 'fill') return '排水'
  if (action.kind === 'toggle') return '再次切换'
  return null
}

export function actionTitle(action: FurnitureAction): string {
  const completion = actionCompletion(action)
  return `${action.id} · ${actionEffect(action)}${
    completion ? ` · 定时结束：${completion}` : ''
  }`
}
