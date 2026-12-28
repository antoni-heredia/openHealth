// The cards of Today as the person wants them (core/today.ts): in their profile, so the app and the web show the same, and
// a copy on this device. The copy is what counts while the server has not got it: without a connection, or with a server
// older than the cards, which would drop them without a word.

import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api.ts'
import { useSession } from '../context.ts'
import { cardsOf, isTodayCards, saveOf, type TodayCard, type TodayCards } from '../../../core/today.ts'

interface Copy { cards: TodayCards | null; /** Not on the server yet. */ waiting: boolean }
const NONE: Copy = { cards: null, waiting: false }

const copies = new Map<string, Copy>()
const listeners = new Set<() => void>()
const key = (user: string) => `oh.today.${user}`

function copyOf(user: string): Copy {
  let c = copies.get(user)
  if (!c) {
    try { const kept = JSON.parse(localStorage.getItem(key(user)) || 'null'); c = kept && (kept.cards === null || isTodayCards(kept.cards)) ? kept as Copy : NONE } catch { c = NONE }
    copies.set(user, c)
  }
  return c
}
function keep(user: string, c: Copy) {
  if (JSON.stringify(c) === JSON.stringify(copyOf(user))) return
  copies.set(user, c)
  try { localStorage.setItem(key(user), JSON.stringify(c)) } catch { /* private mode */ }
  listeners.forEach(f => f())
}

/** [the cards, set]: set(null) is back to how they come. What is set shows at once and is saved behind. */
export function useTodayCards(): [TodayCard[], (cards: TodayCard[] | null) => void] {
  const { user, profile, setProfile } = useSession()
  const copy = useSyncExternalStore(f => { listeners.add(f); return () => { listeners.delete(f) } }, () => copyOf(user.id))
  // A server that knows them says so, null or not
  const known = !!profile && 'todayCards' in profile

  const send = async (cards: TodayCards | null) => {
    keep(user.id, { cards, waiting: true })
    const p = await api.saveProfile({ todayCards: cards }).catch(() => null)
    if (!p || !('todayCards' in p)) return
    // Changed again meanwhile: the last one is on its way too
    if (JSON.stringify(copyOf(user.id).cards) !== JSON.stringify(cards)) return
    keep(user.id, { cards: p.todayCards, waiting: false })
    setProfile(p)
  }
  useEffect(() => {
    if (!known) return
    if (copy.waiting) send(copy.cards)
    else keep(user.id, { cards: profile.todayCards, waiting: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known, profile?.todayCards])

  return [cardsOf(copy.cards), cards => { send(cards && saveOf(cards, copy.cards)) }]
}
