import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CARDS, cardsOf, isTodayCards, moveCard, saveOf, type CardId } from './today.ts'
import { checkProfilePatch } from './profile.ts'

const shown = (c: ReturnType<typeof cardsOf>) => c.filter(x => x.on).map(x => x.id)

test('nothing chosen: every card once, as they come, and the lab tests and the ECG hidden', () => {
  const c = cardsOf(null)
  assert.deepEqual(c.map(x => x.id), [...CARDS])
  assert.deepEqual(c.filter(x => !x.on).map(x => x.id), ['labs', 'ecg'])
})

test('what is chosen comes back the same', () => {
  const c = cardsOf(null)
  const mine = [...c.filter(x => x.id === 'bp'), ...c.filter(x => x.id !== 'bp')].map(x => (x.id === 'stress' ? { ...x, on: false } : x.id === 'labs' ? { ...x, on: true } : x))
  const back = cardsOf(JSON.parse(JSON.stringify(saveOf(mine))))
  assert.deepEqual(back, mine)
  assert.equal(shown(back)[0], 'bp')
  assert.ok(shown(back).includes('labs') && !shown(back).includes('stress'))
})

test('a card newer than the choice comes in after the one it follows, and hidden if it comes hidden', () => {
  const order = ['weight', 'sleep', 'measure']
  const c = cardsOf({ order, hidden: ['sleep'] })
  assert.equal(c.length, CARDS.length)
  assert.deepEqual(c.slice(0, 5).map(x => x.id), ['weight', 'bp', 'hrv', 'stress', 'temp'])
  assert.equal(c[c.findIndex(x => x.id === 'sleep') + 1].id, 'activity')
  assert.deepEqual(['sleep', 'activity', 'labs'].map(id => c.find(x => x.id === id)!.on), [false, true, false])
})

test('the cards of a newer version are not shown and not lost', () => {
  const saved = { order: ['glucose', 'weight'], hidden: ['glucose_night', 'weight'] }
  assert.ok(isTodayCards(saved))
  const c = cardsOf(saved)
  assert.ok(c.every(x => (CARDS as readonly string[]).includes(x.id)))
  const again = saveOf(c, saved)
  assert.ok(again.order.includes('glucose') && again.hidden.includes('glucose_night') && again.hidden.includes('weight'))
})

test('in the profile: checked, and nothing else kept with it', () => {
  const ok = checkProfilePatch({ todayCards: { order: ['bp'], hidden: [], x: 1 } })
  assert.deepEqual(ok, { ok: true, patch: { todayCards: { order: ['bp'], hidden: [] } } })
  assert.deepEqual(checkProfilePatch({ todayCards: null }), { ok: true, patch: { todayCards: null } })
  for (const bad of [[], 'bp', { order: ['bp'] }, { order: ['bp', 'bp'], hidden: [] }, { order: ['<b>'], hidden: [] }, { order: [1], hidden: [] }, { order: Array.from({ length: 61 }, (_, i) => 'a' + i), hidden: [] }]) {
    const r = checkProfilePatch({ todayCards: bad })
    assert.equal(r.ok, false, JSON.stringify(bad))
  }
})

test('moving one among those seen leaves the others, seen or not, in their order', () => {
  const c = cardsOf(null)
  const seen = c.map(x => x.id).filter(id => id !== 'measure')
  const up = moveCard(c, seen, 'bp', 0).map(x => x.id)
  assert.deepEqual(up.slice(0, 4), ['measure', 'bp', 'sleep', 'activity'])
  const down = moveCard(c, seen, 'sleep', seen.length - 1).map(x => x.id)
  assert.equal(down[0], 'measure')
  assert.equal(down.at(-1), 'sleep')
  for (const x of [up, down]) assert.deepEqual([...x].sort(), [...CARDS].sort())
  // Hidden or not goes with the card
  assert.equal(moveCard(c, seen, 'ecg' as CardId, 0).find(x => x.id === 'ecg')!.on, false)
})
