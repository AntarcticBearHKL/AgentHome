import type { StockState } from './types'

export type StockKey = Exclude<keyof StockState, 'clothesWet'>

export const STOCK_LABELS: Record<StockKey, string> = {
  dishesClean: 'clean dishes',
  dishesDirty: 'dirty dishes',
  clothesClean: 'clean clothes',
  clothesDirty: 'dirty clothes',
  ingredients: 'ingredients',
  ready: 'ready food',
  meals: 'cooked meals',
  dishwasherLoad: 'dishes in the dishwasher',
  washerLoad: 'clothes in the washing machine',
}

export function binDescription(key: StockKey, value: number): string {
  if (key === 'dishesClean') {
    if (value <= 0) return 'no clean dishes'
    if (value <= 2) return 'a few clean dishes'
    if (value <= 5) return 'some clean dishes'
    return 'plenty of clean dishes'
  }
  if (key === 'dishesDirty') {
    if (value <= 0) return 'no dirty dishes'
    if (value <= 2) return 'a couple of dirty dishes'
    if (value <= 5) return 'some dirty dishes in the sink'
    if (value <= 11) return 'a lot of dirty dishes in the sink'
    return 'a very large pile of dirty dishes'
  }
  if (key === 'clothesClean') {
    if (value <= 0) return 'no clean clothes'
    if (value <= 2) return 'only a couple of clean outfits left'
    if (value <= 5) return 'a few clean outfits'
    return 'plenty of clean clothes'
  }
  if (key === 'clothesDirty') {
    if (value <= 0) return 'no dirty clothes'
    if (value <= 2) return 'a few dirty clothes'
    if (value <= 5) return 'a pile of dirty clothes'
    return 'a large pile of dirty clothes'
  }
  if (key === 'ingredients') {
    if (value <= 0) return 'no ingredients'
    if (value <= 2) return 'a few ingredients'
    if (value <= 7) return 'some ingredients'
    return 'plenty of ingredients'
  }
  if (key === 'ready') {
    if (value <= 0) return 'no ready food'
    if (value <= 2) return 'a little ready food'
    if (value <= 5) return 'some ready food'
    return 'plenty of ready food'
  }
  if (key === 'meals') {
    if (value <= 0) return 'no cooked meal'
    if (value === 1) return 'a cooked meal, enough for one'
    if (value === 2) return 'a cooked meal, enough for two'
    if (value <= 4) return 'cooked meals for a few people'
    return 'plenty of cooked food'
  }
  if (key === 'dishwasherLoad') {
    if (value <= 0) return 'empty'
    if (value <= 8) return 'a few dishes inside'
    return 'quite full'
  }
  if (value <= 0) return 'empty'
  if (value <= 2) return 'a few clothes inside'
  return 'quite full'
}

export function canTake(stocks: StockState, key: StockKey, n: number): boolean {
  return stocks[key] >= n
}

export function take(stocks: StockState, key: StockKey, n: number): void {
  stocks[key] = Math.max(0, stocks[key] - n)
}

export function add(stocks: StockState, key: StockKey, n: number): void {
  stocks[key] += n
}
