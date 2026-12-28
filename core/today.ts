// Which cards Today shows and in what order, chosen by the person and kept in their profile: the same in the app and on
// the web. Shared by the server (which only checks it) and the frontend. docs/DATA_MODEL.md#profiles

/** order: every card, shown or not, from the first to the last; hidden: the ones that are not wanted. */
export interface TodayCards { order: string[]; hidden: string[] }

/** The cards there are, in the order they come at first: last night and the day so far, the heart, the body, the details. */
export const CARDS = [
  'measure', 'sleep', 'activity', 'hr', 'spo2', 'weight', 'bp', 'hrv', 'stress', 'temp', 'bp_sys', 'resting_hr', 'labs', 'ecg',
] as const
export type CardId = (typeof CARDS)[number]

/** Hidden until someone asks for them: they change a few times a year. */
const OFF: readonly CardId[] = ['labs', 'ecg']
const isCard = (v: string): v is CardId => (CARDS as readonly string[]).includes(v)

const ID = /^[a-z][a-z0-9_]{0,31}$/
const MAX = 60
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MAX && v.every(x => typeof x === 'string' && ID.test(x)) && new Set(v).size === v.length

/** As sent (PUT /api/v1/profile). A card this version does not know is kept: a newer app on an older server loses nothing. */
export function isTodayCards(v: unknown): v is TodayCards {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const c = v as Record<string, unknown>
  return ids(c.order) && ids(c.hidden)
}

/** Only what it has to hold. */
export const cleanTodayCards = (c: TodayCards): TodayCards => ({ order: [...c.order], hidden: [...c.hidden] })

export interface TodayCard { id: CardId; on: boolean }

/** Every card there is, each once, in the person's order (null: as they come). One newer than their choice goes after the one it follows at first. */
export function cardsOf(saved: TodayCards | null | undefined): TodayCard[] {
  const order: CardId[] = [...new Set(saved?.order ?? [])].filter(isCard)
  const known = new Set<string>(order)
  CARDS.forEach((id, i) => {
    if (known.has(id)) return
    const before = CARDS.slice(0, i).findLast(x => order.includes(x))
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id)
  })
  const hidden = new Set<string>(saved?.hidden ?? [])
  return order.map(id => ({ id, on: known.has(id) || hidden.has(id) ? !hidden.has(id) : !OFF.includes(id) }))
}

/** The other way round, to be saved. The cards only a newer version knows stay as they were in [saved]. */
export function saveOf(cards: TodayCard[], saved?: TodayCards | null): TodayCards {
  const other = (list?: string[]) => (list ?? []).filter(id => !isCard(id))
  return {
    order: [...cards.map(c => c.id), ...other(saved?.order)],
    hidden: [...cards.filter(c => !c.on).map(c => c.id), ...other(saved?.hidden)],
  }
}

/** [id] at place [to] among the ones that are [seen] (a card may not be for this device); the rest keep their places. */
export function moveCard(cards: TodayCard[], seen: CardId[], id: CardId, to: number): TodayCard[] {
  const next = seen.filter(x => x !== id)
  next.splice(to, 0, id)
  const of = new Map(cards.map(c => [c.id, c])), there = new Set(seen)
  return cards.map(c => (there.has(c.id) ? of.get(next.shift()!)! : c))
}
