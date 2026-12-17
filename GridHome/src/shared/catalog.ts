import type { FurnitureDef, FurnitureType } from './types'

const toggle = (
  id: string,
  label: string,
  key: string,
): FurnitureDef['actions'][number] => ({
  id,
  label,
  kind: 'toggle',
  key,
})

const set = (
  id: string,
  label: string,
  key: string,
  value: boolean | number | string,
  inc?: string,
): FurnitureDef['actions'][number] => ({
  id,
  label,
  kind: 'set',
  key,
  value,
  inc,
})

const increment = (
  id: string,
  label: string,
  key: string,
  max = 9999,
): FurnitureDef['actions'][number] => ({
  id,
  label,
  kind: 'increment',
  key,
  max,
})

export const FURNITURE: readonly FurnitureDef[] = [
  {
    type: 'bed',
    label: '床',
    w: 2,
    h: 3,
    color: '#d8c6b2',
    ink: '#3a2c22',
    icon: 'BedDouble',
    initial: { occupied: false },
    actions: [toggle('toggle', '睡下 / 起床', 'occupied')],
  },
  {
    type: 'sofa',
    label: '沙发',
    w: 3,
    h: 2,
    color: '#cbb7a2',
    ink: '#3a2c22',
    icon: 'Sofa',
    initial: { occupied: false },
    actions: [toggle('toggle', '坐下 / 站起', 'occupied')],
  },
  {
    type: 'table',
    label: '餐桌',
    w: 2,
    h: 2,
    color: '#d5c0a7',
    ink: '#3a2c22',
    icon: 'Table2',
    initial: { uses: 0 },
    actions: [increment('use', '使用', 'uses')],
  },
  {
    type: 'chair',
    label: '椅子',
    w: 1,
    h: 1,
    color: '#d9c8b5',
    ink: '#3a2c22',
    icon: 'Armchair',
    initial: { occupied: false },
    actions: [toggle('toggle', '坐下 / 站起', 'occupied')],
  },
  {
    type: 'fridge',
    label: '冰箱',
    w: 1,
    h: 2,
    color: '#c8c0b5',
    ink: '#3a2c22',
    icon: 'Refrigerator',
    initial: { open: false },
    actions: [set('open', '打开', 'open', true), set('close', '关闭', 'open', false)],
  },
  {
    type: 'stove',
    label: '灶台',
    w: 2,
    h: 1,
    color: '#c5b09c',
    ink: '#3a2c22',
    icon: 'CookingPot',
    initial: { on: false },
    actions: [set('on', '打开', 'on', true), set('off', '关闭', 'on', false)],
  },
  {
    type: 'sink',
    label: '水槽',
    w: 1,
    h: 1,
    color: '#b8c7c4',
    ink: '#2f3b38',
    icon: 'Droplets',
    initial: { uses: 0 },
    actions: [increment('use', '使用', 'uses')],
  },
  {
    type: 'dishwasher',
    label: '洗碗机',
    w: 1,
    h: 1,
    color: '#b9c5c1',
    ink: '#2f3b38',
    icon: 'Waves',
    initial: { running: false, cycles: 0 },
    actions: [set('start', '启动', 'running', true, 'cycles'), set('stop', '停止', 'running', false)],
  },
  {
    type: 'washer',
    label: '洗衣机',
    w: 1,
    h: 1,
    color: '#b7c2c8',
    ink: '#2f3b38',
    icon: 'WashingMachine',
    initial: { running: false, cycles: 0 },
    actions: [set('start', '启动', 'running', true, 'cycles'), set('stop', '停止', 'running', false)],
  },
  {
    type: 'tv',
    label: '电视',
    w: 2,
    h: 1,
    color: '#b7b1c1',
    ink: '#332d3d',
    icon: 'Tv',
    initial: { on: false },
    actions: [set('on', '打开', 'on', true), set('off', '关闭', 'on', false)],
  },
  {
    type: 'lamp',
    label: '灯',
    w: 1,
    h: 1,
    color: '#e0c8a0',
    ink: '#3a2c22',
    icon: 'Lamp',
    initial: { on: false },
    actions: [set('on', '打开', 'on', true), set('off', '关闭', 'on', false)],
  },
  {
    type: 'plant',
    label: '植物',
    w: 1,
    h: 1,
    color: '#b7c5ac',
    ink: '#2f3b2c',
    icon: 'Sprout',
    initial: { watered: 0 },
    actions: [increment('water', '浇水', 'watered')],
  },
  {
    type: 'bath',
    label: '浴缸',
    w: 2,
    h: 2,
    color: '#b4c6c5',
    ink: '#2f3b38',
    icon: 'Bath',
    initial: { filled: false, uses: 0 },
    actions: [increment('use', '使用', 'uses'), set('fill', '注水', 'filled', true), set('drain', '排水', 'filled', false)],
  },
  {
    type: 'toilet',
    label: '马桶',
    w: 1,
    h: 1,
    color: '#becbc9',
    ink: '#2f3b38',
    icon: 'Toilet',
    initial: { uses: 0 },
    actions: [increment('use', '使用', 'uses')],
  },
] as const

export const ROOM_COLORS = [
  { id: 'bedroom', label: '卧室', value: '#e8d6c5' },
  { id: 'living', label: '客厅', value: '#dbe0d2' },
  { id: 'kitchen', label: '厨房', value: '#eadcbc' },
  { id: 'bath', label: '浴室', value: '#d3dfe1' },
  { id: 'study', label: '书房', value: '#e3d9e9' },
  { id: 'hall', label: '走廊', value: '#e9e2d6' },
] as const

export const PERSON_COLORS = [
  '#b96f3d',
  '#6f8a5c',
  '#7b91a8',
  '#a0806a',
  '#8a6f9e',
] as const

export const FURNITURE_BY_TYPE = new Map<FurnitureType, FurnitureDef>(
  FURNITURE.map((item) => [item.type, item]),
)

export function getFurnitureDef(type: string): FurnitureDef | null {
  return FURNITURE_BY_TYPE.get(type as FurnitureType) ?? null
}

export function isFurnitureType(value: string): value is FurnitureType {
  return FURNITURE_BY_TYPE.has(value as FurnitureType)
}
