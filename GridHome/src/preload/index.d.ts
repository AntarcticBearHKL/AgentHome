import type { GridApi } from '../shared/types'

declare global {
  interface Window {
    grid: GridApi
  }
}

export {}
