// The values written beside a chart: round ones, on the screen (components/TrendChart.tsx) and on a shared image (lib/shareCard.ts).

import { num } from '../i18n.ts'

/** A value of the scale, with the decimals its steps need: 7.5 between 5 and 10, not 8. */
export const tickText = (v: number, step: number) => num(v, [0, 1].find(d => Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-6) ?? 2)

/** The round step that splits [span] in about [ticks]. */
export function niceStep(span: number, ticks: number) {
  const raw = span / ticks
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? raw
}

/** The scale of some values: from a round one below them to a round one above. */
export function scaleOf(ys: number[]) {
  let lo = Math.min(...ys), hi = Math.max(...ys)
  if (hi - lo < 1) { lo -= 1; hi += 1 }
  const step = niceStep(hi - lo, 4)
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step }
}
