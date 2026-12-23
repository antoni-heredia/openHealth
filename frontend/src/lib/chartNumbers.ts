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
