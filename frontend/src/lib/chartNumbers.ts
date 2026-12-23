// Whether the charts show their numbers (the axis values, the reference lines' labels, the reading under the finger) or
// only their shape: the trend without the figures. Kept on this device; every chart follows it at once.

import { useSyncExternalStore } from 'react'

const KEY = 'oh.chartNumbers'
const listeners = new Set<() => void>()
let shown = (() => { try { return localStorage.getItem(KEY) !== 'hidden' } catch { return true } })()

export function setChartNumbers(on: boolean) {
  shown = on
  try { localStorage.setItem(KEY, on ? 'shown' : 'hidden') } catch { /* private mode */ }
  listeners.forEach(l => l())
}

/** [shown, set]: true when the charts show their numbers. */
export function useChartNumbers(): [boolean, (on: boolean) => void] {
  const v = useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb) }, () => shown)
  return [v, setChartNumbers]
}

/**
 * Where a trend is going, in a word, for when the numbers are hidden: down, steady or up, by how far it moved against
 * what counts as a real change for that measure ([steady]: the change within which it is steady).
 */
export function direction(change: number, steady: number): 'down' | 'steady' | 'up' {
  return Math.abs(change) < steady ? 'steady' : change < 0 ? 'down' : 'up'
}
export const DIRECTION_NAMES = { down: 'Going down', steady: 'Steady', up: 'Going up' } as const
export const DIRECTION_ARROWS = { down: '↘', steady: '→', up: '↗' } as const
