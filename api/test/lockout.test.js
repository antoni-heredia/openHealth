import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backoff, window } from '../lockout.js'

test('backoff: the first failures are free, then it locks and doubles up to a cap', () => {
  const b = backoff({ free: 5, baseMs: 60_000, maxMs: 3_600_000, forgetMs: 3_600_000 })
  let now = 0
  for (let i = 0; i < 5; i++) { b.attempt('a', now); assert.equal(b.locked('a', now), 0) }
  b.attempt('a', now)
  assert.equal(b.locked('a', now), 60_000)
  now += 60_000
  assert.equal(b.locked('a', now), 0)
  b.attempt('a', now)
  assert.equal(b.locked('a', now), 120_000)
  for (let i = 0; i < 10; i++) { now += 3_600_000; b.attempt('a', now) }
  assert.equal(b.locked('a', now), 3_600_000, 'the cap')
  assert.equal(b.locked('other', now), 0, 'one key does not lock another')
})

test('backoff: a success forgets, quiet time forgets', () => {
  const b = backoff({ free: 1, baseMs: 1000, maxMs: 8000, forgetMs: 10_000 })
  b.attempt('k', 0); b.attempt('k', 0)
  assert.ok(b.locked('k', 0) > 0)
  b.clear('k')
  assert.equal(b.locked('k', 0), 0)
  b.attempt('q', 0); b.attempt('q', 0)
  b.attempt('q', 100_000) // long quiet: starts again, one failure
  assert.equal(b.locked('q', 100_000), 0)
})

test('backoff: refund takes back one failure only', () => {
  const b = backoff({ free: 2, baseMs: 1000, maxMs: 8000, forgetMs: 60_000 })
  for (let i = 0; i < 3; i++) b.attempt('k', 0)
  assert.ok(b.locked('k', 0) > 0)
  b.refund('k')
  assert.equal(b.locked('k', 0), 0)
  b.attempt('k', 0)
  assert.ok(b.locked('k', 0) > 0, 'the earlier failures still count')
  const c = backoff({ free: 2, baseMs: 1000, maxMs: 8000, forgetMs: 60_000 })
  c.attempt('x', 0); c.refund('x')
  assert.equal(c.size, 0)
})

test('backoff: the map stays bounded and keeps the keys with most failures', () => {
  const b = backoff({ free: 5, baseMs: 1000, maxMs: 8000, forgetMs: 60_000, maxKeys: 3 })
  for (let i = 0; i < 4; i++) b.attempt('heavy', 0)
  for (const k of ['a', 'b', 'c', 'd', 'e']) b.attempt(k, 0)
  assert.ok(b.size <= 3)
  b.attempt('heavy', 0)
  b.attempt('heavy', 0)
  assert.ok(b.locked('heavy', 0) > 0, 'flooding fresh keys did not reset it')
})

test('window: a budget per key', () => {
  const w = window({ limit: 3, windowMs: 60_000 })
  assert.deepEqual([0, 1, 2, 3].map(i => w.take('ip', i)), [true, true, true, false])
  assert.equal(w.take('other', 4), true)
  assert.equal(w.take('ip', 70_000), true, 'a new window')
})
