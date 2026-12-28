// Moving everything between the phone's own storage and a server, through the api both answer: what the phone kept
// on its own goes up when it is connected to a server, and the server's comes down when it is disconnected. Safe to
// run again after a failure: readings keep their ids, so nothing is copied twice.

import { ApiError, type Api, type Measurement, type Profile, type Session } from '../endpoints.ts'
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

async function allSessions(api: Api): Promise<Session[]> {
  const out: Session[] = []
  for (let before: number | undefined; ;) {
    const { sessions, more } = await api.sessions({ before, limit: 1000 })
    out.push(...sessions)
    if (!more || !sessions.length) return out
    before = sessions[sessions.length - 1].start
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

const noRoute = (e: unknown) => e instanceof ApiError && e.status === 404

/**
 * What bands gave: curves a month at a time (saved again, they change nothing) and nights, with their ids. A server from
 * before bands (0.3) has none to give; asked to take some, it cannot, and that is said instead of leaving them behind.
 */
async function copyVitals(from: Api, to: Api): Promise<void> {
  let index
  try { index = (await from.curves({ points: false, all: true })).curves } catch (e) { if (noRoute(e)) return; throw e }
  const { sleeps } = await from.allSleeps()
  if (!index.length && !sleeps.length) return
  try { await to.saveCurves([]) } catch (e) { throw noRoute(e) ? new ApiError(501, 'old-server', 'the server is from before bands: update it') : e }
  const days = [...new Set(index.map(c => c.day))]
  for (let i = 0; i < days.length; i += 31) {
    const part = days.slice(i, i + 31)
    const { curves } = await from.curves({ from: part[0], to: part[part.length - 1], all: true })
    for (let j = 0; j < curves.length; j += 100) {
      await to.saveCurves(curves.slice(j, j + 100).map(c => ({ device: c.device, metric: c.metric, tz: c.tz, points: c.points ?? [] })))
    }
  }
  for (let i = 0; i < sleeps.length; i += 500) {
    await to.addSleeps(sleeps.slice(i, i + 500).map(({ createdAt: _c, updatedAt: _u, day: _d, ...s }) => s))
  }
}

/** Everything in [from] that [to] lacks: the profile, every reading and session, and the days, in batches of 500. */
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
  // Sessions keep their ids too; one [to] has from the same source is the same session (core/sessions.ts)
  const haveS = new Set((await allSessions(to)).map(s => s.id))
  const sessions = (await allSessions(from)).filter(s => !haveS.has(s.id)).sort((a, b) => a.start - b.start)
  for (let i = 0; i < sessions.length; i += 500) {
    await to.addSessions(sessions.slice(i, i + 500).map(({ createdAt: _c, updatedAt: _u, ...s }) => s))
  }
  // Lab reports, with their ids
  const haveL = new Set((await to.labs()).reports.map(r => r.id))
  for (const r of (await from.labs()).reports.filter(r => !haveL.has(r.id))) {
    await to.addLab({ id: r.id, date: r.date, title: r.title, note: r.note, source: r.source, results: r.results })
  }
  // ECG strips, with their samples (one at a time: each is up to a few hundred kB), with their ids
  const haveE = new Set((await to.ecgStrips()).strips.map(e => e.id))
  for (const e of (await from.ecgStrips()).strips.filter(e => !haveE.has(e.id))) {
    const full = await from.ecgStrip(e.id)
    await to.addEcg({ id: full.id, start: full.start, hz: full.hz, unitUv: full.unitUv, lead: full.lead, source: full.source, device: full.device,
      note: full.note, leadOff: full.leadOff, samples: full.samples })
  }
  await copyVitals(from, to)
  const { days } = await from.daily()
  for (let i = 0; i < days.length; i += 2000) await to.saveDaily(days.slice(i, i + 2000).map(({ updatedAt: _, ...d }) => d))
  return { readings: done }
}
