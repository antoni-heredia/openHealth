// The latest a band gave, for Today and Health (GET /api/v1/vitals): the last night and each metric's last day.

import type { Curve, CurveStats, Point } from './curves.ts'
import type { Night } from './sleep.ts'

export interface VitalMetric extends CurveStats { metric: string; day: string; tz: string; device: string; /** The day's last point. */ last: Point }
export interface Vitals { night: Night | null; metrics: VitalMetric[] }

/** [curves]: the last day of each metric, with its points. Health Connect's steps are no band's, nor the minutes the app was open. */
export function vitals(night: Night | null, curves: Curve[]): Vitals {
  return {
    night,
    metrics: curves.filter(c => c.points?.length && c.metric !== 'steps_hc' && c.metric !== 'awake').map(({ points, updatedAt: _, ...c }) => ({ ...c, last: points![points!.length - 1] })),
  }
}
