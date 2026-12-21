// openGym's weigh-ins as openHealth readings. openGym keeps one entry per day in `bodyweight`
// ({ d: 'YYYY-MM-DD', w, ins: [{ id, at: 'HH:MM' | null, w, t, src?, sid? }] }), in the profile's unit (`unit`: kg or lb).
// Read with a scoped token (GET /api/token/data, Body weight: See; openGym docs/API_TOKENS.md).
//
// - A weigh-in openGym read from Health Connect carries the record's id (`sid`): it becomes the same reading openHealth
//   makes from that record (source healthconnect, sourceRef = sid), so reading both apps never doubles it.
// - The rest were typed in openGym: source opengym, named by the day and the weigh-in's id.
// - The "0" weigh-in is the day's own number: kept only when the day has nothing else (older days, typed ones).

import type { MeasurementInput } from './measurements.ts'
import { deviceTimeToMs } from './gatt.ts'

interface Ins { id?: string; at?: string | null; w?: number; t?: number; src?: string; sid?: string }
interface Day { d?: string; w?: number; ins?: Ins[]; gone?: unknown }

const LB = 0.45359237

/** A day and an "HH:MM" in [tz] as epoch ms; without a time, midday (safely inside the day wherever it is read). */
function timeOf(day: string, at: string | null | undefined, tz: string): number {
  const [y, m, d] = day.split('-').map(Number)
  const hm = at && /^\d{1,2}:\d{2}$/.test(at) ? at.split(':').map(Number) : [12, 0]
  return deviceTimeToMs({ year: y, month: m, day: d, hour: hm[0], minute: hm[1], second: 0 }, tz)
}

export function openGymWeighIns(state: { bodyweight?: unknown; unit?: unknown }, tz: string, now = Date.now()): MeasurementInput[] {
  const days = Array.isArray(state.bodyweight) ? (state.bodyweight as Day[]) : []
  const toKg = (w: number) => Number((state.unit === 'lb' ? w * LB : w).toFixed(2))
  const out: MeasurementInput[] = []
  for (const day of days) {
    if (!day || typeof day.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.d) || day.gone) continue
    const ins = Array.isArray(day.ins) ? day.ins.filter(i => i && typeof i.w === 'number' && i.w > 0) : []
    const own = ins.filter(i => i.id !== '0')
    const list: Ins[] = own.length ? own : ins.length ? ins : typeof day.w === 'number' ? [{ id: '0', at: null, w: day.w }] : []
    for (const i of list) {
      const fromHc = i.src === 'hc' && typeof i.sid === 'string' && i.sid
      // Health Connect's samples carry their own time (t); typed ones the day and maybe an "HH:MM"
      const at = fromHc && typeof i.t === 'number' && i.t > 0 ? i.t : timeOf(day.d, i.at, tz)
      if (!Number.isFinite(at) || at > now + 10 * 60_000) continue
      out.push({
        type: 'weight', at, tz, value: { kg: toKg(i.w!) },
        source: fromHc ? 'healthconnect' : 'opengym',
        sourceRef: fromHc ? i.sid! : `og-${day.d}-${i.id ?? '0'}`,
        device: fromHc ? 'Health Connect (openGym)' : 'openGym',
      })
    }
  }
  return out
}

/** The address of an openGym server, checked: https, a public host name (the server fetches it). */
export function openGymUrl(s: unknown): string | null {
  if (typeof s !== 'string') return null
  let u: URL
  try { u = new URL(s.trim()) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password) return null
  const h = u.hostname.toLowerCase()
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.')) return null
  if (/^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[')) return null // addresses, not names
  return `https://${u.host}${u.pathname.replace(/\/+$/, '')}`
}
