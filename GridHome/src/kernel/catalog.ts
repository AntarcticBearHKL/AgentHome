import type { DeviceClass, HouseConfig, ObjectState, Persona, Room, Door, StockState } from './types'

export function stocksFor(people: number): StockState {
  const n = Math.max(1, people)
  return {
    dishesClean: 6 * n,
    dishesDirty: 0,
    clothesClean: 5 * n,
    clothesDirty: 0,
    ingredients: 4 * n,
    ready: 3 * n,
    meals: 0,
    dishwasherLoad: 0,
    washerLoad: 0,
  }
}

/** Upgrade old layouts for a new simulation; archived packages remain replayable. */
export function withDryer(config: HouseConfig): HouseConfig {
  const rack = config.objects.find(o => o.type === 'drying_rack')
  const objects = config.objects.filter(o => o.type !== 'drying_rack')
  if (objects.some(o => o.type === 'dryer')) return rack ? { ...config, objects } : config
  const washer = objects.find(o => o.type === 'washer')
  const preferred = rack?.roomId ?? washer?.roomId ?? 'kitchen'
  const rooms = [...config.rooms].sort((a,b) => Number(b.id === preferred) - Number(a.id === preferred))
  let id = 'dryer'
  for (let n=2; objects.some(o => o.id === id); n++) id = `dryer${n}`
  if (rack) return { ...config, objects:[...objects,{id,type:'dryer',roomId:rack.roomId,x:rack.x,y:rack.y,w:1,h:1,state:{}}] }
  for (const room of rooms) {
    for (let y=room.y; y<room.y+room.h; y++) {
      for (let x=room.x; x<room.x+room.w; x++) {
        if (objects.some(o => o.roomId===room.id && o.type!=='light' && x>=o.x && x<o.x+o.w && y>=o.y && y<o.y+o.h)) continue
        objects.push({ id, type:'dryer', roomId:room.id, x, y, w:1, h:1, state:{} })
        return { ...config, objects }
      }
    }
  }
  throw Error('No free cell for the tumble dryer.')
}

export interface PowerSpec {
  kind: 'trace' | 'constant' | 'fridge' | 'none'
  deviceClass?: DeviceClass
  onW?: number
  standbyW?: number
}

export interface ActionDef {
  id: string
  params?: Record<string, 'number' | 'string' | 'boolean'>
  requires?: string
  occupies?: number | 'params'
  duration: 'instant' | 'fixed' | 'trace' | 'until_off'
  fixedMinutes?: number
  power?: PowerSpec
  description: string
}

export interface FurnitureDef {
  type: string
  label: string
  w: number
  h: number
  actions: ActionDef[]
  capacity: number
  power?: PowerSpec
  sounds?: 'same_room' | 'adjacent' | 'whole_house'
  stocks?: string[]
}

const trace = (deviceClass: DeviceClass): PowerSpec => ({ kind: 'trace', deviceClass })
const constant = (onW: number, standbyW = 0): PowerSpec => ({ kind: 'constant', onW, standbyW })

export const FURNITURE: Record<string, FurnitureDef> = {
  fridge: {
    type: 'fridge', label: 'Fridge', w: 1, h: 2, capacity: 1,
    power: { kind: 'fridge', deviceClass: 'fridge', standbyW: 0 },
    actions: [
      { id: 'open', duration: 'instant', description: 'Open the fridge.' },
      { id: 'close', duration: 'instant', description: 'Close the fridge.' },
      { id: 'take', params: { item: 'string' }, duration: 'instant', description: 'Take a ready meal or snack.' },
      { id: 'put', params: { item: 'string' }, duration: 'instant', description: 'Put food away.' },
    ],
  },
  kettle: {
    type: 'kettle', label: 'Kettle', w: 1, h: 1, capacity: 1,
    power: trace('kettle'), sounds: 'whole_house',
    actions: [{ id: 'boil', duration: 'trace', power: trace('kettle'), description: 'Boil the kettle.' }],
  },
  hob: {
    type: 'hob', label: 'Hob', w: 2, h: 1, capacity: 1,
    power: constant(1800), sounds: 'same_room',
    actions: [
      { id: 'on', params: { level: 'string' }, duration: 'until_off', power: constant(1800), description: 'Turn a ring on.' },
      { id: 'off', duration: 'instant', description: 'Turn the hob off.' },
    ],
  },
  oven: {
    type: 'oven', label: 'Oven', w: 2, h: 1, capacity: 1,
    power: constant(2200), sounds: 'whole_house',
    actions: [
      { id: 'on', params: { minutes: 'number' }, duration: 'fixed', power: constant(2200), description: 'Turn the oven on for a number of minutes.' },
      { id: 'off', duration: 'instant', description: 'Turn the oven off.' },
    ],
  },
  microwave: {
    type: 'microwave', label: 'Microwave', w: 1, h: 1, capacity: 1,
    power: trace('microwave'), sounds: 'whole_house',
    actions: [{ id: 'run', params: { minutes: 'number' }, duration: 'fixed', power: trace('microwave'), description: 'Run the microwave for a few minutes.' }],
  },
  toaster: {
    type: 'toaster', label: 'Toaster', w: 1, h: 1, capacity: 1,
    power: trace('toaster'), sounds: 'whole_house',
    actions: [{ id: 'toast', duration: 'trace', power: trace('toaster'), description: 'Toast some bread.' }],
  },
  sink: {
    type: 'sink', label: 'Sink', w: 1, h: 1, capacity: 1,
    actions: [{ id: 'wash_dishes', params: { n: 'number' }, occupies: 'params', duration: 'fixed', description: 'Wash dirty dishes by hand.' }],
  },
  dishwasher: {
    type: 'dishwasher', label: 'Dishwasher', w: 1, h: 1, capacity: 1,
    power: trace('dishwasher'), sounds: 'whole_house',
    actions: [
      { id: 'load', params: { n: 'number' }, occupies: 2, duration: 'instant', description: 'Load dirty dishes.' },
      { id: 'start', params: { program: 'string' }, duration: 'trace', power: trace('dishwasher'), description: 'Start a wash programme.' },
      { id: 'unload', occupies: 2, duration: 'instant', description: 'Unload clean dishes.' },
      { id: 'stop', duration: 'instant', description: 'Stop the dishwasher.' },
    ],
  },
  washer: {
    type: 'washer', label: 'Washing machine', w: 1, h: 1, capacity: 1,
    power: trace('washer'), sounds: 'whole_house',
    actions: [
      { id: 'load', params: { person: 'string' }, occupies: 3, duration: 'instant', description: 'Load dirty clothes.' },
      { id: 'start', params: { program: 'string' }, duration: 'trace', power: trace('washer'), description: 'Start a wash programme.' },
      { id: 'unload', occupies: 3, duration: 'instant', description: 'Unload wet clothes.' },
      { id: 'stop', duration: 'instant', description: 'Stop the washing machine.' },
    ],
  },
  dryer: {
    type: 'dryer', label: 'Tumble dryer', w: 1, h: 1, capacity: 1,
    power: trace('washer_dryer'), sounds: 'whole_house',
    actions: [
      { id: 'load', occupies: 3, duration: 'instant', description: 'Load wet clothes.' },
      { id: 'start', params: { program: 'string' }, duration: 'trace', power: trace('washer_dryer'), description: 'Start drying.' },
      { id: 'unload', occupies: 3, duration: 'instant', description: 'Unload dry clothes.' },
    ],
  },
  tv: {
    type: 'tv', label: 'TV', w: 2, h: 1, capacity: 1,
    power: constant(90, 6), sounds: 'same_room',
    actions: [
      { id: 'on', duration: 'until_off', power: constant(90, 6), description: 'Turn the TV on.' },
      { id: 'off', duration: 'instant', description: 'Turn the TV off.' },
    ],
  },
  computer: {
    type: 'computer', label: 'Computer', w: 1, h: 1, capacity: 1,
    power: constant(60, 3), sounds: 'same_room',
    actions: [
      { id: 'on', duration: 'until_off', power: constant(60, 3), description: 'Turn the computer on.' },
      { id: 'off', duration: 'instant', description: 'Turn the computer off.' },
    ],
  },
  light: {
    type: 'light', label: 'Light', w: 1, h: 1, capacity: 1,
    power: constant(10, 0), sounds: 'same_room',
    actions: [
      { id: 'on', duration: 'until_off', power: constant(10, 0), description: 'Turn the light on.' },
      { id: 'off', duration: 'instant', description: 'Turn the light off.' },
    ],
  },
  shower: {
    type: 'shower', label: 'Shower', w: 1, h: 1, capacity: 1,
    actions: [{ id: 'shower', params: { minutes: 'number' }, occupies: 'params', duration: 'fixed', description: 'Take a shower.' }],
  },
  hair_dryer: {
    type: 'hair_dryer', label: 'Hair dryer', w: 1, h: 1, capacity: 1,
    power: constant(1200), sounds: 'same_room',
    actions: [{ id: 'dry', params: { minutes: 'number' }, occupies: 'params', duration: 'fixed', power: constant(1200), description: 'Dry your hair.' }],
  },
  bed: {
    type: 'bed', label: 'Bed', w: 2, h: 3, capacity: 2,
    actions: [{ id: 'sleep_in', duration: 'until_off', description: 'Get into bed.' }],
  },
  sofa: {
    type: 'sofa', label: 'Sofa', w: 3, h: 2, capacity: 3,
    actions: [{ id: 'sit', duration: 'until_off', description: 'Sit down.' }],
  },
  chair: {
    type: 'chair', label: 'Chair', w: 1, h: 1, capacity: 1,
    actions: [{ id: 'sit', duration: 'until_off', description: 'Sit down.' }],
  },
  table: {
    type: 'table', label: 'Table', w: 2, h: 2, capacity: 6,
    actions: [{ id: 'use', duration: 'until_off', description: 'Use the table.' }],
  },
  toilet: {
    type: 'toilet', label: 'Toilet', w: 1, h: 1, capacity: 1,
    actions: [{ id: 'use', occupies: 3, duration: 'fixed', description: 'Use the toilet.' }],
  },
  front_door: {
    type: 'front_door', label: 'Front door', w: 1, h: 1, capacity: 1,
    // Leaving is the dedicated `go_out` tool; `use(front_door, go_out)` must
    // not be a silent no-op.
    actions: [],
  },
  board: {
    type: 'board', label: 'Notice board', w: 1, h: 1, capacity: 1,
    actions: [
      { id: 'write', occupies: 1, duration: 'instant', description: 'Write a note.' },
      { id: 'read', duration: 'instant', description: 'Read the notes.' },
    ],
  },
  monitor: {
    type: 'monitor', label: 'Display', w: 1, h: 1, capacity: 1,
    actions: [{ id: 'look_at', duration: 'instant', description: 'Look at the display.' }],
  },
}

function obj(id: string, type: string, roomId: string, x: number, y: number, state: Record<string, unknown> = {}): ObjectState {
  const def = FURNITURE[type]
  return { id, type, roomId, x, y, w: def?.w ?? 1, h: def?.h ?? 1, state }
}

export function demoHouse(seed = 20241124, date = '2024-03-11'): HouseConfig {
  const rooms: Room[] = [
    { id: 'hall', name: 'hall', x: 0, y: 0, w: 4, h: 3 },
    { id: 'living', name: 'living room', x: 4, y: 0, w: 6, h: 5 },
    { id: 'kitchen', name: 'kitchen', x: 0, y: 3, w: 4, h: 5 },
    { id: 'bathroom', name: 'bathroom', x: 4, y: 5, w: 3, h: 3 },
    { id: 'bedroom1', name: 'bedroom 1', x: 0, y: 8, w: 5, h: 5 },
    { id: 'bedroom2', name: 'bedroom 2', x: 5, y: 8, w: 5, h: 5 },
  ]
  const doors: Door[] = [
    { a: 'hall', b: 'living', x: 4, y: 1 },
    { a: 'hall', b: 'kitchen', x: 2, y: 3 },
    { a: 'kitchen', b: 'bathroom', x: 4, y: 6 },
    { a: 'living', b: 'bathroom', x: 5, y: 5 },
    { a: 'kitchen', b: 'bedroom1', x: 2, y: 8 },
    { a: 'bedroom1', b: 'bedroom2', x: 5, y: 10 },
  ]
  const people: Persona[] = [
    { id: 'p1', name: 'Priya', age: 41, sex: 'female', role: 'respondent', employment: 'full_time', usualHours: 37, workplace: 'mixed', commuteMinutes: 30 },
    { id: 'p2', name: 'Sam', age: 43, sex: 'male', role: 'spouse', employment: 'full_time', usualHours: 40, workplace: 'away', commuteMinutes: 35 },
    { id: 'p3', name: 'Mia', age: 9, sex: 'female', role: 'child', employment: 'student', schedule: 'School starts at 08:45.' },
  ]
  const objects: ObjectState[] = [
    obj('fridge', 'fridge', 'kitchen', 0, 3, { open: false }),
    obj('hob', 'hob', 'kitchen', 1, 3, { on: false, level: 'off' }),
    obj('oven', 'oven', 'kitchen', 0, 6, { on: false }),
    obj('kettle', 'kettle', 'kitchen', 3, 4, { on: false }),
    obj('sink', 'sink', 'kitchen', 3, 3),
    obj('dishwasher', 'dishwasher', 'kitchen', 1, 4, { running: false }),
    obj('washer', 'washer', 'kitchen', 2, 4, { running: false }),
    obj('dryer', 'dryer', 'kitchen', 3, 5),
    obj('board', 'board', 'kitchen', 0, 5),
    obj('sofa', 'sofa', 'living', 4, 0),
    obj('tv', 'tv', 'living', 7, 0, { on: false }),
    obj('table', 'table', 'living', 6, 2),
    obj('chair1', 'chair', 'living', 6, 4),
    obj('light_living', 'light', 'living', 9, 4, { on: false }),
    obj('light_kitchen', 'light', 'kitchen', 3, 7, { on: false }),
    obj('light_hall', 'light', 'hall', 3, 0, { on: false }),
    obj('light_bath', 'light', 'bathroom', 6, 7, { on: false }),
    obj('light_bed1', 'light', 'bedroom1', 0, 12, { on: false }),
    obj('light_bed2', 'light', 'bedroom2', 9, 12, { on: false }),
    obj('toilet', 'toilet', 'bathroom', 4, 7),
    obj('shower', 'shower', 'bathroom', 5, 7),
    obj('hair_dryer', 'hair_dryer', 'bathroom', 6, 5),
    obj('bed1', 'bed', 'bedroom1', 0, 8),
    obj('bed2', 'bed', 'bedroom2', 5, 8),
    obj('front_door', 'front_door', 'hall', 0, 0),
    obj('monitor', 'monitor', 'kitchen', 2, 7),
  ]
  return {
    houseId: 'DEMO-01',
    date,
    timezone: 'Europe/London',
    country: 'UK',
    seed,
    startMinute: 0,
    rooms,
    doors,
    objects,
    people,
    stocks: stocksFor(people.length),
    positions: { p1: 'bedroom1', p2: 'bedroom1', p3: 'bedroom2' },
    bedrooms: { p1: 'bedroom1', p2: 'bedroom1', p3: 'bedroom2' },
  }
}
