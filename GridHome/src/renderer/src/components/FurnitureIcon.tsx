import type { ComponentType } from 'react'
import {
  Armchair,
  Bath,
  BedDouble,
  Box,
  CookingPot,
  Droplets,
  Lamp,
  Refrigerator,
  Sofa,
  Sprout,
  Table2,
  Toilet,
  Tv,
  WashingMachine,
  Waves,
} from 'lucide-react'
import type { FurnitureType } from '@shared/types'

type IconComponent = ComponentType<{
  size?: number | string
  strokeWidth?: number | string
  color?: string
}>

const ICONS: Record<FurnitureType, IconComponent> = {
  bed: BedDouble,
  sofa: Sofa,
  table: Table2,
  chair: Armchair,
  fridge: Refrigerator,
  stove: CookingPot,
  sink: Droplets,
  dishwasher: Waves,
  washer: WashingMachine,
  tv: Tv,
  lamp: Lamp,
  plant: Sprout,
  bath: Bath,
  toilet: Toilet,
}

export function FurnitureIcon({ type, size = 16 }: { type: FurnitureType; size?: number }) {
  const Icon = ICONS[type] ?? Box
  return <Icon size={size} strokeWidth={1.5} />
}
