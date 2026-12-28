// Writing to Health Connect what the person chose of what openHealth keeps (core/healthOut.ts says what and how). Each kind
// remembers up to where it went, by when things were saved: what changed after that is written again, whole days at a time.

import { localApi, serverApi } from '../api.ts'
import { dayOf, type Measurement } from '../../../core/measurements.ts'
import { isOut, OUT_AT_FIRST, OUT_BAND, OUT_CURVES, OUT_READINGS, outOfCurve, outOfReading, outOfSleep, sleepName, type HcOut, type Out } from '../../../core/healthOut.ts'
import { Health, isNative, mode, phoneSettings, setPhoneSettings } from './native.ts'

const DAY = 86400_000
/** A band hands over a week at most, and a reading of longer ago than this is not looked at again. */
const BACK = 14 * DAY, READINGS_BACK = 40 * DAY
/** The nights watched for having been deleted, in days. */
const NIGHTS = 30
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const apiHere = () => (mode() === 'local' ? localApi : serverApi)

/** What goes out: nothing while Health Connect is not in use. */
export const goingOut = (): Out[] => (phoneSettings().health ? (phoneSettings().healthOut ?? [...OUT_AT_FIRST]).filter(isOut) : [])

const write = async (records: HcOut[]) => { for (let i = 0; i < records.length; i += 1000) await Health.write({ records: records.slice(i, i + 1000) }) }

/** What was just measured or typed in, at once: it needs no connection. */
export async function writeReadings(list: Pick<Measurement, 'id' | 'type' | 'at' | 'value'>[]) {
  const on = new Set(goingOut())
  await write(list.flatMap(m => outOfReading(m, on, tz()))).catch(() => {})
}

async function readings(kind: Out, since: number): Promise<{ records: HcOut[]; upTo: number }> {
  const type = OUT_READINGS[kind]!, records: HcOut[] = []
  let upTo = since, before: number | undefined
  for (;;) {
    const r = await apiHere().measurements({ type, limit: 1000, from: since ? since - READINGS_BACK : undefined, before })
    for (const m of r.measurements) {
      if (m.updatedAt <= since) continue
      upTo = Math.max(upTo, m.updatedAt)
      records.push(...outOfReading(m, new Set([kind]), tz()))
    }
    if (!r.more) return { records, upTo }
    before = r.measurements[r.measurements.length - 1].at
  }
}

async function curves(kind: Out, since: number, now: number) {
  const metric = OUT_CURVES[kind]!
  const all = await apiHere().curves({ metric, points: false, from: since ? dayOf(since - BACK, tz()) : undefined })
  const days = all.curves.filter(c => c.updatedAt > since).map(c => c.day)
  const records: HcOut[] = []
  let upTo = since
  for (let i = 0; i < days.length; i += 30) {
    const part = days.slice(i, i + 30), wanted = new Set(part)
    const r = await apiHere().curves({ metric, from: part[0], to: part[part.length - 1] })
    for (const c of r.curves) if (wanted.has(c.day)) { upTo = Math.max(upTo, c.updatedAt); records.push(...outOfCurve(c, now)) }
  }
  return { records, upTo }
}

/** The nights, and those gone since they were written: deleted here or on the web, or joined to another by the band. */
async function nights(since: number, now: number) {
  const from = dayOf(now - NIGHTS * DAY, tz())
  const r = await apiHere().nights(since ? from : undefined)
  const list = r.nights.flatMap(n => n.sleeps), here = new Set(list.map(s => s.id))
  const written = phoneSettings().healthNights ?? {}
  const gone = Object.keys(written).filter(id => written[id] >= from && !here.has(id))
  if (gone.length) await Health.removeNights({ ids: gone.map(sleepName) })
  const next = list.filter(s => s.updatedAt > since)
  return {
    records: next.map(outOfSleep), upTo: Math.max(since, ...next.map(s => s.updatedAt)),
    kept: Object.fromEntries([...Object.entries(written).filter(([id, day]) => day >= from && here.has(id)), ...next.filter(s => s.day >= from).map(s => [s.id, s.day])]) as Record<string, string>,
  }
}

const sent = (kind: Out, at: number) => setPhoneSettings({ healthSent: { ...phoneSettings().healthSent, [kind]: at } })

async function push() {
  const now = Date.now()
  for (const kind of goingOut()) {
    const since = phoneSettings().healthSent?.[kind]
    // What went out before there was anything to choose: from here on, as it was
    if (since === undefined) { sent(kind, now); continue }
    // One without its permission, or a server without room for bands, does not keep the rest
    try {
      const parts: { records: HcOut[]; upTo: number }[] = []
      if (OUT_READINGS[kind]) parts.push(await readings(kind, since))
      if (OUT_CURVES[kind]) parts.push(await curves(kind, since, now).catch(e => { if (e?.status === 404) return { records: [], upTo: since }; throw e }))
      const sleep = kind === 'sleep' ? await nights(since, now) : null
      if (sleep) parts.push(sleep)
      await write(parts.flatMap(p => p.records))
      // Turned off, or deleted there, meanwhile: it starts again when it is turned on
      if (phoneSettings().healthSent?.[kind] !== since) continue
      if (sleep) setPhoneSettings({ healthNights: sleep.kept })
      sent(kind, Math.max(...parts.map(p => p.upTo)))
    } catch { /* the next time */ }
  }
}

let pushing: Promise<void> | null = null
let again = false
/** What is new since the last time, to Health Connect. Asked for while it is at it, it goes round once more. */
export function healthPush(): Promise<void> {
  if (!isNative || !phoneSettings().health) return Promise.resolve()
  if (pushing) { again = true; return pushing }
  pushing = (async () => { do { again = false; await push() } while (again) })().finally(() => { pushing = null })
  return pushing
}

// ---------- Choosing ----------

/** Turns kinds on, asking Health Connect for what is missing; everything openHealth has of them goes. Answers those it may write. */
export async function turnOn(kinds: Out[]): Promise<Out[]> {
  const { writes } = await Health.requestWrite({ kinds })
  const given = kinds.filter(k => writes.includes(k))
  const was = goingOut(), before = phoneSettings().healthSent ?? {}
  setPhoneSettings({
    healthOut: [...new Set([...was, ...given])],
    healthSent: { ...before, ...Object.fromEntries(given.filter(k => !was.includes(k)).map(k => [k, before[k] ?? 0])) },
  })
  return given
}

/** Stops writing [kind]; with [wipe], what was written of it goes from Health Connect too. */
export async function turnOff(kind: Out, wipe: boolean) {
  setPhoneSettings({ healthOut: goingOut().filter(k => k !== kind) })
  if (!wipe) return
  await pushing?.catch(() => {})
  await Health.wipe({ kinds: [kind] })
  const { [kind]: _, ...rest } = phoneSettings().healthSent ?? {}
  setPhoneSettings({ healthSent: rest, ...(kind === 'sleep' ? { healthNights: {} } : {}) })
}

/** What a band measured was deleted here: it goes from Health Connect too, and what is left of those kinds is written again. */
export async function bandDeleted() {
  if (!isNative || !phoneSettings().health) return
  const kinds = [...OUT_BAND, 'spo2' as const].filter(k => phoneSettings().healthSent?.[k] !== undefined)
  if (!kinds.length) return
  await pushing?.catch(() => {})
  await Health.wipe({ kinds })
  setPhoneSettings({ healthSent: { ...phoneSettings().healthSent, ...Object.fromEntries(kinds.map(k => [k, 0])) }, healthNights: {} })
  await healthPush()
}
