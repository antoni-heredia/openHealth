// In-memory throttling for the password routes, after openGym's api/rate-limit.js (Copyright (C) 2026 Duarte
// Santos, AGPL-3.0). A password is the first secret a person chooses, so the api says no after enough wrong
// answers instead of leaving that to a proxy. Two small shapes:
//
//   backoff  failures per key (an address, an account name): the first `free` cost nothing; each one after locks the
//            key for baseMs, doubling up to maxMs. A key forgets after forgetMs quiet, or on a success.
//   window   every request per key counted in a fixed window: a plain budget, so one address cannot make the
//            server run scrypt as fast as it can send.
//
// A failure is counted when the attempt starts (attempt) and taken back if it turns out right (cleared): counted
// only after the answer, a burst sent at once would be checked in full before the first failure landed. Lost on a
// restart (the accepted cost of having no store; the locks are minutes long). Keys are bounded: when the map is
// full the key with the fewest failures makes room.

export function backoff({ free, baseMs, maxMs, forgetMs, maxKeys = 10_000 }) {
  const m = new Map() // key -> { fails, until, last }
  return {
    /** Milliseconds the key is locked for (0: free). Does not count anything. */
    locked(key, now = Date.now()) {
      const e = m.get(key)
      return e && e.until > now ? e.until - now : 0
    },
    /** Counts one failure now; locks the key from the (free + 1)th on. */
    attempt(key, now = Date.now()) {
      let e = m.get(key)
      if (e && now - e.last > forgetMs && e.until <= now) e = undefined
      if (!e) {
        if (m.size >= maxKeys) {
          let victim, least = Infinity
          for (const [k, v] of m) if (v.until <= now && v.fails < least) { victim = k; least = v.fails }
          if (victim !== undefined) m.delete(victim)
        }
        e = { fails: 0, until: 0, last: now }
      }
      e.fails++
      e.last = now
      if (e.fails > free) e.until = now + Math.min(baseMs * 2 ** (e.fails - free - 1), maxMs)
      m.delete(key)
      m.set(key, e)
    },
    /** Takes back one counted failure (the attempt turned out right). */
    refund(key) {
      const e = m.get(key)
      if (!e) return
      if (--e.fails <= 0) m.delete(key)
      else if (e.fails <= free) e.until = 0
    },
    /** A success forgets the key. */
    clear(key) { m.delete(key) },
    sweep(now = Date.now()) { for (const [k, v] of m) if (v.until <= now && now - v.last > forgetMs) m.delete(k) },
    get size() { return m.size },
  }
}

export function window({ limit, windowMs, maxKeys = 10_000 }) {
  const m = new Map() // key -> [timestamps]
  return {
    /** true when this request is within the budget. */
    take(key, now = Date.now()) {
      const list = (m.get(key) || []).filter(t => now - t < windowMs)
      list.push(now)
      if (!m.has(key) && m.size >= maxKeys) m.delete(m.keys().next().value)
      m.set(key, list)
      return list.length <= limit
    },
    sweep(now = Date.now()) { for (const [k, v] of m) if (v.every(t => now - t >= windowMs)) m.delete(k) },
  }
}
