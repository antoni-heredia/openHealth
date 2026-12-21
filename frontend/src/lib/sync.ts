// Moving everything between the phone's own storage and a server, through the api both answer: what the phone kept
// on its own goes up when it is connected to a server, and the server's comes down when it is disconnected. Safe to
// run again after a failure: readings keep their ids, so nothing is copied twice.

import type { Api, Measurement, Profile } from '../endpoints.ts'
import { PROFILE_KEYS } from '../../../core/profile.ts'

export interface CopyProgress { done: number; total: number }

async function allReadings(api: Api): Promise<Measurement[]> {
  const out: Measurement[] = []
  for (let before: number | undefined; ;) {
    const { measurements, more } = await api.measurements({ before, limit: 1000 })
    out.push(...measurements)
    if (!more || !measurements.length) return out
    before = measurements[measurements.length - 1].at
  }
}

/** The profile: a field set on one side and empty on the other goes across; one set on both, only when [from] is newer. */
export function profilePatch(from: Profile, to: Profile): Partial<Profile> {
  const newer = (from.updatedAt ?? 0) > (to.updatedAt ?? 0)
  const patch: Record<string, unknown> = {}
  for (const k of PROFILE_KEYS) {
    const a = from[k]
    const b = to[k]
    if (a === null || a === undefined || JSON.stringify(a) === JSON.stringify(b)) continue
    if (b === null || b === undefined || newer) patch[k] = a
  }
  return patch as Partial<Profile>
}

/** Everything in [from] that [to] lacks: the profile and every reading, in batches of 500. */
export async function copyAll(from: Api, to: Api, onProgress?: (p: CopyProgress) => void): Promise<{ readings: number }> {
  const [pf, pt] = await Promise.all([from.profile(), to.profile()])
  const patch = profilePatch(pf, pt)
  if (Object.keys(patch).length) await to.saveProfile(patch)

  const have = new Set((await allReadings(to)).map(m => m.id))
  const todo = (await allReadings(from)).filter(m => !have.has(m.id)).sort((a, b) => a.at - b.at)
  let done = 0
  onProgress?.({ done, total: todo.length })
  for (let i = 0; i < todo.length; i += 500) {
    const part = todo.slice(i, i + 500).map(m => ({
      id: m.id, type: m.type, at: m.at, tz: m.tz, value: m.value, source: m.source, sourceRef: m.sourceRef, device: m.device, note: m.note,
    }))
    await to.addMeasurements(part)
    done += part.length
    onProgress?.({ done, total: todo.length })
  }
  return { readings: done }
}
