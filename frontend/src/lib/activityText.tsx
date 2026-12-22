// What the sessions look like: each sport's name, colour and icon, and how a session's numbers are written. Plain
// text maps, so frontend/src/locales.test.ts can check the names are translated.

import type { Session, Sport } from '../../../core/sessions.ts'
import type { ActivityLevel } from '../../../core/energy.ts'
import type { ReactElement } from 'react'
import { num } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'

export const SPORT_NAMES: Record<Sport, string> = {
  strength: 'Gym', run: 'Run', walk: 'Walk', hike: 'Hike', ride: 'Ride', swim: 'Swim', ski: 'Ski', snowboard: 'Snowboard',
  yoga: 'Yoga', hiit: 'HIIT', row: 'Rowing', other: 'Workout',
}

export const SPORT_COLORS: Record<Sport, string> = {
  strength: 'var(--orange)', run: 'var(--green)', walk: 'var(--teal)', hike: 'var(--teal)', ride: 'var(--blue)', swim: 'var(--blue)',
  ski: 'var(--indigo)', snowboard: 'var(--indigo)', yoga: 'var(--pink)', hiit: 'var(--red)', row: 'var(--blue)', other: 'var(--label-3)',
}

export const SPORT_ICONS: Record<Sport, () => ReactElement> = {
  strength: Icon.dumbbell, run: Icon.walk, walk: Icon.walk, hike: Icon.mountain, ride: Icon.bike, swim: Icon.drop, ski: Icon.snow, snowboard: Icon.snow,
  yoga: Icon.heart, hiit: Icon.bolt, row: Icon.repeat, other: Icon.activity,
}

/** "1 h 05" or "45 min". */
export function durationText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000))
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`
}

/** "8,04 km" (metres under one). */
export const distanceText = (m: number) => (m >= 1000 ? `${num(m / 1000, m >= 100_000 ? 0 : 2)} km` : `${Math.round(m)} m`)

/** Minutes per kilometre on foot, "5:12 /km"; null when it would mean nothing. */
export function paceText(s: Pick<Session, 'sport' | 'start' | 'end' | 'distanceM'>): string | null {
  if (!['run', 'walk', 'hike'].includes(s.sport) || !s.distanceM || s.distanceM < 200) return null
  const secPerKm = (s.end - s.start) / 1000 / (s.distanceM / 1000)
  if (secPerKm < 120 || secPerKm > 1800) return null
  return `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, '0')} /km`
}

/** A day without exercise (core/energy.ts ACTIVITY_LEVELS): what it is, and an example. */
export const DAY_LEVEL_NAMES: Record<ActivityLevel, string> = {
  sedentary: 'Sitting most of the day', light: 'On your feet now and then', active: 'On your feet most of the day', heavy: 'Hard physical work',
}
export const DAY_LEVEL_NOTES: Record<ActivityLevel, string> = {
  sedentary: 'Office, studying, driving; little walking.',
  light: 'Some standing and walking: teaching, a shop, the housework.',
  active: 'Standing and walking nearly all day: waiting tables, nursing, a warehouse.',
  heavy: 'Building, farming, carrying loads.',
}
