// Moving everything between the phone's own storage and a server, through the api both answer: what the phone kept
// on its own goes up when it is connected to a server, and the server's comes down when it is disconnected. Safe to
// run again after a failure: readings keep their ids, so nothing is copied twice.

import { ApiError, type Api, type Measurement, type Profile, type Session } from '../endpoints.ts'
import { BLANK_PROFILE, PROFILE_KEYS } from '../../../core/profile.ts'
import type { Local } from './local.ts'
import type { Replica } from './replica.ts'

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

/**
 * The profile: a field set on one side and empty on the other goes across; one set on both, only when [from] is newer.
 * What a new profile comes with (units, compositionMethod) is nobody's choice, and never takes the place of one.
 */
export function profilePatch(from: Profile, to: Profile): Partial<Profile> {
  const newer = (from.updatedAt ?? 0) > (to.updatedAt ?? 0)
  const patch: Record<string, unknown> = {}
  for (const k of PROFILE_KEYS) {
    const a = from[k]
    const b = to[k]
    if (a === null || a === undefined || a === BLANK_PROFILE[k] || JSON.stringify(a) === JSON.stringify(b)) continue
    if (b === null || b === undefined || newer) patch[k] = a
  }
  return patch as Partial<Profile>
}

const noRoute = (e: unknown) => e instanceof ApiError && e.status === 404

/**
 * What bands gave: curves a month at a time (saved again, they change nothing) and nights, with their ids. A server from
 * before bands (0.3) has none to give; asked to take some, it cannot, and that is said instead of leaving them behind.
 */
async function copyVitals(from: Api, to: Api, whatThereIs: boolean): Promise<void> {
  let index
  try { index = (await from.curves({ points: false, all: true })).curves } catch (e) { if (noRoute(e)) return; throw e }
  const { sleeps } = await from.allSleeps()
  if (!index.length && !sleeps.length) return
  try { await to.saveCurves([]) } catch (e) { throw noRoute(e) ? new ApiError(501, 'old-server', 'the server is from before bands: update it') : e }
  const days = [...new Set(index.map(c => c.day))]
  for (let i = 0; i < days.length; i += 31) {
    const part = days.slice(i, i + 31)
    const read = (a: string, b: string) => from.curves({ from: a, to: b, all: true }).then(r => r.curves)
    const curves = await read(part[0], part[part.length - 1]).catch(async e => {
      if (!whatThereIs) throw e
      return (await Promise.all(part.map(d => read(d, d).catch(() => [])))).flat()
    })
    for (let j = 0; j < curves.length; j += 100) {
      await to.saveCurves(curves.slice(j, j + 100).map(c => ({ device: c.device, metric: c.metric, tz: c.tz, points: c.points ?? [] })))
    }
  }
  for (let i = 0; i < sleeps.length; i += 500) {
    await to.addSleeps(sleeps.slice(i, i + 500).map(({ createdAt: _c, updatedAt: _u, day: _d, ...s }) => s))
  }
}

/**
 * Everything in [from] that [to] lacks: the profile, every reading and session, and the days, in batches of 500.
 * [whatThereIs]: a curve or an ECG strip that cannot be read whole is left out instead of stopping there.
 */
export async function copyAll(from: Api, to: Api, onProgress?: (p: CopyProgress) => void, whatThereIs = false): Promise<{ readings: number }> {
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
    const full = await from.ecgStrip(e.id).catch(x => { if (whatThereIs) return null; throw x })
    if (!full) continue
    await to.addEcg({ id: full.id, start: full.start, hz: full.hz, unitUv: full.unitUv, lead: full.lead, source: full.source, device: full.device,
      note: full.note, leadOff: full.leadOff, samples: full.samples })
  }
  await copyVitals(from, to, whatThereIs)
  // The days: each as it was read last
  const there = new Map((await to.daily()).days.map(d => [d.day, d.updatedAt ?? 0]))
  const days = (await from.daily()).days.filter(d => (d.updatedAt ?? 0) >= (there.get(d.day) ?? 0))
  for (let i = 0; i < days.length; i += 2000) await to.saveDaily(days.slice(i, i + 2000).map(({ updatedAt: _, ...d }) => d))
  return { readings: done }
}

/**
 * What the phone kept on its own joins an account: it goes into the phone's copy of it, next to what was there, and from
 * there to the server like any other change (lib/replica.ts). So a server that goes away half way stops nothing. The
 * phone's own storage is emptied only once everything is in the copy; run again after a failure, nothing goes in twice.
 */
export async function joinAccount(phone: { api: Api; local: Local }, account: { api: Api; replica: Replica; userId: string }, onProgress?: (p: CopyProgress) => void) {
  await account.replica.open(account.userId)
  const s = await account.replica.sync()
  // Never copied yet and no answer: there is nothing to join. (A server from before the copy existed: 'ok', straight to it)
  if (!['ok', 'waiting'].includes(s.state) && !s.syncedAt) throw new Error('no copy of the account')
  await copyAll(phone.api, account.api, onProgress)
  await phone.local.clear()
}
